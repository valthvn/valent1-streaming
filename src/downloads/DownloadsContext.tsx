/**
 * Downloads — Téléchargements hors-ligne HLS (films + épisodes).
 *
 * - 1 seul téléchargement actif à la fois, les autres attendent en file.
 * - Pause auto si perte de connexion, reprise auto au retour.
 * - Vérification de l'espace disque disponible avant démarrage.
 * - Persistance AsyncStorage : les encours repassent en pause au redémarrage,
 *   les terminés sont vérifiés (fichier manquant -> erreur + re-téléchargement).
 * - Reprise : les segments déjà présents sont sautés (pas de gaspillage data).
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import * as Network from 'expo-network';
import { Directory, File, Paths } from 'expo-file-system';
import {
  downloadHlsOffline,
  downloadCover,
  probeLocalBundle,
  repairExistingMp4,
  OfflineQuality,
  OFFLINE_QUALITY_LABEL,
} from '../api/hlsOffline';
import { MediaItem, Episode } from '../types/media';
import { writeStored } from '../storage/accountData';

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'done' | 'error';

export interface DownloadRecord {
  key: string;
  mediaId: string;
  episodeId: string | null;
  title: string;
  subtitle: string | null;
  posterUrl: string | null;
  /** file:// de la cover locale (miniature épisode ou poster), null si absente */
  localCoverUri: string | null;
  remoteUrl: string;
  quality: OfflineQuality;
  qualityLabel: string;
  status: DownloadStatus;
  progress: number;
  bytesDownloaded: number;
  bytesTotal: number | null;
  segmentsDone: number;
  segmentsTotal: number | null;
  localUri: string | null;
  error: string | null;
  autoPaused: boolean;
  createdAt: number;
  /** Durée réelle du flux en secondes (évite tout débordement 25h fMP4) */
  duration?: number;
}

interface DownloadsContextValue {
  downloads: DownloadRecord[];
  /** URI de lecture : http://127.0.0.1 si le serveur local tourne, sinon file:// */
  getLocalUri: (mediaId: string, episodeId?: string) => string | null;
  /** Convertit une file:// URI enregistrée en URL lisible (serveur local si dispo) */
  toServeUrl: (fileUri: string) => string;
  getRecord: (mediaId: string, episodeId?: string) => DownloadRecord | undefined;
  startDownload: (media: MediaItem, episode: Episode | null, quality: OfflineQuality) => Promise<void>;
  pauseDownload: (key: string) => void;
  resumeDownload: (key: string) => void;
  removeDownload: (key: string) => Promise<void>;
  /** Bascule en erreur si le bundle local est incomplet/manquant. Retourne false si KO. */
  verifyLocal: (key: string) => boolean;
  /** true quand le serveur HTTP local répond (lecture hors-ligne possible) */
  serverReady: boolean;
  totalBytes: number;
}

const STORE_KEY = '@streamflow_downloads_v1';
const MIN_FREE_BYTES = 1 * 1024 * 1024 * 1024;

export const downloadKeyFor = (mediaId: string, episodeId?: string | null): string =>
  episodeId ? `ep:${mediaId}:${episodeId}` : `movie:${mediaId}`;

function offlineDir(key: string): Directory {
  const safe = key.replace(/[^a-zA-Z0-9_-]/g, '_');
  return new Directory(Paths.document, 'offline', safe);
}

const DownloadsContext = createContext<DownloadsContextValue | null>(null);

