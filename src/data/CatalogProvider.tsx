import React, { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Network from 'expo-network';
import { CATALOG } from './catalog';
import { CatalogContext } from './catalogContext';
import { validateCatalog, validateManifest } from './remoteCatalog';
import { BACKEND } from '../constants/backend';
import { fetchJson } from '../api/http';
import {
  customSourceToMediaItem,
  loadCustomSources,
  subscribeCustomSources,
} from '../storage/customSources';
import type { MediaItem } from '../types/media';

const CACHE_FILE = 'catalog-cache-v1.json';
const REFRESH_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Catalogue resolution order:
 * 1. remote catalogue (`BACKEND.catalogUrl`) when configured, validated
 *    against its manifest and cached locally for offline use;
 * 2. the bundled demo catalogue (`src/data/catalog.ts`) otherwise.
 * Sources added by the user in the app are always merged on top.
 * No account is required in any case.
 */
export function CatalogProvider({ children }: { children: React.ReactNode }) {
  const [remote, setRemote] = useState<MediaItem[]>(CATALOG);
  const [custom, setCustom] = useState<MediaItem[]>([]);

  // User-added sources, refreshed whenever they change.
  useEffect(() => {
    let alive = true;
    const reload = () => {
      void loadCustomSources().then(list => {
        if (alive) setCustom(list.map(customSourceToMediaItem));
      });
    };
    reload();
    const sub = subscribeCustomSources(reload);
    return () => { alive = false; sub.remove(); };
  }, []);

  // Remote catalogue (optional).
  useEffect(() => {
    const baseUrl = BACKEND.catalogUrl;
    if (!baseUrl) return;
    let alive = true;
    let busy = false;
    let version = '';
    let lastSuccess = 0;
    const controller = new AbortController();
    const refresh = async () => {
      if (!alive || busy || Date.now() - lastSuccess < REFRESH_INTERVAL_MS) return;
      busy = true;
      try {
        const manifest = validateManifest(await fetchJson(`${baseUrl}/manifest.json`, { signal: controller.signal }, 15000));
        if (!alive) return;
        if (manifest.version !== version) {
          const items = validateCatalog(await fetchJson(`${baseUrl}/catalog.json?v=${manifest.version}`,
            { signal: controller.signal }, 60000), manifest.count);
          if (!alive) return;
          // Apply only a complete validated snapshot. Persist before recording its version.
          try {
            const temporary = new File(Paths.document, `${CACHE_FILE}.tmp`);
            await temporary.write(JSON.stringify({ manifest, items }));
            await temporary.move(new File(Paths.document, CACHE_FILE), { overwrite: true });
          }
          catch (error) { console.warn('Catalogue cache save failed:', error); }
          if (!alive) return;
          setRemote(items);
          version = manifest.version;
        }
        lastSuccess = Date.now();
      } catch (error) {
        if (alive) console.warn('Catalogue refresh unavailable; keeping local snapshot:', error);
      } finally { busy = false; }
    };
    const hydrate = async () => {
      try {
        const cachedFile = new File(Paths.document, CACHE_FILE);
        const raw = cachedFile.exists ? await cachedFile.text() : null;
        if (raw && alive) {
          const cached = JSON.parse(raw);
          const manifest = validateManifest(cached.manifest);
          const items = validateCatalog(cached.items, manifest.count);
          if (alive) { setRemote(items); version = manifest.version; }
        }
      } catch (error) { console.warn('Invalid catalogue cache; fetching remote catalogue:', error); }
      if (alive) await refresh();
    };
    // No refresh may overtake hydration and then be overwritten by older cache data.
    let hydrated = false;
    void hydrate().finally(() => { hydrated = true; });
    const app = AppState.addEventListener('change', state => { if (state === 'active' && hydrated) void refresh(); });
    const network = Network.addNetworkStateListener(state => {
      if (state.isConnected === true && state.isInternetReachable !== false && hydrated) void refresh();
    });
    const timer = setInterval(() => { if (hydrated && AppState.currentState === 'active') void refresh(); }, REFRESH_INTERVAL_MS);
    return () => { alive = false; controller.abort(); clearInterval(timer); app.remove(); network.remove(); };
  }, []);

  const catalog = useMemo(() => {
    if (!custom.length) return remote;
    const customIds = new Set(custom.map(item => item.id));
    return [...custom, ...remote.filter(item => !customIds.has(item.id))];
  }, [custom, remote]);

  const value = useMemo(() => ({ catalog, byId: new Map(catalog.map(item => [item.id, item])) }), [catalog]);
  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}
