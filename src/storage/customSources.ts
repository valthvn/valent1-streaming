import AsyncStorage from '@react-native-async-storage/async-storage';
import { DeviceEventEmitter } from 'react-native';
import type { MediaItem } from '../types/media';

/**
 * Sources added by the user in the app (Profile → Sources).
 * They are stored locally, merged into the catalogue by
 * `CatalogProvider`, and known to the rest of the app through
 * `subscribeCustomSources`.
 */
export const CUSTOM_SOURCES_KEY = '@streamflow_custom_sources';
export const CUSTOM_SOURCES_EVENT = 'streamflow:custom-sources-changed';

export interface CustomSource {
  id: string;
  title: string;
  url: string;
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname;
  } catch {
    return false;
  }
}

function sourceId(url: string): string {
  let hash = 0;
  for (let i = 0; i < url.length; i++) hash = ((hash << 5) - hash + url.charCodeAt(i)) | 0;
  return `custom-${(hash >>> 0).toString(36)}`;
}

/** Parse/validate an unknown persisted value. Invalid rows are dropped. */
export function parseCustomSources(value: unknown): CustomSource[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const sources: CustomSource[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const { id, title, url } = raw as Partial<CustomSource>;
    if (!isHttpUrl(url) || seen.has(url)) continue;
    seen.add(url);
    sources.push({
      id: typeof id === 'string' && id ? id : sourceId(url),
      title: typeof title === 'string' && title.trim() ? title.trim() : new URL(url).hostname,
      url,
    });
  }
  return sources;
}

export function customSourceToMediaItem(source: CustomSource): MediaItem {
  return {
    id: source.id,
    title: source.title,
    type: 'movie',
    streamUrl: source.url,
    backdropUrl: '',
    posterUrl: '',
    synopsis: 'Source ajoutée localement depuis l’app.',
    genres: ['Mes sources'],
    year: 0,
    // Neutral placeholder score: user sources carry no external rating.
    matchScore: 80,
    quality: source.url.toLowerCase().includes('.m3u8') ? '720p HD' : '1080p FHD',
    duration: '—',
    ageRating: 'TP',
  };
}

export async function loadCustomSources(): Promise<CustomSource[]> {
  try {
    const raw = await AsyncStorage.getItem(CUSTOM_SOURCES_KEY);
    return raw ? parseCustomSources(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export async function saveCustomSources(sources: CustomSource[]): Promise<void> {
  const clean = parseCustomSources(sources);
  await AsyncStorage.setItem(CUSTOM_SOURCES_KEY, JSON.stringify(clean));
  DeviceEventEmitter.emit(CUSTOM_SOURCES_EVENT);
}

export function subscribeCustomSources(listener: () => void): { remove: () => void } {
  return DeviceEventEmitter.addListener(CUSTOM_SOURCES_EVENT, listener);
}
