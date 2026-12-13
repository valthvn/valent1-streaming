// Optional backend configuration, set at build time via `.env`
// (see `.env.example`). Every value is optional: with no configuration
// the app runs fully locally (bundled demo catalogue + your own sources,
// local favorites/history/downloads, no account required).
//
// - EXPO_PUBLIC_API_URL     PocketBase base URL (auth + sync), e.g. https://api.example.com
// - EXPO_PUBLIC_CATALOG_URL Base URL hosting catalog.json + manifest.json.
//                             Defaults to "<API_URL>/catalog" when an API URL is set.
// - EXPO_PUBLIC_HLS_PROXY_URL Optional generic HLS repair proxy (see server/hls).
const apiUrl = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, '');
const catalogUrl = (process.env.EXPO_PUBLIC_CATALOG_URL ?? '').replace(/\/+$/, '');
const hlsProxyUrl = (process.env.EXPO_PUBLIC_HLS_PROXY_URL ?? '').replace(/\/+$/, '');

export const BACKEND = {
  baseUrl: apiUrl,
  /** True when a PocketBase backend is configured. */
  enabled: apiUrl.length > 0,
  catalogUrl: catalogUrl || (apiUrl ? `${apiUrl}/catalog` : ''),
  hlsProxyUrl,
} as const;
