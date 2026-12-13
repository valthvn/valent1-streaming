import { useCallback, useEffect, useState } from 'react';
import {
  loadCustomSources,
  saveCustomSources,
  subscribeCustomSources,
  type CustomSource,
} from '../storage/customSources';

export function useCustomSources(): {
  sources: CustomSource[];
  addSource: (title: string, url: string) => Promise<boolean>;
  removeSource: (id: string) => Promise<void>;
} {
  const [sources, setSources] = useState<CustomSource[]>([]);

  useEffect(() => {
    let alive = true;
    void loadCustomSources().then(list => { if (alive) setSources(list); });
    const sub = subscribeCustomSources(() => {
      void loadCustomSources().then(list => { if (alive) setSources(list); });
    });
    return () => { alive = false; sub.remove(); };
  }, []);

  const addSource = useCallback(async (title: string, url: string) => {
    const trimmedUrl = url.trim();
    try {
      const parsed = new URL(trimmedUrl);
      if (!['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname) return false;
    } catch {
      return false;
    }
    const current = await loadCustomSources();
    if (current.some(s => s.url === trimmedUrl)) return false;
    await saveCustomSources([
      ...current,
      {
        id: `custom-${Date.now().toString(36)}`,
        title: title.trim() || new URL(trimmedUrl).hostname,
        url: trimmedUrl,
      },
    ]);
    return true;
  }, []);

  const removeSource = useCallback(async (id: string) => {
    const current = await loadCustomSources();
    await saveCustomSources(current.filter(s => s.id !== id));
  }, []);

  return { sources, addSource, removeSource };
}
