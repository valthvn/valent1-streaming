#!/usr/bin/env python3
"""Generic HLS repair proxy: normalize playlist metadata for strict players.

Only exact hostnames listed in HLS_ALLOWED_HOSTS (comma-separated env var)
may be fetched; anything else is rejected. Set HLS_PUBLIC_BASE_URL to the
public origin of this proxy (e.g. https://api.example.com/hls) so rewritten
playlists point back to it. See README.md in this folder.
"""
import math
import re
import threading
import time
import urllib.parse
import os
import urllib.request
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ORIGIN = os.environ.get('HLS_PUBLIC_BASE_URL', '').rstrip('/')
ALLOWED_HOSTS = frozenset(
    host.strip().lower() for host in os.environ.get('HLS_ALLOWED_HOSTS', '').split(',') if host.strip()
)
MAX_CACHE = 24 * 1024 * 1024
cache = OrderedDict()
cache_lock = threading.Lock()
slots = threading.BoundedSemaphore(8)
COMPAT_ROOT = Path(os.environ.get('HLS_COMPAT_DIR', '/compat'))


def validate_url(url):
    parsed = urllib.parse.urlsplit(url)
    if (parsed.scheme != 'https' or not parsed.hostname
            or parsed.hostname.lower() not in ALLOWED_HOSTS or parsed.port not in (None, 443)
            or parsed.username or parsed.password or parsed.fragment
            or any(ord(c) < 32 for c in urllib.parse.unquote(url))):
        raise ValueError('Unsupported source URL')
    return url


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, validate_url(newurl))


opener = urllib.request.build_opener(SafeRedirect())


def fetch_bytes(url, limit=1024 * 1024, prefix=False):
    validate_url(url)
    # Only completed, operator-generated replacements are mounted here, read-only.
    root = COMPAT_ROOT.resolve()
    local = (root / urllib.parse.unquote(urllib.parse.urlsplit(url).path).lstrip('/')).resolve()
    if not local.is_relative_to(root):
        raise ValueError('Invalid compatibility path')
    if local.suffix in ('.m3u8', '.ts') and local.is_file():
        with local.open('rb') as source:
            value = source.read(limit if prefix else limit + 1)
        if len(value) > limit:
            raise ValueError('Compatibility response too large')
        return value
    key = (url, limit, prefix)
    with cache_lock:
        entry = cache.get(key)
        if entry and entry[0] > time.monotonic():
            cache.move_to_end(key)
            return entry[1]
    headers = {'User-Agent': 'VALENT1-Streaming-HLS/1.0', 'Referer': 'https://' + urllib.parse.urlsplit(url).hostname + '/'}
    if prefix:
        headers['Range'] = f'bytes=0-{limit - 1}'
    with opener.open(urllib.request.Request(url, headers=headers), timeout=12) as response:
        value = response.read(limit if prefix else limit + 1)
    if not prefix and len(value) > limit:
        raise ValueError('Upstream response too large')
    with cache_lock:
        cache[key] = (time.monotonic() + 300, value)
        cache.move_to_end(key)
        while len(cache) > 128 or sum(len(item[1]) for item in cache.values()) > MAX_CACHE:
            cache.popitem(last=False)
    return value


def text(url):
    value = fetch_bytes(url).decode('utf-8-sig')
    if not value.startswith('#EXTM3U'):
        raise ValueError('Invalid HLS playlist')
    return value


def attributes(line):
    return dict(re.findall(r'([A-Z0-9-]+)=("[^"]*"|[^,]*)', line.partition(':')[2]))


def endpoint(name, **params):
    return ORIGIN + '/' + name + '?' + urllib.parse.urlencode(params)


def absolutize_playlist(manifest, base):
    """Make every playlist URI absolute against the source origin."""
    result = []
    for line in manifest.splitlines():
        if line and not line.startswith('#'):
            uri = line.strip()
            if not (ORIGIN and uri.startswith(ORIGIN + '/')):
                uri = validate_url(urllib.parse.urljoin(base, uri))
            line = uri
        elif line.startswith('#'):
            def absolute(match):
                url = match.group(1)
                if ORIGIN and url.startswith(ORIGIN + '/'):
                    return match.group(0)
                return 'URI="' + validate_url(urllib.parse.urljoin(base, url)) + '"'
            line = re.sub(r'URI="([^"]+)"', absolute, line)
        result.append(line)
    return '\n'.join(result) + '\n'