export function DownloadsProvider({ children }: { children: React.ReactNode }) {
  const [downloads, setDownloads] = useState<DownloadRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const activeRef = useRef<{ key: string; abort: AbortController; done: Promise<void> } | null>(null);
  const mountedRef = useRef(true);
  const downloadsRef = useRef<DownloadRecord[]>([]);

  const updateDownloads = useCallback((update: (list: DownloadRecord[]) => DownloadRecord[]) => {
    if (!mountedRef.current) return;
    const next = update(downloadsRef.current);
    downloadsRef.current = next;
    setDownloads(next);
  }, []);

  const persist = useCallback(async (list: DownloadRecord[]) => {
    try {
      await writeStored(STORE_KEY, list);
    } catch (e) {
      console.warn('Downloads persist failed:', e);
    }
  }, []);

  const patch = useCallback(
    (key: string, p: Partial<DownloadRecord>) => {
      updateDownloads(prev => {
        const next = prev.map(r => (r.key === key ? { ...r, ...p } : r));
        return next;
      });
    },
    [updateDownloads]
  );

  // Sauvegarde groupée de la progression, immédiate sur une transition d'état.
  const previousStatuses = useRef('');
  const lastPersistAt = useRef(0);
  useEffect(() => {
    if (!loaded) return;
    const statuses = downloads.map(r => `${r.key}:${r.status}`).join('|');
    if (statuses !== previousStatuses.current) {
      previousStatuses.current = statuses;
      lastPersistAt.current = Date.now();
      void persist(downloads);
      return;
    }
    const timer = setTimeout(() => {
      lastPersistAt.current = Date.now();
      void persist(downloadsRef.current);
    }, Math.max(0, 1000 - (Date.now() - lastPersistAt.current)));
    return () => clearTimeout(timer);
  }, [downloads, loaded, persist]);

  useEffect(() => {
    mountedRef.current = true;
    const sub = AppState.addEventListener('change', state => {
      if (loaded && state !== 'active') void persist(downloadsRef.current);
    });
    return () => {
      sub.remove();
      mountedRef.current = false;
      activeRef.current?.abort.abort();
      if (loaded) void persist(downloadsRef.current);
    };
  }, [persist, loaded]);

  // ── Chargement initial : vérifie les fichiers, fige les encours en pause ──
  useEffect(() => {
    let alive = true;
    (async () => {
      let list: DownloadRecord[] = [];
      try {
        const raw = await AsyncStorage.getItem(STORE_KEY);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed)) list = parsed.filter(isDownloadRecord);
        }
      } catch {
        list = [];
      }
      list = list.map(r => {
        if (r.status === 'done') {
          if (!bundleComplete(r.localUri)) {
            return { ...r, status: 'error' as const, error: 'Fichier incomplet — relancez le téléchargement', localUri: null, progress: 0 };
          }
          return r;
        }
        if (r.status === 'downloading' || r.status === 'queued') {
          return { ...r, status: 'paused' as const, autoPaused: false };
        }
        return r;
      });
      if (!alive) return;
      updateDownloads(() => list);
      setLoaded(true);
      await persist(list);
      // Rattrapage des covers manquantes et réparation de la durée fMP4 (anciens téléchargements).
      for (const r of list) {
        if (!alive) break;
        if (r.status !== 'done') continue;
        if (r.localUri) {
          try {
            const f = new File(r.localUri);
            repairExistingMp4(f, r.duration);
          } catch {
            /* ignore */
          }
        }
        if (!r.localCoverUri && r.posterUrl) {
          try {
            const cover = await downloadCover(r.posterUrl, offlineDir(r.key));
            if (cover && alive) {
              updateDownloads(prev => {
                const next = prev.map(x => (x.key === r.key ? { ...x, localCoverUri: cover } : x));
                return next;
              });
            }
          } catch {
            /* ignore */
          }
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [persist, updateDownloads]);

  // Retourne l'URI directe du fichier fMP4 local (lecture native sans serveur HTTP)
  const toServeUrl = useCallback((fileUri: string): string => fileUri, []);

  const usedBytes = useMemo(
    () => downloads.reduce((t, r) => t + (r.status === 'done' ? r.bytesTotal ?? r.bytesDownloaded : r.bytesDownloaded), 0),
    [downloads]
  );

  const isOnline = useCallback(async (): Promise<boolean> => {
    try {
      const state = await Network.getNetworkStateAsync();
      return state.isConnected !== false && state.isInternetReachable !== false;
    } catch {
      return true;
    }
  }, []);

  // ── Pompe : 1 seul actif à la fois ─────────────────────────────────────────
  const pump = useCallback(async () => {
    if (!loaded || !mountedRef.current || activeRef.current) return;
    const next = downloadsRef.current.find(r => r.status === 'queued');
    if (!next) return;
    // Réserve le créneau AVANT le premier await : aucun second pump ne peut passer.
    const abort = new AbortController();
    let finish!: () => void;
    const task = { key: next.key, abort, done: new Promise<void>(resolve => { finish = resolve; }) };
    activeRef.current = task;
    let lastReport = 0;
    try {
      const online = await isOnline();
      if (abort.signal.aborted || downloadsRef.current.find(r => r.key === next.key)?.status !== 'queued') return;
      if (!online) {
        patch(next.key, { status: 'paused', autoPaused: true, error: 'En attente de connexion' });
        return;
      }
      if (Paths.availableDiskSpace < MIN_FREE_BYTES) {
        patch(next.key, { status: 'error', error: 'Espace disque insuffisant' });
        return;
      }
      patch(next.key, { status: 'downloading', error: null, autoPaused: false });
      // Conserve la master playlist : le moteur hors-ligne choisit la qualité demandée.
      const freshUrl = next.remoteUrl;
      const result = await downloadHlsOffline(freshUrl, next.quality, offlineDir(next.key), {
        signal: abort.signal,
        onProgress: p => {
          const now = Date.now();
          // Ne pas throttler le premier rapport reçu (permet de refléter immédiatement la reprise exacte)
          if (lastReport !== 0 && now - lastReport < 350 && p.segmentsDone < (p.segmentsTotal || 0)) return;
          lastReport = now;
          patch(next.key, {
            progress: p.segmentsTotal > 0 ? p.segmentsDone / p.segmentsTotal : 0,
            bytesDownloaded: p.bytesDownloaded,
            segmentsDone: p.segmentsDone,
            segmentsTotal: p.segmentsTotal,
          });
        },
      });
      if (abort.signal.aborted) return;
      patch(next.key, {
        status: 'done',
        progress: 1,
        bytesDownloaded: result.bytesTotal,
        bytesTotal: result.bytesTotal,
        segmentsDone: result.segments,
        segmentsTotal: result.segments,
        localUri: result.localUri,
        qualityLabel: result.qualityLabel,
        duration: result.duration,
        error: null,
      });
      // Cover locale (best-effort, après le marquage done pour ne pas bloquer).
      try {
        const cover = await downloadCover(next.posterUrl, offlineDir(next.key), abort.signal);
        if (cover) patch(next.key, { localCoverUri: cover });
      } catch {
        /* ignore */
      }
    } catch (e: any) {
      const isAborted = abort.signal.aborted || e?.name === 'AbortError' || e?.message === 'Aborted';
      if (isAborted) {
        if (downloadsRef.current.find(r => r.key === next.key)?.status === 'downloading') {
          patch(next.key, { status: 'paused' });
        }
      } else {
        patch(next.key, { status: 'error', error: friendlyDownloadError(e) });
      }
    } finally {
      if (activeRef.current === task) {
        activeRef.current = null;
      }
      finish();
      // Enchaîne le suivant.
      if (mountedRef.current) void Promise.resolve().then(() => pumpRef.current());
    }
  }, [loaded, isOnline, patch]);

  const pumpRef = useRef(pump);
  pumpRef.current = pump;

  useEffect(() => {
    if (loaded) pump();
  }, [loaded, downloads, pump]);

  // ── Réseau : pause auto si perte de connexion, reprise auto au retour ────
  useEffect(() => {
    const sub = Network.addNetworkStateListener(state => {
      const online = state.isConnected !== false && state.isInternetReachable !== false;
      if (!online && activeRef.current) {
        const rec = downloadsRef.current.find(r => r.key === activeRef.current?.key);
        activeRef.current.abort.abort();
        // Le créneau reste réservé pendant la jaquette, même après la fin de la vidéo.
        if (rec?.status === 'downloading' || rec?.status === 'queued') {
          patch(rec.key, { status: 'paused', autoPaused: true, error: 'En attente de connexion' });
        }
      } else if (online) {
        updateDownloads(list => list.map(r => r.status === 'paused' && r.autoPaused
          ? { ...r, status: 'queued', autoPaused: false, error: null } : r));
      }
    });
    return () => sub.remove();
  }, [patch, updateDownloads]);

  // ── API publique ───────────────────────────────────────────────────────────
  const getRecord = useCallback(
    (mediaId: string, episodeId?: string) =>
      downloadsRef.current.find(r => r.key === downloadKeyFor(mediaId, episodeId ?? null)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [downloads]
  );

  const getLocalUri = useCallback(
    (mediaId: string, episodeId?: string): string | null => {
      const rec = downloadsRef.current.find(r => r.key === downloadKeyFor(mediaId, episodeId ?? null));
      if (!rec || rec.status !== 'done' || !rec.localUri) return null;
      if (!bundleComplete(rec.localUri)) return null;
      return toServeUrl(rec.localUri);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [downloads, toServeUrl]
  );

  const startDownload = useCallback(
    async (media: MediaItem, episode: Episode | null, quality: OfflineQuality) => {
      if (!loaded) throw new Error('Chargement des téléchargements en cours');
      const key = downloadKeyFor(media.id, episode?.id ?? null);
      const existing = downloadsRef.current.find(r => r.key === key);
      if (existing && (existing.status === 'downloading' || existing.status === 'queued')) return;
      if (existing && existing.status === 'done') return;
      // Re-téléchargement après erreur : repart de zéro.
      if (existing) {
        try {
          offlineDir(key).delete();
        } catch {
          /* ignore */
        }
      }
      const rec: DownloadRecord = {
        key,
        mediaId: media.id,
        episodeId: episode?.id ?? null,
        title: media.title,
        subtitle: episode ? `S${episode.season} E${episode.episodeNumber} · ${episode.title}` : null,
        posterUrl: episode
          ? episode.thumbnailUrl || media.backdropUrl || media.posterUrl || null
          : media.posterUrl ?? null,
        localCoverUri: null,
        remoteUrl: (episode?.streamUrl && episode.streamUrl.trim() !== '') ? episode.streamUrl : media.streamUrl,
        quality,
        qualityLabel: OFFLINE_QUALITY_LABEL[quality],
        status: 'queued',
        progress: 0,
        bytesDownloaded: 0,
        bytesTotal: null,
        segmentsDone: 0,
        segmentsTotal: null,
        localUri: null,
        error: null,
        autoPaused: false,
        createdAt: Date.now(),
      };
      updateDownloads(prev => {
        const next = existing ? prev.map(r => (r.key === key ? rec : r)) : [...prev, rec];
        return next;
      });
    },
    [updateDownloads, loaded]
  );

  const pauseDownload = useCallback(
    (key: string) => {
      patch(key, { status: 'paused', autoPaused: false });
      if (activeRef.current?.key === key) {
        activeRef.current.abort.abort();
      }
    },
    [patch]
  );

  const resumeDownload = useCallback(
    (key: string) => {
      if (activeRef.current?.key === key) {
        const active = activeRef.current;
        active.abort.abort();
        void active.done.then(() => patch(key, { status: 'queued', error: null, autoPaused: false }));
        return;
      }
      patch(key, { status: 'queued', error: null, autoPaused: false });
    },
    [patch]
  );

  const removeDownload = useCallback(
    async (key: string) => {
      if (activeRef.current?.key === key) {
        const active = activeRef.current;
        active.abort.abort();
        await active.done;
      }
      try {
        offlineDir(key).delete();
      } catch {
        /* ignore */
      }
      updateDownloads(prev => {
        const next = prev.filter(r => r.key !== key);
        return next;
      });
    },
    [updateDownloads]
  );

  const verifyLocal = useCallback(
    (key: string): boolean => {
      const rec = downloadsRef.current.find(r => r.key === key);
      if (!rec) return false;
      if (bundleComplete(rec.localUri)) {
        if (rec.localUri) {
          try {
            const f = new File(rec.localUri);
            repairExistingMp4(f, rec.duration);
          } catch {
            /* ignore */
          }
        }
        return true;
      }
      patch(key, {
        status: 'error',
        error: 'Fichier incomplet — relancez le téléchargement',
        localUri: null,
        progress: 0,
      });
      return false;
    },
    [patch]
  );

  const value = useMemo(
    () => ({
      downloads,
      getLocalUri,
      toServeUrl,
      getRecord,
      startDownload,
      pauseDownload,
      resumeDownload,
      removeDownload,
      verifyLocal,
      serverReady: true,
      totalBytes: usedBytes,
    }),
    [downloads, getLocalUri, toServeUrl, getRecord, startDownload, pauseDownload, resumeDownload, removeDownload, verifyLocal, usedBytes]
  );

  return <DownloadsContext.Provider value={value}>{children}</DownloadsContext.Provider>;
}

function isDownloadRecord(value: unknown): value is DownloadRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<DownloadRecord>;
  return typeof r.key === 'string' && typeof r.mediaId === 'string' &&
    (r.episodeId === null || typeof r.episodeId === 'string') &&
    r.key === downloadKeyFor(r.mediaId, r.episodeId) &&
    typeof r.remoteUrl === 'string' && typeof r.title === 'string' &&
    ['eco', 'hd', 'source'].includes(r.quality ?? '') &&
    ['queued', 'downloading', 'paused', 'done', 'error'].includes(r.status ?? '') &&
    typeof r.bytesDownloaded === 'number' && Number.isFinite(r.bytesDownloaded) && r.bytesDownloaded >= 0 &&
    typeof r.progress === 'number' && Number.isFinite(r.progress) &&
    (r.localUri === null || typeof r.localUri === 'string');
}

/** Bundle local complet et lisible ? (master + 1er segment valide) */
function bundleComplete(localUri: string | null): boolean {
  return probeLocalBundle(localUri);
}

function friendlyDownloadError(e: any): string {
  const msg = e?.message ?? String(e);
  if (/Chiffrement non supporté/i.test(msg)) return 'Flux protégé — téléchargement impossible';
  if (/live non supporté/i.test(msg)) return 'Direct non téléchargeable';
  if (/Playlist vide/i.test(msg)) return 'Flux illisible — réessayez plus tard';
  if (/HTTP (\d+)/.test(msg)) return 'Serveur injoignable — réessayez plus tard';
  if (/Timeout|trop lente/i.test(msg)) return 'Connexion trop lente — réessayez plus tard';
  if (/illisible|invalide/i.test(msg)) return 'Réponse serveur invalide — réessayez plus tard';
  if (/Network|fetch|Failed to fetch/i.test(msg)) return 'Connexion perdue — reprise automatique au retour du réseau';
  return 'Échec du téléchargement — réessayez';
}

export function useDownloads(): DownloadsContextValue {
  const ctx = useContext(DownloadsContext);
  if (!ctx) throw new Error('useDownloads hors DownloadsProvider');
  return ctx;
}
