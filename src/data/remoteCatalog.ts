import type { MediaItem } from '../types/media';

export interface CatalogManifest { schemaVersion: 1; version: string; count: number; updatedAt: string }

const isUrl = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !!url.hostname; }
  catch { return false; }
};

export function validateManifest(value: unknown): CatalogManifest {
  const m = value as Partial<CatalogManifest> | null;
  if (!m || m.schemaVersion !== 1 || typeof m.version !== 'string' || !/^[a-f0-9]{64}$/.test(m.version) ||
      !Number.isInteger(m.count) || m.count! <= 0 || m.count! > 50000 ||
      typeof m.updatedAt !== 'string' || !Number.isFinite(Date.parse(m.updatedAt))) throw Error('Invalid catalogue manifest');
  return m as CatalogManifest;
}

export function validateCatalog(value: unknown, expectedCount?: number): MediaItem[] {
  if (!Array.isArray(value) || !value.length || value.length > 50000 ||
      (expectedCount !== undefined && value.length !== expectedCount)) throw Error('Invalid catalogue size');
  const ids = new Set<string>();
  return value.map(raw => {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id || ids.has(raw.id) ||
        typeof raw.title !== 'string' || !raw.title.trim() || !['movie', 'series', 'live'].includes(raw.type) ||
        !isUrl(raw.streamUrl) || !Array.isArray(raw.genres) || raw.genres.some((g: unknown) => typeof g !== 'string') ||
        typeof raw.synopsis !== 'string' || !Number.isFinite(raw.year) || !Number.isFinite(raw.matchScore) ||
        typeof raw.duration !== 'string' || typeof raw.ageRating !== 'string' ||
        !['4K HDR', '1080p FHD', '720p HD', 'EN DIRECT'].includes(raw.quality) ||
        (raw.posterUrl && !isUrl(raw.posterUrl)) || (raw.backdropUrl && !isUrl(raw.backdropUrl)) ||
        (raw.cast && (!Array.isArray(raw.cast) || raw.cast.some((c: unknown) => typeof c !== 'string')))) {
      throw Error('Invalid catalogue entry');
    }
    if (raw.episodeUrls != null && (!Array.isArray(raw.episodeUrls) || raw.episodeUrls.some((e: { url?: unknown; name?: unknown }) =>
      !e || !isUrl(e.url) || (e.name != null && typeof e.name !== 'string')))) throw Error('Invalid episode source');
    ids.add(raw.id);
    // Keep the catalogue contract small; do not load arbitrary remote episode objects.
    return { id: raw.id, title: raw.title, type: raw.type, streamUrl: raw.streamUrl,
      posterUrl: (raw.posterUrl || '').replace('/w600_and_h900_bestv2/', '/w342/'),
      backdropUrl: (raw.backdropUrl || '').replace('/w3840_and_h2160_multi_faces/', '/w1280/'),
      synopsis: raw.synopsis, genres: [...raw.genres], year: raw.year, matchScore: raw.matchScore,
      quality: raw.quality, duration: raw.duration, ageRating: raw.ageRating,
      cast: raw.cast, originalTitle: typeof raw.originalTitle === 'string' ? raw.originalTitle : undefined,
      isFeatured: raw.isFeatured === true, isTrending: raw.isTrending === true,
      episodeUrls: raw.episodeUrls?.map((e: { url: string; name?: string }) => ({ url: e.url, name: e.name })) };
  });
}
