import React from 'react';
import {
  StyleSheet,
  Text,
  View,
  Image,
  ScrollView,
  TouchableOpacity,
  Dimensions,
  Platform,
  StatusBar,
  Animated,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { MediaItem, Episode } from '../types/media';
import { getEpisodes } from '../data/episodes';
import { THEME } from '../constants/theme';
import { tmdb, tmdbImage } from '../api/tmdb';
import { AmbientGlow } from './common/AmbientGlow';
import { DownloadSheet } from './DownloadSheet';
import { useDownloads, DownloadRecord } from '../downloads/DownloadsContext';
import { OfflineQuality } from '../api/hlsOffline';

interface DetailViewProps {
  item: MediaItem;
  isFavorite: boolean;
  onClose: () => void;
  onPlay: (item: MediaItem, episode?: Episode) => void;
  onToggleFavorite: (id: string) => void;
}

const { width, height } = Dimensions.get('window');
// Hauteur arrondie au pixel entier : une hauteur fractionnaire crée
// une ligne d'antialiasing d'1px à la jonction du hero.
const HERO_HEIGHT = Math.round(height * 0.46);

export const DetailView: React.FC<DetailViewProps> = ({
  item,
  isFavorite,
  onClose,
  onPlay,
  onToggleFavorite,
}) => {
  const entranceFade = React.useRef(new Animated.Value(0)).current;
  const entranceSlide = React.useRef(new Animated.Value(25)).current;
  const playPulse = React.useRef(new Animated.Value(1)).current;
  const playBtnPressScale = React.useRef(new Animated.Value(1)).current;

  // Scroll pilotant la dissolution du hero (parallax + fondu).
  const scrollY = React.useRef(new Animated.Value(0)).current;
  const heroOpacity = React.useMemo(
    () =>
      scrollY.interpolate({
        inputRange: [0, HERO_HEIGHT * 0.7],
        outputRange: [1, 0],
        extrapolate: 'clamp',
      }),
    [scrollY]
  );
  const heroTranslate = React.useMemo(
    () =>
      scrollY.interpolate({
        inputRange: [0, HERO_HEIGHT],
        outputRange: [0, HERO_HEIGHT * 0.35],
        extrapolate: 'clamp',
      }),
    [scrollY]
  );

  React.useEffect(() => {
    // 1. Animation d'entrée fluide de la modale
    Animated.parallel([
      Animated.timing(entranceFade, {
        toValue: 1,
        duration: 250,
        useNativeDriver: true,
      }),
      Animated.spring(entranceSlide, {
        toValue: 0,
        friction: 8,
        tension: 65,
        useNativeDriver: true,
      }),
    ]).start();

    // 2. Respiration lumineuse du bouton Play rouge
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(playPulse, {
          toValue: 1.06,
          duration: 1200,
          useNativeDriver: true,
        }),
        Animated.timing(playPulse, {
          toValue: 1,
          duration: 1200,
          useNativeDriver: true,
        }),
      ])
    );
    pulseLoop.start();

    return () => pulseLoop.stop();
  }, []);

  // Animation de fermeture fluide (Exit transition)
  const handleClose = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } catch (_) {}

    Animated.parallel([
      Animated.timing(entranceFade, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }),
      Animated.timing(entranceSlide, {
        toValue: 35,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start(() => {
      onClose();
    });
  };

  const handleToggleFav = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } catch (_) {}
    onToggleFavorite(item.id);
  };

  const handlePlayMain = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } catch (_) {}
    // MainApp chooses the latest watched episode; explicit episode buttons still override it.
    onPlay(item);
  };

  const handlePlayEpisode = (ep: Episode) => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } catch (_) {}
    onPlay(item, ep);
  };

  // ── Téléchargement hors-ligne ─────────────────────────────────────────────
  const { downloads: _dlTick, getRecord, startDownload, pauseDownload, resumeDownload } = useDownloads();
  type DlTarget = { kind: 'film' } | { kind: 'episode'; ep: Episode } | { kind: 'season' };
  const [dlTarget, setDlTarget] = React.useState<DlTarget | null>(null);
  // undefined = sheet fermé, null = film, Episode = épisode ciblé.
  const isLive = item.type === 'live';

  const openDlSheet = (ep: Episode | null) => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } catch (_) {}
    setDlTarget(ep ? { kind: 'episode', ep } : { kind: 'film' });
  };

  const handleDlPick = async (quality: OfflineQuality) => {
    const target = dlTarget;
    setDlTarget(null);
    if (!target) return;
    try {
      if (target.kind === 'film') {
        await startDownload(item, null, quality);
      } else if (target.kind === 'episode') {
        await startDownload(item, target.ep, quality);
      } else {
        // Saison : file tous les épisodes non terminés avec la même qualité.
        for (const ep of seasonEpisodes) {
          const r = getRecord(item.id, ep.id);
          if (r && (r.status === 'done' || r.status === 'queued' || r.status === 'downloading')) continue;
          try {
            await startDownload(item, ep, quality);
          } catch (_) {}
        }
      }
    } catch (e) {
      console.warn('Download start failed:', e);
    }
  };

  const handleDlPress = (rec: DownloadRecord | undefined, ep: Episode | null) => {
    if (!rec || rec.status === 'error') {
      if (rec?.status === 'error') resumeDownload(rec.key);
      else openDlSheet(ep);
      return;
    }
    if (rec.status === 'downloading' || rec.status === 'queued') pauseDownload(rec.key);
    else if (rec.status === 'paused') resumeDownload(rec.key);
    // done : rien (la lecture utilise déjà la version locale).
  };

  const allEpisodes = React.useMemo(() => getEpisodes(item), [item]);

  // Saisons disponibles + sélection (défaut : 1re saison, sans effet de reset : dérivé).
  const seasons = React.useMemo(
    () => Array.from(new Set(allEpisodes.map(ep => ep.season))).sort((a, b) => a - b),
    [allEpisodes]
  );
  const [selectedSeason, setSelectedSeason] = React.useState<number | null>(null);
  const activeSeason =
    selectedSeason != null && seasons.includes(selectedSeason)
      ? selectedSeason
      : seasons[0];
  const seasonEpisodes = React.useMemo(
    () => allEpisodes.filter(ep => ep.season === activeSeason),
    [allEpisodes, activeSeason]
  );

  const handleSeasonPress = (s: number) => {
    if (s === activeSeason) return;
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } catch (_) {}
    setSelectedSeason(s);
  };

  // Stills d'épisodes récupérés via TMDB quand il est configuré.
  const [stills, setStills] = React.useState<Record<string, string>>({});
  const [epTitles, setEpTitles] = React.useState<Record<string, string>>({});

  // Reset à chaque fiche.
  React.useEffect(() => {
    setStills({});
    setEpTitles({});
  }, [item?.id]);

  // Stills de la saison affichée uniquement (fusionnés au cache) : plus de
  // plafond global qui affame les saisons suivantes, une requête par saison.
  React.useEffect(() => {
    if (!item || seasonEpisodes.length === 0) return;
    let alive = true;
    (async () => {
      try {
        const search = await tmdb.searchSeries(item.title);
        const match = search.results?.[0];
        if (!alive || !match) return;
        const season = await tmdb.seriesSeason(match.id, activeSeason);
        const byNumber = new Map(season.episodes.map(ep => [ep.episode_number, ep]));
        const entries = seasonEpisodes.map(ep => {
          const det = byNumber.get(ep.episodeNumber);
          return det ? { id: ep.id, still: tmdbImage(det.still_path, 'w500'),
            title: det.name?.trim() || null } : null;
        });
        if (!alive) return;
        const mapStills: Record<string, string> = {};
        const mapTitles: Record<string, string> = {};
        for (const e of entries) {
          if (!e) continue;
          if (e.still) mapStills[e.id] = e.still;
          if (e.title) mapTitles[e.id] = e.title;
        }
        setStills(prev => ({ ...prev, ...mapStills }));
        setEpTitles(prev => ({ ...prev, ...mapTitles }));
      } catch (e) {
        console.warn('Episode stills failed, fallback local:', e);
      }
    })();
    return () => {
      alive = false;
    };
  }, [item, seasonEpisodes, activeSeason]);

  // Nombre d'étoiles dorées selon le score du catalogue.
  const starCount = React.useMemo(() => {
    const score = item.matchScore || 80;
    if (score >= 90) return 5;
    if (score >= 75) return 4;
    if (score >= 60) return 3;
    return 3;
  }, [item.matchScore]);

  // Format des métadonnées : "2021 | Action, Crime | Épisodes - 8"
  const metaString = React.useMemo(() => {
    const year = item.year || 2021;
    const genres = item.genres && item.genres.length > 0 ? item.genres.slice(0, 3).join(', ') : 'Action, Drame';
    const epCount = allEpisodes.length > 0 ? `Episode - ${allEpisodes.length}` : (item.duration || 'Film');
    return `${year}  |  ${genres}  |  ${epCount}`;
  }, [item, allEpisodes]);

  const displayTitle = item.title;

  const getEpisodeImage = (ep: Episode, _idx: number) => {
    if (stills[ep.id]) return { uri: stills[ep.id] };
    return { uri: ep.thumbnailUrl || item.backdropUrl || item.posterUrl };
  };

  return (
    <Animated.View style={[styles.container, { opacity: entranceFade, transform: [{ translateY: entranceSlide }] }]}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <AmbientGlow />

      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        bounces={false}
        scrollEventThrottle={16}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true }
        )}
      >
        {/* Grande Affiche Hero (Haut 46% de l'écran) : se dissout au scroll */}
        <Animated.View
          style={[
            styles.heroContainer,
            { opacity: heroOpacity, transform: [{ translateY: heroTranslate }] },
          ]}
        >
          <Image
            source={{ uri: item.backdropUrl || item.posterUrl }}
            style={styles.heroImage}
            resizeMode="cover"
          />

          <LinearGradient
            colors={['rgba(4,6,12,0.92)', 'transparent', 'rgba(4,6,12,1)']}
            locations={[0, 0.32, 0.78]}
            style={styles.heroGradient}
          />

          {/* Barre d'action supérieure (Back & Favorite) */}
          <View style={styles.topActionsRow}>
            <TouchableOpacity
              style={styles.iconCircleBtn}
              onPress={handleClose}
              activeOpacity={0.8}
            >
              <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.iconCircleBtn}
              onPress={handleToggleFav}
              activeOpacity={0.8}
            >
              <Ionicons
                name={isFavorite ? "heart" : "heart-outline"}
                size={22}
                color={isFavorite ? "#FFFFFF" : "rgba(255, 255, 255, 0.7)"}
              />
            </TouchableOpacity>
          </View>

          {/* Grand bouton lecture central avec pulsation et feedback tactile */}
          <View style={styles.playButtonWrapper}>
            {allEpisodes.length === 0 && !isLive && (
              <DlCircleButton
                rec={getRecord(item.id)}
                onPress={() => handleDlPress(getRecord(item.id), null)}
              />
            )}
            <Animated.View style={{ transform: [{ scale: Animated.multiply(playPulse, playBtnPressScale) }] }}>
              <TouchableOpacity
                style={styles.playButtonRed}
                onPressIn={() => {
                  Animated.spring(playBtnPressScale, { toValue: 0.90, useNativeDriver: true, speed: 40, bounciness: 0 }).start();
                }}
                onPressOut={() => {
                  Animated.spring(playBtnPressScale, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 6 }).start();
                }}
                onPress={handlePlayMain}
                activeOpacity={0.9}
              >
                <Ionicons name="play" size={28} color="#09090F" style={{ marginLeft: 3 }} />
              </TouchableOpacity>
            </Animated.View>
          </View>
        </Animated.View>

        {/* Titre et Détails Centrés */}
        <View style={styles.titleSection}>
          <Text style={styles.titleText}>{displayTitle}</Text>
          <Text style={styles.metaText}>{metaString}</Text>

          {/* Étoiles dorées de notation */}
          <View style={styles.ratingRow}>
            {[1, 2, 3, 4, 5].map(index => (
              <Ionicons
                key={index}
                name="star"
                size={18}
                color={index <= starCount ? THEME.colors.goldStar : THEME.colors.navIconInactive}
                style={styles.starIcon}
              />
            ))}
          </View>
        </View>

        {/* Section Episodes (si série) */}
        {allEpisodes.length > 0 && (
          <View style={styles.episodesSection}>
            <View style={styles.episodesHeaderRow}>
              <Text style={styles.sectionHeaderTitle}>Episodes</Text>
              {!isLive && seasonEpisodes.length > 0 && (
                <SeasonDlButton
                  done={seasonEpisodes.filter(ep => getRecord(item.id, ep.id)?.status === 'done').length}
                  total={seasonEpisodes.length}
                  onPress={() => {
                    try {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    } catch (_) {}
                    setDlTarget({ kind: 'season' });
                  }}
                />
              )}
            </View>

            {seasons.length > 1 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.seasonRow}
              >
                {seasons.map(s => {
                  const isActive = s === activeSeason;
                  return (
                    <TouchableOpacity
                      key={s}
                      style={[styles.seasonBtn, isActive && styles.seasonBtnActive]}
                      onPress={() => handleSeasonPress(s)}
                      activeOpacity={0.85}
                    >
                      <Text style={[styles.seasonText, isActive && styles.seasonTextActive]}>
                        Saison {s}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.episodesScroll}
            >
              {seasonEpisodes.map((ep, idx) => {
                const displayTitle = epTitles[ep.id];
                const fullEp = displayTitle ? { ...ep, title: displayTitle } : ep;
                const rec = getRecord(item.id, ep.id);
                return (
                  <AnimatedEpisodeCard
                    key={ep.id || idx}
                    ep={fullEp}
                    imageSource={getEpisodeImage(ep, idx)}
                    onPress={() => handlePlayEpisode(ep)}
                    dlRec={rec}
                    onDlPress={isLive ? undefined : () => handleDlPress(rec, ep)}
                  />
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* Section Plot (Synopsis) */}
        <View style={styles.plotSection}>
          <Text style={styles.sectionHeaderTitle}>Plot</Text>
          <Text style={styles.plotText}>
            {item.synopsis || "Huit voleurs font une prise d'otages dans la Maison royale de la Monnaie d'Espagne, tandis qu'un génie du crime manipule la police pour mettre son plan à exécution."}
          </Text>
        </View>

        <View style={{ height: THEME.spacing.bottomNavPadding }} />
      </Animated.ScrollView>

      <DownloadSheet
        visible={dlTarget !== null}
        title={item.title}
        subtitle={
          dlTarget?.kind === 'episode'
            ? `S${dlTarget.ep.season} E${dlTarget.ep.episodeNumber} · ${dlTarget.ep.title}`
            : dlTarget?.kind === 'season'
              ? `Saison ${activeSeason} · ${seasonEpisodes.length} épisodes`
              : null
        }
        onPick={handleDlPick}
        onClose={() => setDlTarget(null)}
      />
    </Animated.View>
  );
};

const AnimatedEpisodeCard: React.FC<{
  ep: Episode;
  imageSource: any;
  onPress: () => void;
  dlRec?: DownloadRecord;
  onDlPress?: () => void;
}> = ({ ep, imageSource, onPress, dlRec, onDlPress }) => {
  const scaleAnim = React.useRef(new Animated.Value(1)).current;

  const handlePressIn = () => {
    Animated.spring(scaleAnim, {
      toValue: 0.94,
      useNativeDriver: true,
      speed: 40,
      bounciness: 0,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scaleAnim, {
      toValue: 1,
      useNativeDriver: true,
      speed: 20,
      bounciness: 5,
    }).start();
  };

  return (
    <Animated.View style={{ transform: [{ scale: scaleAnim }] }}>
      <TouchableOpacity
        style={styles.episodeCard}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onPress={onPress}
        activeOpacity={0.9}
      >
        <Image
          source={imageSource}
          style={styles.episodeImage}
          resizeMode="cover"
        />
        <LinearGradient
          colors={['transparent', THEME.colors.overlay]}
          style={styles.episodeGradient}
        />
        <View style={styles.episodeCardInfo}>
          <Text style={styles.episodeNumberText}>Episode – {ep.episodeNumber}</Text>
          <Text style={styles.episodeTitleText} numberOfLines={2}>
            {ep.title}
          </Text>
        </View>
        {onDlPress && (
          <TouchableOpacity
            style={styles.epDlBadge}
            onPress={onDlPress}
            activeOpacity={0.8}
          >
            <Ionicons
              name={dlIconFor(dlRec)}
              size={15}
              color="#FFFFFF"
            />
            {(dlRec?.status === 'downloading' || dlRec?.status === 'queued' || dlRec?.status === 'paused') && (
              <Text style={styles.epDlPct}>{Math.round((dlRec.progress || 0) * 100)}%</Text>
            )}
          </TouchableOpacity>
        )}
      </TouchableOpacity>
    </Animated.View>
  );
};

/** Icône selon l'état du téléchargement. */
function dlIconFor(rec: DownloadRecord | undefined): keyof typeof Ionicons.glyphMap {
  if (!rec) return 'arrow-down';
  switch (rec.status) {
    case 'downloading':
    case 'queued':
      return 'pause';
    case 'paused':
      return 'play';
    case 'done':
      return 'checkmark-circle';
    case 'error':
      return 'alert-circle-outline';
  }
}

/** Bouton rond de téléchargement (films) : état + progression. */
const DlCircleButton: React.FC<{
  rec: DownloadRecord | undefined;
  onPress: () => void;
}> = ({ rec, onPress }) => (
  <TouchableOpacity style={styles.dlCircleBtn} onPress={onPress} activeOpacity={0.8}>
    <Ionicons
      name={dlIconFor(rec)}
      size={22}
      color="#FFFFFF"
    />
    {(rec?.status === 'downloading' || rec?.status === 'queued' || rec?.status === 'paused') && (
      <Text style={styles.dlPct}>{Math.round((rec.progress || 0) * 100)}%</Text>
    )}
  </TouchableOpacity>
);

/** Bouton "toute la saison" : volontairement discret (icône + compteur). */
const SeasonDlButton: React.FC<{
  done: number;
  total: number;
  onPress: () => void;
}> = ({ done, total, onPress }) => {
  const allDone = total > 0 && done >= total;
  return (
    <TouchableOpacity
      style={styles.seasonDlBtn}
      onPress={onPress}
      activeOpacity={0.7}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
    >
      <Ionicons
        name={allDone ? 'checkmark' : 'arrow-down'}
        size={15}
        color={THEME.colors.textMuted}
      />
      <Text style={styles.seasonDlText}>
        {allDone ? 'Prête' : `${done}/${total}`}
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.backgroundBlue,
  },
  scrollContent: {
    paddingBottom: 40,
  },
  heroContainer: {
    width: width,
    height: HERO_HEIGHT,
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  heroImage: {
    width: '100%',
    height: '100%',
  },
  heroGradient: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  topActionsRow: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 52 : 36,
    left: THEME.spacing.screen,
    right: THEME.spacing.screen,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 10,
  },
  iconCircleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: THEME.colors.surfaceGlass,
    borderWidth: 1,
    borderColor: THEME.colors.borderMedium,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playButtonWrapper: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 24,
    zIndex: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  playButtonRed: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
  },
  dlCircleBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dlPct: {
    marginTop: 1,
    fontSize: 9,
    fontFamily: THEME.fonts.extrabold,
    color: '#FFFFFF',
  },
  epDlBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    minWidth: 34,
    height: 34,
    paddingHorizontal: 6,
    borderRadius: 17,
    backgroundColor: 'rgba(9,9,15,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  epDlPct: {
    fontSize: 9,
    fontFamily: THEME.fonts.extrabold,
    color: '#FFFFFF',
  },
  episodesHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: THEME.spacing.screen,
    marginBottom: THEME.spacing.sm,
  },
  seasonDlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  seasonDlText: {
    fontSize: THEME.typography.sizes.small,
    fontFamily: THEME.fonts.semibold,
    color: THEME.colors.textMuted,
  },
  titleSection: {
    alignItems: 'center',
    paddingHorizontal: THEME.spacing.screen,
    // Remonte sur la fin du voile pour absorber la micro-ligne de jonction
    marginTop: -4,
  },
  titleText: {
    fontSize: THEME.typography.sizes.h1,
    fontFamily: THEME.fonts.extrabold,
    color: THEME.colors.textPrimary,
    textAlign: 'center',
    letterSpacing: THEME.typography.letterSpacing.tight,
  },
  metaText: {
    fontSize: THEME.typography.sizes.caption,
    color: THEME.colors.textMuted,
    marginTop: THEME.spacing.sm,
    fontFamily: THEME.fonts.medium,
    textAlign: 'center',
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    gap: 4,
  },
  starIcon: {
    marginHorizontal: 1,
  },
  episodesSection: {
    marginTop: 26,
  },
  sectionHeaderTitle: {
    fontSize: THEME.typography.sizes.h3,
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.textPrimary,
    paddingHorizontal: THEME.spacing.screen,
    marginBottom: THEME.spacing.md,
    letterSpacing: THEME.typography.letterSpacing.subtle,
  },
  episodesScroll: {
    paddingLeft: THEME.spacing.screen,
    paddingRight: 16,
    gap: THEME.spacing.md,
  },
  seasonRow: {
    paddingLeft: THEME.spacing.screen,
    paddingRight: THEME.spacing.screen,
    gap: THEME.spacing.sm,
    marginBottom: THEME.spacing.md,
  },
  seasonBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: THEME.radii.full,
    backgroundColor: THEME.colors.filterCard,
    borderWidth: 1,
    borderColor: THEME.colors.borderSubtle,
  },
  seasonBtnActive: {
    backgroundColor: THEME.colors.filterCardActive,
    borderColor: THEME.colors.borderActive,
  },
  seasonText: {
    fontSize: THEME.typography.sizes.label,
    fontFamily: THEME.fonts.semibold,
    color: THEME.colors.textSecondary,
  },
  seasonTextActive: {
    color: THEME.colors.textPrimary,
    fontFamily: THEME.fonts.bold,
  },
  episodeCard: {
    width: 140,
    height: 180,
    borderRadius: THEME.radii.squircle,
    overflow: 'hidden',
    backgroundColor: THEME.colors.card,
    position: 'relative',
    borderWidth: 1,
    borderColor: THEME.colors.borderSubtle,
    ...THEME.shadows.card,
  },
  episodeImage: {
    width: '100%',
    height: '100%',
  },
  episodeGradient: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '65%',
  },
  episodeCardInfo: {
    position: 'absolute',
    bottom: 12,
    left: 10,
    right: 10,
  },
  episodeNumberText: {
    fontSize: THEME.typography.sizes.railTitle,
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.textPrimary,
  },
  episodeTitleText: {
    fontSize: THEME.typography.sizes.badge,
    color: THEME.colors.textMuted,
    marginTop: 2,
    lineHeight: 14,
  },
  plotSection: {
    marginTop: 24,
    paddingHorizontal: THEME.spacing.screen,
  },
  plotText: {
    fontSize: 13.5,
    color: THEME.colors.textSecondary,
    lineHeight: 22,
    letterSpacing: 0.1,
  },
});