def first_variant(manifest, base):
    pending = False
    for raw in manifest.splitlines():
        line = raw.strip()
        if line.startswith('#EXT-X-STREAM-INF:'):
            pending = True
        elif pending and line and not line.startswith('#'):
            return validate_url(urllib.parse.urljoin(base, line))
    return None


def normalize_master(manifest, base):
    video = first_variant(manifest, base)
    # Prefer a non-forced default subtitle. HLS allows only one DEFAULT per group.
    defaults = {}
    for index, line in enumerate(manifest.splitlines()):
        if line.startswith('#EXT-X-MEDIA:'):
            attrs = attributes(line)
            key = (attrs.get('TYPE'), attrs.get('GROUP-ID'))
            if attrs.get('DEFAULT') == 'YES' and attrs.get('FORCED') != 'YES' and key not in defaults:
                defaults[key] = index
    result = []
    version_seen = False
    names = {}
    for index, raw in enumerate(manifest.splitlines()):
        line = raw.strip()
        if line.startswith('#EXT-X-VERSION:'):
            line = '#EXT-X-VERSION:' + str(max(6, int(line.partition(':')[2])))
            version_seen = True
        if line.startswith('#EXT-X-MEDIA:'):
            attrs = attributes(line)
            key = (attrs.get('TYPE'), attrs.get('GROUP-ID'))
            # Some sources give two renditions the same NAME (e.g. English and SDH).
            # HLS requires distinct names inside a rendition group.
            name = attrs.get('NAME', '"Track"').strip('"')
            group_names = names.setdefault(key, set())
            unique_name = name
            number = 2
            while unique_name in group_names:
                unique_name = f'{name} ({number})'
                number += 1
            group_names.add(unique_name)
            attrs['NAME'] = '"' + unique_name + '"'
            if attrs.get('DEFAULT') == 'YES':
                attrs['DEFAULT'] = 'YES' if defaults.get(key) == index else 'NO'
                if attrs['DEFAULT'] == 'YES':
                    attrs['AUTOSELECT'] = 'YES'
            language = attrs.get('LANGUAGE', '').strip('"')
            if language in ('fre', 'fra', 'eng'):
                attrs['LANGUAGE'] = '"' + {'fre': 'fr', 'fra': 'fr', 'eng': 'en'}[language] + '"'
            if attrs.get('TYPE') == 'SUBTITLES' and 'URI' in attrs:
                url = validate_url(urllib.parse.urljoin(base, attrs['URI'].strip('"')))
                if urllib.parse.urlsplit(url).path.endswith('.vtt'):
                    if not video:
                        raise ValueError('Subtitle has no video rendition')
                    attrs['URI'] = '"' + endpoint('subtitles.m3u8', url=url, video=video) + '"'
            line = '#EXT-X-MEDIA:' + ','.join(key + '=' + value for key, value in attrs.items())
        # Every remaining relative URL must keep pointing to the original CDN.
        if line and not line.startswith('#'):
            line = validate_url(urllib.parse.urljoin(base, line))
        elif line.startswith('#'):
            def absolute(match):
                url = match.group(1)
                if ORIGIN and url.startswith(ORIGIN + '/'):
                    return match.group(0)
                return 'URI="' + validate_url(urllib.parse.urljoin(base, url)) + '"'
            line = re.sub(r'URI="([^"]+)"', absolute, line)
        result.append(line)
    if not version_seen:
        result.insert(1, '#EXT-X-VERSION:6')
    return '\n'.join(result) + '\n'


def first_video_pts(data):
    """Read the first video PES PTS from MPEG-TS, without decoding the video."""
    for offset in range(0, len(data) - 187, 188):
        packet = data[offset:offset + 188]
        if packet[0] != 0x47 or not packet[1] & 0x40 or not packet[3] & 0x10:
            continue
        start = 4
        if packet[3] & 0x20:
            start += 1 + packet[4]
        pes = packet[start:]
        if len(pes) < 14 or pes[:3] != b'\x00\x00\x01' or not 0xe0 <= pes[3] <= 0xef or not pes[7] & 0x80:
            continue
        p = pes[9:14]
        return ((p[0] & 14) << 29) | (p[1] << 22) | ((p[2] & 254) << 14) | (p[3] << 7) | (p[4] >> 1)
    raise ValueError('Video timestamp not found')


