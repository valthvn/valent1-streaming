import { DEMO_CATALOG } from './demoCatalog';
import type { MediaItem } from '../types/media';

/**
 * Bundled catalogue used when no remote catalogue is configured.
 * `CatalogProvider` replaces it at runtime with a validated remote
 * catalogue (when `EXPO_PUBLIC_CATALOG_URL` is set) and always merges
 * the user's own locally added sources on top.
 */
export const CATALOG: MediaItem[] = DEMO_CATALOG;

export const CATALOG_BY_ID = new Map(CATALOG.map(item => [item.id, item]));

export const CATEGORIES = [
  'Tout',
  'Films',
  'Séries',
  'Action',
  'Comédie',
  'Horreur',
  'Science-Fiction',
  'Animation',
  'Aventure',
  'Drame',
  'Thriller',
  'Documentaire',
  'Romance',
  'Familial'
];
