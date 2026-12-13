import { createContext, useContext } from 'react';
import { CATALOG, CATALOG_BY_ID } from './catalog';
import type { MediaItem } from '../types/media';

export const CatalogContext = createContext<{ catalog: MediaItem[]; byId: Map<string, MediaItem> }>({
  catalog: CATALOG, byId: CATALOG_BY_ID,
});

export const useCatalog = () => useContext(CatalogContext);