def video_timing(url):
    manifest = text(url)
    if '#EXT-X-ENDLIST' not in manifest:
        raise ValueError('Direct VTT repair requires VOD')
    if ('#EXT-X-DISCONTINUITY' in manifest or '#EXT-X-MAP:' in manifest or
            any(attributes(line).get('METHOD') != 'NONE' for line in manifest.splitlines()
                if line.startswith('#EXT-X-KEY:'))):
        raise ValueError('Direct VTT repair requires a continuous unencrypted MPEG-TS timeline')
    duration = sum(float(value) for value in re.findall(r'#EXTINF:([0-9.]+)', manifest))
    if not math.isfinite(duration) or not 0 < duration <= 86400:
        raise ValueError('Invalid video duration')
    segment = next((line.strip() for line in manifest.splitlines() if line.strip() and not line.startswith('#')), None)
    if not segment:
        raise ValueError('No video segment')
    pts = first_video_pts(fetch_bytes(validate_url(urllib.parse.urljoin(url, segment)), 188 * 512, prefix=True))
    return duration, pts


def subtitle_playlist(url, video):
    duration, pts = video_timing(video)
    uri = endpoint('segment.vtt', url=validate_url(url), pts=pts)
    return (f'#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-TARGETDURATION:{math.ceil(duration)}\n'
            f'#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:{duration:.6f},\n{uri}\n#EXT-X-ENDLIST\n')


def subtitle_segment(url, pts):
    if not 0 <= pts < 2 ** 33:
        raise ValueError('Invalid timestamp')
    value = fetch_bytes(validate_url(url), 4 * 1024 * 1024).decode('utf-8-sig').replace('\r\n', '\n')
    if not value.startswith('WEBVTT'):
        raise ValueError('Invalid WebVTT')
    # Keep an existing timestamp mapping; otherwise align cue 0 with video time 0.
    header = value.partition('\n\n')[0]
    if 'X-TIMESTAMP-MAP=' not in header:
        first, separator, rest = value.partition('\n')
        value = first + f'\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:{pts}\n' + separator + rest
    return value


class Handler(BaseHTTPRequestHandler):
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not slots.acquire(blocking=False):
            self.send_error(503)
            return
        try:
            request = urllib.parse.urlsplit(self.path)
            if len(self.path) > 8192:
                raise ValueError('URL too long')
            params = urllib.parse.parse_qs(request.query, max_num_fields=4)
            def param(name):
                values = params.get(name, [])
                if len(values) != 1:
                    raise ValueError('Missing or duplicated parameter')
                return values[0]
            content_type = 'application/vnd.apple.mpegurl'
            if request.path == '/health':
                body, content_type = '{"ok":true}', 'application/json'
            elif request.path == '/manifest.m3u8':
                url = validate_url(param('url'))
                body = normalize_master(text(url), url)
            elif request.path == '/proxy.m3u8':
                url = validate_url(param('url'))
                body = absolutize_playlist(text(url), url)
            elif request.path == '/subtitles.m3u8':
                body = subtitle_playlist(validate_url(param('url')), validate_url(param('video')))
            elif request.path == '/segment.vtt':
                body, content_type = subtitle_segment(validate_url(param('url')), int(param('pts'))), 'text/vtt; charset=utf-8'
            else:
                self.send_error(404)
                return
            data = body.encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'public, max-age=60')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(data)
        except ValueError:
            self.send_error(400, 'Invalid HLS request')
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:
            # Do not log URLs containing source tokens.
            print('HLS upstream unavailable:', type(error).__name__, flush=True)
            self.send_error(502, 'HLS upstream unavailable')
        finally:
            slots.release()

    def log_message(self, format, *args):
        pass


if __name__ == '__main__':
    ThreadingHTTPServer(('0.0.0.0', 8080), Handler).serve_forever()
