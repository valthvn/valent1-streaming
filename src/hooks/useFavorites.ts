import { useState, useEffect, useCallback, useMemo } from 'react';
import { useCatalog } from '../data/catalogContext';
import { accountKeys, parseFavorites, readStored, writeAccountStored } from '../storage/accountData';

export function useFavorites(userId?: string) {
  const { catalog } = useCatalog();
  const key = accountKeys(userId).favorites;
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    readStored(key, parseFavorites)
      .then(ids => { if (alive) { setFavoriteIds(ids); setLoading(false); } })
      .catch(err => console.warn('Failed to load favorites:', err));
    return () => { alive = false; };
  }, [key]);

  useEffect(() => {
    if (!loading) void writeAccountStored(key, favoriteIds).catch(err => console.warn('Failed to save favorites:', err));
  }, [key, favoriteIds, loading]);

  const toggleFavorite = useCallback((id: string) => {
    if (loading) return;
    setFavoriteIds(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
  }, [loading]);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const isFavorite = useCallback((id: string) => favoriteSet.has(id), [favoriteSet]);
  const favoriteItems = useMemo(() => catalog.filter(item => favoriteSet.has(item.id)), [favoriteSet, catalog]);

  return { favoriteIds, favoriteItems, isFavorite, toggleFavorite, loading };
}
