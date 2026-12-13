# Contributing

Issues and pull requests are welcome.

## Setup

```bash
npm install
cp .env.example .env   # optional, blank values run fully locally
npm start
```

## Before opening a PR

```bash
npm run typecheck
npm test
npm run test:server
```

- Match the existing code style (TypeScript strict, no new dependencies
  without justification).
- Add or update tests for behaviour changes; the JS suite lives in
  `tests/*.test.cjs`, the Python server tests in `tests/test_*.py`.
- Keep personal configuration out of the repo: endpoints, tokens and
  catalogue data belong in `.env` / your own catalogue, never in source.
- Expo SDK in this repo is **57** — check the versioned docs at
  <https://docs.expo.dev/versions/v57.0.0/> before using Expo APIs.

## Reporting bugs

Use the issue templates. For security vulnerabilities, follow
[`SECURITY.md`](SECURITY.md) instead of opening a public issue.
