// TMDB configuration. The read token is optional: without it the app
// simply skips live TMDB lookups (trending rails, episode stills) and
// falls back to catalogue data.
//
// Set EXPO_PUBLIC_TMDB_READ_TOKEN in `.env` (see `.env.example`).
// Note: EXPO_PUBLIC_* values are inlined into the app bundle, so use a
// read-only TMDB token — never a secret with write access.
const readToken = process.env.EXPO_PUBLIC_TMDB_READ_TOKEN ?? '';

export const TMDB = {
  readToken,
  apiKey: '',
  /** Live TMDB lookups are enabled only when a token is configured. */
  enabled: readToken.length > 0,
  baseUrl: 'https://api.themoviedb.org/3',
  imageBaseUrl: 'https://image.tmdb.org/t/p',
  language: 'fr-FR',
  region: 'FR',
} as const;
