# Optional backend — PocketBase + Caddy + HLS proxy

This stack is **optional**. The app runs fully locally with no server
(guest mode, on-device favorites/history). Deploy this stack only if you
want accounts with favorites/history sync across devices.

Services (Docker Compose):

| Service | Role |
| --- | --- |
| `pocketbase` | Accounts + sync collections. Bound to `127.0.0.1:8090` only — never exposed directly. |
| `caddy` | Single public entrypoint (80/443, automatic HTTPS). Serves `/api/*` → PocketBase, `/catalog/*` → static files, `/hls/*` → proxy. |
| `hls` | Optional HLS playlist repair proxy (see [hls/README.md](hls/README.md)). |

## Deploy

Prerequisites: a Linux host with Docker, and a DNS name pointing at it
(e.g. `api.example.com`).

```bash
cp .env.example .env
# edit .env: API_DOMAIN, HLS_ALLOWED_HOSTS, HLS_PUBLIC_BASE_URL, image pins
docker compose up -d
docker compose ps
curl -fsS https://api.example.com/api/health
```

Create the PocketBase superuser on first run (admin UI at
`https://api.example.com/_/`), then create the sync collections:

```bash
PB_ADMIN_EMAIL='admin@example.com' PB_ADMIN_PASS='...' python3 setup.py
```

`setup.py` is idempotent: it creates `user_favorites` and
`watch_progress` (one row per user, owner-only API rules, unique index
on `user`) or refreshes their rules if they already exist.

## Point the app at it

In the app's `.env` (repo root):

```bash
EXPO_PUBLIC_API_URL=https://api.example.com
# optional: remote catalogue hosted by Caddy at /catalog
# EXPO_PUBLIC_CATALOG_URL=https://api.example.com/catalog
# optional: HLS repair proxy
# EXPO_PUBLIC_HLS_PROXY_URL=https://api.example.com/hls
```

Rebuild/restart Expo after changing `.env`. Users can then sign up in
*Profile → Se connecter*; browsing as guest keeps working.

## Static catalogue (optional)

Drop `catalog.json` + `manifest.json` into `catalog-public/` on the
server; Caddy serves them at `https://<API_DOMAIN>/catalog/...`.
Treat these files as public — no credentials or per-user signed URLs.

## Data & updates

- PocketBase data lives in `./pb_data` — back it up regularly.
- Update with `docker compose pull && docker compose up -d`
  (pin `POCKETBASE_IMAGE` to a tested version/digest first).

## Watching changes without Docker

`PB_URL` accepted by `setup.py` lets you point it at any reachable
PocketBase instance (local binary, another host).
