import React, { useState, useRef, useEffect } from 'react';
import {
  Alert,
  StyleSheet,
  View,
  StatusBar,
  TouchableOpacity,
  Platform,
  Animated,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';

// Data & Types
import { CatalogProvider } from './src/data/CatalogProvider';
import { useCatalog } from './src/data/catalogContext';
import { MediaItem, Episode } from './src/types/media';
import { getEpisodes } from './src/data/episodes';
import * as ScreenOrientation from 'expo-screen-orientation';
import { lockScreenOrientation } from './src/playback/orientation';
import { THEME } from './src/constants/theme';

// Hooks
import { useFavorites } from './src/hooks/useFavorites';
import { useWatchHistory } from './src/hooks/useWatchHistory';
import { useAppFonts } from './src/hooks/useAppFonts';
import { AuthProvider, useAuth } from './src/hooks/useAuth';
import { useIsOffline } from './src/hooks/useIsOffline';
import { DownloadsProvider, useDownloads, DownloadRecord } from './src/downloads/DownloadsContext';
import {
  pullAndMerge,
  migrateGuestData,
  pushFavorites,
  pushWatch,
  resetSyncCache,
} from './src/sync/accountSync';

// Screens & components
import { HomeView } from './src/components/HomeView';
import { DetailView } from './src/components/DetailView';
import { ProfileScreen } from './src/components/ProfileScreen';
import { SearchView } from './src/components/SearchView';
import { VideoPlayerView } from './src/components/VideoPlayerView';
import { OfflineView } from './src/components/OfflineView';
import { resolvePlayableStreamUrl } from './src/api/hls';

type TabType = 'home' | 'catalog' | 'profile';

interface ActiveStream {
  streamUrl: string;
  title: string;
  subtitle?: string;
  initialTime?: number;
  isLive?: boolean;
  isLocalFile?: boolean;
  mediaId?: string;
  expectedDuration?: number;
}

export default function App() {
  useEffect(() => {
    lockScreenOrientation(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
  }, []);

  return (
    <SafeAreaProvider>
      <AuthProvider>
      <CatalogProvider>
        <DownloadsProvider>
          <GatedApp />
        </DownloadsProvider>
      </CatalogProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

// Attend polices + session, fusionne compte<->local AVANT le montage
// des hooks (ils chargent AsyncStorage au mount).
function GatedApp() {
  const fontsReady = useAppFonts();
  const { user, token, loading: authLoading } = useAuth();
  const [syncedKey, setSyncedKey] = useState<string | null>(null);
  const key = user?.id ?? 'guest';
  // Clé du dernier MainApp monté : guest -> user.id = connexion fraîche -> profil.
  // Lancement avec session restaurée -> accueil.
  const prevKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!fontsReady || authLoading) return;
    let alive = true;
    const controller = new AbortController();
    (async () => {
      resetSyncCache();
      if (user && token) {
        // Masque pendant la fusion pour remonter MainApp sur données fusionnées.
        try {
          await migrateGuestData(user.id);
          if (!alive) return;
          await pullAndMerge(user.id, token, controller.signal);
        } catch (e) {
          console.warn('Account sync failed, local only:', e);
        }
      }
      if (alive) setSyncedKey(key);
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [fontsReady, authLoading, key, token]);

  if (!fontsReady || authLoading || syncedKey !== key) return null;
  // Guests browse locally; signing in (Profile tab) is only needed to
  // sync favorites/history when a backend is configured.
  const initialTab: TabType = prevKeyRef.current === 'guest' && key !== 'guest' ? 'profile' : 'home';
  prevKeyRef.current = key;
  return <MainApp key={key} initialTab={initialTab} />;
}

function MainApp({ initialTab }: { initialTab: TabType }) {
  const { catalog } = useCatalog();
  const insets = useSafeAreaInsets();
  const { user, token, logout } = useAuth();
  const { getLocalUri, verifyLocal, toServeUrl, getRecord } = useDownloads();
  // Bascule auto vers la page hors-ligne quand la connexion tombe.
  const isOffline = useIsOffline();
  const [activeTab, setActiveTab] = useState<TabType>(initialTab);
  const [detailItem, setDetailItem] = useState<MediaItem | null>(null);
  const [activeStream, setActiveStream] = useState<ActiveStream | null>(null);
  const playRequestRef = useRef(0);

  const { isFavorite, toggleFavorite, favoriteItems, favoriteIds, loading: favoritesLoading } = useFavorites(user?.id);
  const { continueWatchingItems, updateProgress, getProgress, history, clearItem, loading: historyLoading } = useWatchHistory(user?.id);

  // Push compte en debounce quand le local change (connecté uniquement).
  useEffect(() => {
    if (!user || !token || favoritesLoading || isOffline) return;
    const t = setTimeout(() => {
      pushFavorites(user.id, token, favoriteIds);
    }, 1500);
    return () => clearTimeout(t);
  }, [user, token, favoriteIds, favoritesLoading, isOffline]);

  useEffect(() => {
    if (!user || !token || historyLoading || isOffline) return;
    const t = setTimeout(() => {
      pushWatch(user.id, token, history);
    }, 1500);
    return () => clearTimeout(t);
  }, [user, token, history, historyLoading, isOffline]);

  // Animation fluide de transition entre les onglets
  const tabFadeAnim = useRef(new Animated.Value(1)).current;
  const tabTranslateY = useRef(new Animated.Value(0)).current;

  // Tab change handler avec transition douce (Fade + Micro-Slide)
  const handleTabChange = (tab: TabType | 'search') => {
    try {
      Haptics.selectionAsync().catch(() => {});
    } catch (_) {}
    const newTab = tab === 'search' ? 'catalog' : tab;
    if (newTab === activeTab) return;

    tabFadeAnim.setValue(0.2);
    tabTranslateY.setValue(6);
    setActiveTab(newTab);

    Animated.parallel([
      Animated.timing(tabFadeAnim, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }),
      Animated.spring(tabTranslateY, {
        toValue: 0,
        friction: 8,
        tension: 80,
        useNativeDriver: true,
      }),
    ]).start();
  };

  // Launch video player for a MediaItem
  const handlePlayMedia = async (item: MediaItem, episode?: Episode) => {
    const request = ++playRequestRef.current;
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } catch (_) {}

    if (!episode && item.type === 'series') {
      const episodes = getEpisodes(item);
      const latest = Object.values(history).filter(p => p.mediaId.startsWith(`${item.id}_ep_`))
        .sort((a, b) => b.lastWatched - a.lastWatched)[0];
      episode = episodes.find(ep => `${item.id}_ep_${ep.id}` === latest?.mediaId) ?? episodes[0];
    }
    const progressKey = episode ? `${item.id}_ep_${episode.id}` : item.id;
    const progress = getProgress(progressKey);
    const initialTime = progress && !progress.completed ? progress.currentTime : 0;
    // Version hors-ligne prioritaire si téléchargée.
    const localUri = getLocalUri(item.id, episode?.id);
    if (!localUri && isOffline) {
      Alert.alert(
        'Hors-ligne',
        'Ce contenu n\u2019est pas téléchargé. Reconnectez-vous pour le lire en streaming, ou téléchargez-le pour le regarder hors-ligne.'
      );
      return;
    }
    const playableUrl = localUri ?? (await resolvePlayableStreamUrl(episode ? episode.streamUrl : item.streamUrl));
    if (request !== playRequestRef.current) return;
    const dlRec = localUri ? getRecord(item.id, episode?.id) : null;

    setActiveStream({
      streamUrl: playableUrl,
      title: item.title,
      subtitle: episode ? (episode.duration ? `${episode.title} (${episode.duration})` : episode.title) : undefined,
      initialTime,
      isLive: item.type === 'live',
      isLocalFile: !!localUri,
      mediaId: progressKey,
      expectedDuration: dlRec?.duration,
    });
  };

  // Launch video player from a finished offline download.
  const handlePlayDownload = (rec: DownloadRecord) => {
    if (!rec.localUri || rec.status !== 'done') return;
    if (!verifyLocal(rec.key)) {
      Alert.alert(
        'Téléchargement incomplet',
        'Les fichiers hors-ligne sont endommagés ou manquants. Relancez le téléchargement en WiFi.'
      );
      return;
    }
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } catch (_) {}
    playRequestRef.current++;
    const progressKey = rec.episodeId ? `${rec.mediaId}_ep_${rec.episodeId}` : rec.mediaId;
    const progress = getProgress(progressKey);
    setActiveStream({
      streamUrl: toServeUrl(rec.localUri),
      title: rec.title,
      subtitle: rec.subtitle ?? undefined,
      initialTime: progress && !progress.completed ? progress.currentTime : 0,
      isLive: false,
      isLocalFile: true,
      mediaId: progressKey,
      expectedDuration: rec.duration,
    });
  };

  // Dock flottant type îlot centré au-dessus de la zone safe-area
  const dockBottomOffset = (insets.bottom > 0 ? insets.bottom : (Platform.OS === 'ios' ? 20 : 12)) + 4;

  return (
    <View style={styles.rootContainer}>
      <StatusBar
        barStyle="light-content"
        backgroundColor={THEME.colors.background}
        hidden={activeStream !== null}
      />

      {/* 1. Moteur Vidéo HLS Plein Écran Custom */}
      {activeStream && (
        <View style={styles.playerFullscreenWrapper}>
          <VideoPlayerView
            key={activeStream.mediaId ?? activeStream.streamUrl}
            streamUrl={activeStream.streamUrl}
            title={activeStream.title}
            subtitle={activeStream.subtitle}
            initialTime={activeStream.initialTime}
            isLive={activeStream.isLive}
            isLocalFile={activeStream.isLocalFile}
            expectedDuration={activeStream.expectedDuration}
            onClose={() => { playRequestRef.current++; setActiveStream(null); }}
            onProgressUpdate={(curr, dur) => {
              if (activeStream.mediaId) {
                updateProgress(activeStream.mediaId, curr, dur);
              }
            }}
          />
        </View>
      )}

      {/* 2. Fiche détails */}
      {detailItem && !activeStream && (
        <View style={styles.detailFullscreenWrapper}>
          <DetailView
            item={detailItem}
            isFavorite={isFavorite(detailItem.id)}
            onClose={() => setDetailItem(null)}
            onPlay={handlePlayMedia}
            onToggleFavorite={toggleFavorite}
          />
        </View>
      )}

      {/* 3. Contenu Principal — page hors-ligne exclusive si pas de connexion */}
      {!activeStream && !detailItem && isOffline && (
        <View style={styles.safeArea}>
          <View style={styles.mainContent}>
            <OfflineView onPlayDownload={handlePlayDownload} />
          </View>
        </View>
      )}
      {!activeStream && !detailItem && !isOffline && (
        <View style={styles.safeArea}>
          <View style={styles.mainContent}>
            {/* Conteneur animé pour les changements d'onglets */}
            <Animated.View
              style={[
                styles.tabContentContainer,
                { opacity: tabFadeAnim, transform: [{ translateY: tabTranslateY }] },
              ]}
            >
              {/* Onglet 1: Accueil */}
              {activeTab === 'home' && (
                <HomeView
                  catalog={catalog}
                  history={continueWatchingItems.map(c => ({
                    item: c.media,
                    position: c.progress.currentTime,
                  }))}
                  onSelectItem={setDetailItem}
                  onOpenVoiceSearch={() => handleTabChange('catalog')}
                  accountName={user?.name}
                />
              )}

              {/* Onglet 2: Catalogue & Recherche */}
              {activeTab === 'catalog' && (
                <SearchView
                  onSelectItem={setDetailItem}
                  onPlayItem={handlePlayMedia}
                />
              )}

              {/* Onglet 3 : bibliothèque locale, connexion facultative. */}
              {activeTab === 'profile' && (
                <ProfileScreen
                  favoriteItems={favoriteItems}
                  continueWatchingItems={continueWatchingItems}
                  onSelectItem={setDetailItem}
                  onPlayItem={handlePlayMedia}
                  onPlayDownload={handlePlayDownload}
                  isGuest={!user}
                  accountName={user?.name}
                  accountEmail={user?.email}
                  onLogout={user ? logout : undefined}
                  onRemoveHistoryItem={clearItem}
                />
              )}
            </Animated.View>
          </View>

          {/* 4. Dock de Navigation Flottant — Îlot centré compact */}
          <View style={[styles.bottomNavDock, { bottom: dockBottomOffset }]}>
            {/* Accueil */}
            <NavDockItem
              isActive={activeTab === 'home'}
              onPress={() => handleTabChange('home')}
              iconActive="home"
              iconInactive="home-outline"
              iconSize={24}
            />

            {/* Catalogue */}
            <NavDockItem
              isActive={activeTab === 'catalog'}
              onPress={() => handleTabChange('catalog')}
              iconActive="grid"
              iconInactive="grid-outline"
              iconSize={23}
            />

            {/* Compte */}
            <NavDockItem
              isActive={activeTab === 'profile'}
              onPress={() => handleTabChange('profile')}
              iconActive="person"
              iconInactive="person-outline"
              iconSize={24}
            />
          </View>
        </View>
      )}
    </View>
  );
}

interface NavDockItemProps {
  isActive: boolean;
  onPress: () => void;
  iconActive: keyof typeof Ionicons.glyphMap;
  iconInactive: keyof typeof Ionicons.glyphMap;
  iconSize: number;
}

const NavDockItem: React.FC<NavDockItemProps> = ({
  isActive,
  onPress,
  iconActive,
  iconInactive,
  iconSize,
}) => {
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const dotScale = useRef(new Animated.Value(isActive ? 1 : 0)).current;

  useEffect(() => {
    if (isActive) {
      Animated.sequence([
        Animated.timing(scaleAnim, { toValue: 1.12, duration: 110, useNativeDriver: true }),
        Animated.spring(scaleAnim, { toValue: 1, friction: 5, tension: 80, useNativeDriver: true }),
      ]).start();

      Animated.spring(dotScale, { toValue: 1, friction: 6, tension: 90, useNativeDriver: true }).start();
    } else {
      Animated.timing(scaleAnim, { toValue: 1, duration: 90, useNativeDriver: true }).start();
      Animated.timing(dotScale, { toValue: 0, duration: 90, useNativeDriver: true }).start();
    }
  }, [isActive]);

  return (
    <TouchableOpacity
      style={styles.navDockItem}
      onPress={onPress}
      activeOpacity={0.8}
    >
      <View style={styles.navIconWrapper}>
        <Animated.View style={{ transform: [{ scale: scaleAnim }] }}>
          <Ionicons
            name={isActive ? iconActive : iconInactive}
            size={iconSize}
            color={isActive ? THEME.colors.navIconActive : THEME.colors.navIconInactive}
          />
        </Animated.View>
      </View>
      <Animated.View style={[styles.activeDot, { transform: [{ scale: dotScale }] }]} />
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  rootContainer: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  playerFullscreenWrapper: {
    ...StyleSheet.absoluteFill,
    zIndex: 99999,
    backgroundColor: '#000000',
  },
  detailFullscreenWrapper: {
    ...StyleSheet.absoluteFill,
    zIndex: 1000,
    backgroundColor: THEME.colors.background,
  },
  safeArea: {
    flex: 1,
    backgroundColor: THEME.colors.background,
    position: 'relative',
  },
  mainContent: {
    flex: 1,
  },
  tabContentContainer: {
    flex: 1,
  },
  bottomNavDock: {
    position: 'absolute',
    alignSelf: 'center',
    width: 300,
    height: 68,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: THEME.colors.overlay,
    borderRadius: THEME.radii.full,
    borderWidth: 1,
    borderColor: THEME.colors.borderSubtle,
    paddingHorizontal: 20,
    zIndex: 100,
    ...THEME.shadows.card,
  },
  navDockItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    backgroundColor: 'transparent',
  },
  navIconWrapper: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    position: 'relative',
  },
  activeDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: THEME.colors.activeDot,
    marginTop: 2,
  },
});
