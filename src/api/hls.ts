// Normalisation des sources HLS et repli vers une variante directe.
//
// Contexte : AVPlayer iOS rejette certaines master playlists avec
// `CoreMediaErrorDomain error -12646` (playlist parse error), typiquement
// quand les tags EXT-X-MEDIA sous-titres VTT ne respectent pas strictement
// la spec (ex: #EXT-X-VERSION:3 + URI .vtt directe). Dans ce cas, basculer
// sur une variante vidéo peut permettre la lecture, mais retire les pistes
// externes. Quand un proxy HLS générique est configuré
// (`EXPO_PUBLIC_HLS_PROXY_URL`, voir `server/hls`), la source est réparée
// par le proxy et conserve audio/sous-titres ; sinon elle est lue telle quelle.

import { BACKEND } from '../constants/backend';
import { apiHeaders } from './access';

export function normalizedStreamUrl(source: string): string {
  if (!BACKEND.hlsProxyUrl) return source;
  try {
    const url = new URL(source);
    const proxy = new URL(BACKEND.hlsProxyUrl);
    if (['https:', 'http:'].includes(url.protocol) && url.pathname.endsWith('.m3u8') &&
        url.origin !== proxy.origin) {
      return `${BACKEND.hlsProxyUrl}/manifest.m3u8?url=${encodeURIComponent(source)}`;
    }
  } catch { /* A local file or unsupported URL stays unchanged. */ }
  return source;
}

function originalStreamUrl(source: string): string {
  return source;
}

interface Variant {
  bandwidth: number;
  uri: string;
}

/** Parse une master playlist et retourne l'URL absolue de la meilleure variante, ou null. */
export function pickVariantUrl(masterText: string, baseUrl: string): string | null {
  const lines = masterText.split(/\r?\n/);
  const variants: Variant[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
    const bwMatch = line.match(/BANDWIDTH=(\d+)/);
    const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : 0;
    // L'URI est sur la première ligne non vide et non commentaire qui suit.
    let uri = '';
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next) continue;
      if (next.startsWith('#')) continue;
      uri = next;
      break;
    }
    if (uri) variants.push({ bandwidth, uri });
  }

  if (variants.length === 0) return null;
  variants.sort((a, b) => b.bandwidth - a.bandwidth);

  for (const v of variants) {
    try {
      return new URL(v.uri, baseUrl).toString();
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Télécharge la playlist à `masterUrl` et retourne l'URL de la meilleure
 * variante, ou null si ce n'est pas une master / échec réseau.
 */
export async function resolveVariantUrl(masterUrl: string, timeoutMs = 10000): Promise<string | null> {
  masterUrl = originalStreamUrl(masterUrl);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(masterUrl, {
      signal: ctrl.signal,
      headers: { ...apiHeaders(masterUrl), Accept: 'application/vnd.apple.mpegurl, application/x-mpegurl, */*' },
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.includes('#EXT-X-STREAM-INF')) return null;
    const variant = pickVariantUrl(text, masterUrl);
    if (!variant || variant === masterUrl) return null;
    return variant;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Cache mémoire des résolutions pour un lancement instantané (0ms aux réouvertures)
const streamUrlCache = new Map<string, { url: string; expires: number }>();
function cacheStreamUrl(key: string, url: string): void {
  if (streamUrlCache.size >= 100) streamUrlCache.delete(streamUrlCache.keys().next().value!);
  streamUrlCache.set(key, { url, expires: Date.now() + 5 * 60 * 1000 });
}

/**
 * Détecte les sous-titres VTT directs, qui devraient être référencés via une playlist HLS.
 * Les pistes audio séparées sont conformes à HLS et doivent rester sélectionnables.
 */
export function hasIncompatibleMediaTags(manifestText: string): boolean {
  return manifestText.split(/\r?\n/).some(line =>
    line.trim().startsWith('#EXT-X-MEDIA:') &&
    /[:,]\s*TYPE=SUBTITLES(?:,|$)/i.test(line) &&
    /URI="[^"]+\.vtt(?:\?[^"]*)?"/i.test(line)
  );
}

/**
 * Normalise la source connue en conservant ses pistes audio et sous-titres.
 * Pour une autre source avec sous-titres VTT directs non conformes,
 * utilise la meilleure variante vidéo directe.
 * Si le flux est déjà conforme ou direct, le renvoie sans modification.
 */
export async function resolvePlayableStreamUrl(streamUrl: string, timeoutMs = 6000, bypassCache = false): Promise<string> {
  if (!streamUrl || typeof streamUrl !== 'string') return streamUrl;
  if (!streamUrl.includes('.m3u8')) return streamUrl;

  const cached = streamUrlCache.get(streamUrl);
  if (!bypassCache && cached && cached.expires > Date.now()) return cached.url;
  streamUrlCache.delete(streamUrl);

  // Repair metadata through the optional HLS proxy instead of stripping
  // audio/subtitles from the master.
  const normalized = normalizedStreamUrl(streamUrl);
  if (normalized !== streamUrl || (BACKEND.hlsProxyUrl && streamUrl.startsWith(`${BACKEND.hlsProxyUrl}/manifest.m3u8?`))) {
    cacheStreamUrl(streamUrl, normalized);
    return normalized;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    const res = await fetch(streamUrl, {
      signal: ctrl.signal,
      headers: { Accept: 'application/vnd.apple.mpegurl, application/x-mpegurl, */*' },
    });
    if (!res.ok) {
      return streamUrl;
    }

    const text = await res.text();
    if (!text.includes('#EXT-X-STREAM-INF')) {
      cacheStreamUrl(streamUrl, streamUrl);
      return streamUrl;
    }

    // Un groupe audio externe valide ne justifie pas de supprimer les pistes.
    if (hasIncompatibleMediaTags(text)) {
      const variant = pickVariantUrl(text, streamUrl);
      if (variant) {
        cacheStreamUrl(streamUrl, variant);
        return variant;
      }
    }

    cacheStreamUrl(streamUrl, streamUrl);
    return streamUrl;
  } catch {
    return streamUrl;
  } finally {
    clearTimeout(timer);
  }
}

