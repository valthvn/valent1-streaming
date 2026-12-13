import { useState, useEffect, useCallback, useMemo } from 'react';
import type { WatchProgress } from '../types/media';
import { useCatalog } from '../data/catalogContext';
import { accountKeys, parseHistory, readStored, writeAccountStored } from '../storage/accountData';

export function useWatchHistory(userId?: string) {
  const { byId } = useCatalog();
  const key = accountKeys(userId).history;
  const [history, setHistory] = useState<Record<string, WatchProgress>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    readStored(key, parseHistory)
      .then(value => { if (alive) { setHistory(value); setLoading(false); } })
      .catch(err => console.warn('Failed to load watch history:', err));
    return () => { alive = false; };
  }, [key]);

  useEffect(() => {
    if (!loading) void writeAccountStored(key, history).catch(err => console.warn('Failed to save history:', err));
  }, [key, history, loading]);

  const updateProgress = useCallback((mediaId: string, currentTime: number, duration: number) => {
    if (loading || !mediaId || !Number.isFinite(duration) || duration <= 0 ||
        !Number.isFinite(currentTime) || currentTime < 0) return;
    const time = Math.min(currentTime, duration);
    setHistory(prev => {
      if (prev[mediaId]?.currentTime === time && prev[mediaId]?.duration === duration) return prev;
      return { ...prev, [mediaId]: { mediaId, currentTime: time, duration,
        lastWatched: Date.now(), completed: time / duration >= 0.95 } };
    });
  }, [loading]);

  const getProgress = useCallback((mediaId: string): WatchProgress | null => history[mediaId] ?? null, [history]);

  const clearItem = useCallback((mediaId: string) => {
    if (loading) return;
    setHistory(prev => {
      const next = { ...prev };
      for (const id of Object.keys(next)) {
        if (id === mediaId || id.startsWith(`${mediaId}_ep_`)) delete next[id];
      }
      return next;
    });
  }, [loading]);

  const continueWatchingItems = useMemo(() => {
    const latest = new Map<string, WatchProgress>();
    for (const p of Object.values(history)) {
      const id = p.mediaId.split('_ep_')[0];
      if (!latest.has(id) || p.lastWatched > latest.get(id)!.lastWatched) latest.set(id, p);
    }
    return [...latest.entries()]
      .filter(([, p]) => !p.completed && p.currentTime > 5)
      .sort(([, a], [, b]) => b.lastWatched - a.lastWatched)
      .flatMap(([id, progress]) => {
        const media = byId.get(id);
        return media ? [{ media, progress }] : [];
      });
  }, [history, byId]);

  return { history, continueWatchingItems, updateProgress, getProgress, clearItem, loading };
}
