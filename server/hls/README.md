# HLS repair proxy (`server/hls/server.py`)

A small, dependency-free Python service that normalizes HLS playlist
metadata for strict players (notably AVPlayer on iOS, which rejects some
master playlists with `CoreMediaErrorDomain error -12646`). It never
downloads or stores video content: media segments stay on the source CDN.

Optional — the app plays most streams directly. Enable it (set
`EXPO_PUBLIC_HLS_PROXY_URL` in the app, e.g. `https://api.example.com/hls`)
only for sources whose playlists need repair.

## What it does

Given a master playlist URL, published behind Caddy at `/hls`:

- validates the URL against **`HLS_ALLOWED_HOSTS`** (comma-separated
  exact hostnames; HTTPS, port 443, no embedded credentials). Everything
  else — including redirects — is rejected. Empty allowlist = everything
  rejected (fail closed).
- rewrites the master: HLS version ≥ 6, unique rendition names,
  a single `DEFAULT` per rendition group, `fre/fra/eng` → `fr/fr/en`
  language normalization, all URIs made absolute against the source CDN.
- wraps *direct* `.vtt` subtitle URIs (non-conformant in HLS) into a
  generated VOD subtitle playlist whose segment carries an
  `X-TIMESTAMP-MAP` aligned on the first video PTS — only for continuous,
  unencrypted MPEG-TS VOD; otherwise it refuses rather than emit
  misaligned subtitles.

Endpoints: `/health`, `/manifest.m3u8?url=…`, `/proxy.m3u8?url=…`
(absolutize a nested playlist), `/subtitles.m3u8?url=…&video=…`,
`/segment.vtt?url=…&pts=…`.

Safety rails: bounded reads (1 MB playlists / 4 MB VTT / 96 KB TS probe),
bounded cache (128 entries / 24 MB), 8 concurrent requests, no URL
logging, read-only rootfs, non-root user, no published host port.

## Configuration

| Variable | Meaning |
| --- | --- |
| `HLS_ALLOWED_HOSTS` | Comma-separated exact source hostnames, e.g. `cdn.example.com`. **Required.** |
| `HLS_PUBLIC_BASE_URL` | Public origin of this proxy as rewritten into playlists, e.g. `https://api.example.com/hls`. Empty = relative paths. |
| `HLS_COMPAT_DIR` | Optional local directory (read-only mount) of operator-generated replacement playlists/segments, keyed by source path. Default `/compat` (unused unless mounted). |

This is an allowlist-bound fetching proxy for *your* sources — do not
point it at arbitrary internet hosts.

## Run / test

```bash
# from server/ (see ../README.md for the full stack)
docker compose up -d hls
curl -fsS https://api.example.com/hls/health

# tests (from repo root)
npm run test:server   # tests/test_hls_proxy.py
```
