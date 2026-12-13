# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for security vulnerabilities.
Use GitHub's private vulnerability reporting:
<https://github.com/valthvn/valent1-streaming/security/advisories/new>
(or the repository's *Report a vulnerability* button).

Include affected versions/platforms, reproduction steps, and impact.
We aim to acknowledge within a few days.

## Scope notes for self-hosters

- `EXPO_PUBLIC_*` values are embedded in the app binary. Only put
  read-only, revocable values there (e.g. a TMDB *read* token) — never
  PocketBase admin credentials or signing keys.
- The optional backend in `server/` exposes PocketBase and the HLS
  proxy through Caddy. The HLS proxy only fetches hostnames listed in
  `HLS_ALLOWED_HOSTS`; keep that list minimal and specific.
- A remotely hosted catalogue (`EXPO_PUBLIC_CATALOG_URL`) is public data
  by design: the app validates its shape and manifest hash, but do not
  embed credentials or signed per-user URLs in it.
