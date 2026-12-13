import importlib.util
import os
from pathlib import Path
import unittest
import tempfile
from unittest.mock import patch

os.environ['HLS_ALLOWED_HOSTS'] = 'cdn.example.com'
os.environ['HLS_PUBLIC_BASE_URL'] = 'https://proxy.example.com/hls'

spec = importlib.util.spec_from_file_location('hls_proxy', Path(__file__).parents[1] / 'server/hls/server.py')
hls = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hls)

CDN = 'https://cdn.example.com'


class HlsProxyTests(unittest.TestCase):
    def test_compatible_video_replaces_only_installed_files(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(hls, 'COMPAT_ROOT', Path(directory)):
            base = CDN + '/movies/test/720p/playlist.m3u8'
            local = Path(directory) / 'movies/test/720p/playlist.m3u8'
            local.parent.mkdir(parents=True)
            local.write_text('#EXTM3U\n#EXTINF:10,\ncompat-000.ts\n#EXT-X-ENDLIST\n')
            segment = local.with_name('compat-000.ts')
            segment.write_bytes(b'G' * 188)
            with patch.object(hls.opener, 'open', side_effect=AssertionError('Installed video stays local')):
                manifest = hls.text(base)
                result = hls.absolutize_playlist(manifest, base)
                self.assertIn(CDN + '/movies/test/720p/compat-000.ts', result)
                self.assertEqual(hls.fetch_bytes(base.replace('playlist.m3u8', 'compat-000.ts'), 4, True), b'GGGG')
                with self.assertRaises(ValueError):
                    hls.fetch_bytes(base, 4)
                for path in ('/movies/../../escape.ts', '/movies/%2e%2e/%2e%2e/escape.ts'):
                    with self.assertRaises(ValueError):
                        hls.fetch_bytes(CDN + path)
            with patch.object(hls.opener, 'open', side_effect=RuntimeError('Unchanged upstream')):
                with self.assertRaisesRegex(RuntimeError, 'Unchanged upstream'):
                    hls.fetch_bytes(base.replace('playlist.m3u8', 'audio_fr/playlist.m3u8'))

    def test_absolutize_covers_nested_playlists_keys_init_segments_and_external_uris(self):
        source = CDN + '/tv/test/S1/E1/master.m3u8'
        master = '#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,URI="subs/index.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=10\nvideo/index.m3u8\n'
        result = hls.absolutize_playlist(master, source)
        self.assertEqual(result.count(CDN + '/tv/test/S1/E1/'), 2)
        variant = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:5,\nseg.m4s\n'
        result = hls.absolutize_playlist(variant, source)
        self.assertEqual(result.count(CDN + '/tv/test/S1/E1/'), 3)
        repair = hls.ORIGIN + '/segment.vtt?url=' + hls.urllib.parse.quote(source.replace('master.m3u8', 'fr.vtt')) + '&pts=1'
        result = hls.absolutize_playlist('#EXTM3U\n' + repair, source)
        self.assertIn('pts=1', result)

    def test_master_keeps_audio_and_existing_hls_subtitles(self):
        source = CDN + '/tv/220542/S1/E1/premium-u1k18m/master.m3u8'
        self.assertEqual(hls.validate_url(source), source)
        manifest = ('#EXTM3U\n'
                    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="fra",LANGUAGE="fr",URI="audio_0/index.m3u8"\n'
                    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="jpn",LANGUAGE="ja",URI="audio_1/index.m3u8"\n'
                    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="French",LANGUAGE="fra",URI="text_0/index.m3u8"\n'
                    '#EXT-X-STREAM-INF:BANDWIDTH=100,CODECS="avc1.640029,mp4a.40.2",AUDIO="audio",SUBTITLES="subs"\nvideo/index.m3u8\n')
        with patch.object(hls, 'video_timing', side_effect=AssertionError('Existing HLS needs no TS probe')):
            result = hls.normalize_master(manifest, source)
        self.assertIn('#EXT-X-VERSION:6', result)
        self.assertEqual(result.count('TYPE=AUDIO'), 2)
        self.assertIn('LANGUAGE="ja"', result)
        self.assertIn(CDN + '/tv/220542/S1/E1/premium-u1k18m/text_0/index.m3u8', result)
        self.assertNotIn('/hls/subtitles.m3u8?', result)

    def test_repair_preserves_audio_subtitles_and_unique_default(self):
        source = CDN + '/tv/show/S01/E01/master.m3u8'
        manifest = ('#EXTM3U\n#EXT-X-VERSION:3\n'
                    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="VF",LANGUAGE="fr",URI="audio_fr/index.m3u8"\n'
                    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="VO",LANGUAGE="en",URI="audio_en/index.m3u8"\n'
                    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Full",DEFAULT=YES,LANGUAGE="fre",URI="full.vtt"\n'
                    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Forced",DEFAULT=YES,FORCED=YES,LANGUAGE="fre",URI="forced.vtt"\n'
                    '#EXT-X-STREAM-INF:BANDWIDTH=100,AUDIO="audio",SUBTITLES="subs"\n720p/index.m3u8\n')
        result = hls.normalize_master(manifest, source)
        self.assertIn('#EXT-X-VERSION:6', result)
        self.assertEqual(result.count('TYPE=AUDIO'), 2)
        self.assertEqual(result.count('TYPE=SUBTITLES'), 2)
        self.assertEqual(result.count('DEFAULT=YES'), 1)
        self.assertIn('LANGUAGE="fr"', result)
        self.assertIn('/hls/subtitles.m3u8?', result)
        self.assertIn(CDN + '/tv/show/S01/E01/720p/index.m3u8', result)
        self.assertIn('audio_fr/index.m3u8', result)

    def test_sources_and_redirects_are_restricted_to_allowed_hosts(self):
        for url in ('http://cdn.example.com/tv/x', 'https://127.0.0.1/tv/x',
                    'https://other.example.com/tv/x', 'https://cdn.example.com.evil.test/tv/x',
                    'https://cdn.example.com:8090/tv/x',
                    'https://user:password@cdn.example.com/tv/x', CDN + '/tv/x%0a'):
            with self.assertRaises(ValueError):
                hls.validate_url(url)
        self.assertEqual(hls.validate_url(CDN + '/any/path/master.m3u8'), CDN + '/any/path/master.m3u8')
        with self.assertRaises(ValueError):
            hls.SafeRedirect().redirect_request(None, None, 302, '', {}, 'http://127.0.0.1')

    def test_rendition_names_are_unique_even_with_an_existing_numbered_name(self):
        source = CDN + '/tv/show/master.m3u8'
        manifest = '#EXTM3U\n' + '\n'.join(
            f'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="{name}",LANGUAGE="en",URI="audio.m3u8"'
            for name in ['English', 'English', 'English (2)'])
        result = hls.normalize_master(manifest, source)
        names = [hls.attributes(line)['NAME'] for line in result.splitlines() if line.startswith('#EXT-X-MEDIA:')]
        self.assertEqual(len(set(names)), 3)

    def test_subtitle_playlist_uses_video_duration_and_pts(self):
        with patch.object(hls, 'video_timing', return_value=(1336.37, 900000)):
            result = hls.subtitle_playlist(CDN + '/tv/x/full.vtt', 'video')
        self.assertIn('#EXT-X-TARGETDURATION:1337', result)
        self.assertIn('#EXTINF:1336.370000,', result)
        self.assertIn('pts=900000', result)
        self.assertIn('#EXT-X-ENDLIST', result)
        with patch.object(hls, 'fetch_bytes', return_value=b'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n'):
            result = hls.subtitle_segment(CDN + '/tv/x/full.vtt', 900000)
        self.assertIn('X-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000', result)
        self.assertIn('Hello', result)

    def test_video_pes_timestamp_is_decoded(self):
        # MPEG-TS with a video PES carrying PTS=900000.
        pts = 900000
        encoded = bytes([0x21 | ((pts >> 29) & 14), (pts >> 22) & 255,
                         1 | ((pts >> 14) & 254), (pts >> 7) & 255, 1 | ((pts << 1) & 254)])
        pes = b'\x00\x00\x01\xe0\x00\x00\x80\x80\x05' + encoded
        packet = b'\x47\x40\x00\x10' + pes + bytes(188 - 4 - len(pes))
        self.assertEqual(hls.first_video_pts(packet), pts)
        with self.assertRaises(ValueError):
            hls.first_video_pts(bytes(188))

    def test_unsupported_timeline_does_not_generate_a_wrong_subtitle_mapping(self):
        for tag in ['#EXT-X-DISCONTINUITY', '#EXT-X-MAP:URI="init.mp4"', '#EXT-X-KEY:METHOD=AES-128,URI="key"']:
            with patch.object(hls, 'text', return_value='#EXTM3U\n' + tag + '\n#EXTINF:6,\nseg.ts\n#EXT-X-ENDLIST'):
                with self.assertRaises(ValueError):
                    hls.video_timing(CDN + '/tv/x/index.m3u8')


if __name__ == '__main__':
    unittest.main()
