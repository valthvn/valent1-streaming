<div align="center">
  <img src="assets/icon.png" alt="StreamFlow Logo" width="128">
  <h1>✨ StreamFlow ✨</h1>
  <p><strong>A cross-platform (iOS / Android / web) HLS streaming app template — custom player, offline downloads, favorites & watch history, voice search, and your own sources.</strong></p>
</div>

Built with **Expo 57 + React Native 0.86 + TypeScript**.

It runs **fully locally out of the box** — a bundled demo catalogue of
freely redistributable sample streams, no account and no server required.
An optional PocketBase backend (accounts + sync) and a remote catalogue
can be plugged in through environment variables when you need them.

> This is a player/template project. Bring your own catalogue and only
> play content you have the rights to distribute.

## ⚙️ Features

- **Custom HLS player** (`src/components/VideoPlayerView.tsx`) — adaptive
  variants, audio/subtitle track selection from real playlist metadata,
  ±10s seek, playback speed, Picture-in-Picture, background playback,
  fullscreen orientation lock, progress tracking.
- **Smart HLS resolution** (`src/api/hls.ts`) — detects master playlists
  iOS rejects (direct `.vtt` subtitle tags) and falls back to the best
  variant; optionally routes through a generic repair proxy (`server/hls`).
- **Offline downloads** (`src/downloads`, `src/api/hlsOffline.ts`) —
  resumable HLS downloads to a local server/file URIs, playable offline.
- **Home / catalogue / profile** — 3D coverflow of featured series,
  trending rails, full-text search with a precomputed index, voice search,
  favorites, continue-watching, download management.
- **Bring your own sources** — add any HLS/MP4 URL in
  *Profile → Sources*; it is stored locally and merged into the catalogue.
- **Optional accounts & sync** — PocketBase-backed sign-in with
  favorites/history synchronization (`server/`), or guest mode with
  everything stored on-device (AsyncStorage + SecureStore).
- **Optional remote catalogue** — host `catalog.json` + `manifest.json`
  anywhere; the app validates, caches and refreshes it automatically.
- **Optional TMDB enrichment** — trending rails and episode stills when
  a TMDB read token is configured.

## 🖼️ Screenshots

Captured from the Expo web build at phone size, with a populated catalogue:

<table>
  <tr>
    <td align="center"><img src="assets/screenshots/home.png" width="280"/><br/><sub><b>Home</b></sub></td>
    <td align="center"><img src="assets/screenshots/detail.png" width="280"/><br/><sub><b>Detail & episodes</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="assets/screenshots/catalog.png" width="280"/><br/><sub><b>Catalogue & search</b></sub></td>
    <td align="center"><img src="assets/screenshots/sources.png" width="280"/><br/><sub><b>Your own sources</b></sub></td>
  </tr>
</table>

## 🚀 Quick start

Requirements: Node ≥ 18, and the Expo CLI via `npx` (no global install).

```bash
git clone https://github.com/valthvn/valent1-streaming.git
cd valent1-streaming
npm install
cp .env.example .env   # optional: blank values = local/demo mode
npm start              # then open in Expo Go or a dev build
npm run web            # or run the same UI in a browser at http://localhost:8081
```

Useful scripts:

| Script | Description |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Node test suite (`tests/*.test.cjs`) |
| `npm run test:server` | Python tests for the server/proxy |
| `npm run benchmark` | Catalogue/index micro-benchmarks |
| `npx expo export` | Production JS bundle smoke test |

## 🔧 Configuration

All configuration is build-time, via `.env` (see [`.env.example`](.env.example)).
`EXPO_PUBLIC_*` values are embedded in the app binary — never put a
write-capable secret there.

| Variable | Purpose |
| --- | --- |
| `EXPO_PUBLIC_API_URL` | PocketBase base URL. Empty = guest/local mode, no accounts. |
| `EXPO_PUBLIC_CATALOG_URL` | Remote catalogue base URL (`catalog.json` + `manifest.json`). Defaults to `<API_URL>/catalog`. |
| `EXPO_PUBLIC_HLS_PROXY_URL` | Optional HLS repair proxy base (see `server/hls`). |
| `EXPO_PUBLIC_TMDB_READ_TOKEN` | Optional TMDB read-only token for trending/stills. |

### Your own catalogue

Either edit the bundled demo list in `src/data/demoCatalog.ts`, or host a
catalogue remotely:

1. Produce a `catalog.json` array of items matching `MediaItem`
   (`src/types/media.ts`) — `id`, `title`, `type` (`movie|series|live`),
   `streamUrl`, `posterUrl`, `backdropUrl`, `synopsis`, `genres`, `year`,
   `matchScore`, `quality` (`4K HDR|1080p FHD|720p HD|EN DIRECT`),
   `duration`, `ageRating`; series may add `episodeUrls: [{url, name}]`.
2. Publish `manifest.json` next to it:
   `{ "schemaVersion": 1, "version": "<sha256 of catalog.json>", "count": <n>, "updatedAt": "<ISO date>" }`.
3. Set `EXPO_PUBLIC_CATALOG_URL=https://your-host/catalog` and rebuild.

`node scripts/validate-catalog.cjs <file-or-url>` validates a catalogue
against the same rules the app enforces at runtime.

## 🗄️ Optional backend (`server/`)

Docker Compose stack: PocketBase (accounts + sync collections), Caddy
(single public entrypoint, automatic HTTPS), and an optional hardened
HLS repair proxy that only fetches allowlisted hostnames.
See [`server/README.md`](server/README.md) to self-host it.

## 📁 Project structure

```
App.tsx                  # app shell: auth gate, tabs, player/detail overlays
src/
  api/                   # http, pocketbase, tmdb, hls resolution, offline HLS
  components/            # Home / Detail / Search / Profile / player …
  constants/             # theme + env-driven backend/tmdb config
  data/                  # catalogue (demo, remote validation/cache, provider)
  downloads/             # offline download manager
  hooks/                 # auth, favorites, history, fonts, voice search…
  playback/              # tracks, progress, orientation helpers
  storage/               # local persistence (incl. user sources)
  sync/                  # optional account synchronization
server/                  # optional PocketBase + Caddy + HLS proxy stack
tests/                   # node:test suites + python server tests
```

See [`docs/design-system.md`](docs/design-system.md) for the visual tokens.

## 📱 Building native apps

- **EAS Build**: `eas build --profile preview` (create your own Expo
  project first — no project id is committed on purpose).
- **Unsigned iOS IPA** (free Apple ID / sideloading): the
  `iOS unsigned IPA` workflow in `.github/workflows/ios-unsigned.yml`
  builds and uploads an unsigned `.ipa` artifact.

Before publishing your own build, change `bundleIdentifier` /
`android.package` in `app.json` and the app name/icon.

## 🤝 Contributing

Issues and PRs welcome — see [`CONTRIBUTING.md`](CONTRIBUTING.md).
Please report vulnerabilities privately via GitHub Security Advisories
(see [`SECURITY.md`](SECURITY.md)).

## 📜 License

MIT — see [`LICENSE`](LICENSE). Demo streams are public test/demo streams
from their respective owners (Apple, Mux, Unified Streaming Platform);
posters in the demo catalogue are intentionally left blank.
