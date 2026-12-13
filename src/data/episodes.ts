import type { Episode, MediaItem } from '../types/media';

/** Le catalogue reste la source des URLs et des visuels d'épisodes. */
export function getEpisodes(item: MediaItem): Episode[] {
  const episodes = item.episodes?.length ? [...item.episodes] : (item.episodeUrls ?? []).map((ep, index) => {
    const match = ep.url.match(/S(\d+)\/E(\d+)/i);
    const season = match ? Number(match[1]) : 1;
    const episodeNumber = match ? Number(match[2]) : index + 1;
    const name = ep.name?.trim();
    return {
      id: `${item.id}-s${season}-e${episodeNumber}`, season, episodeNumber,
      title: name ? name : `Épisode ${episodeNumber}`,
      duration: '', synopsis: `Épisode ${episodeNumber} de la saison ${season}`,
      streamUrl: ep.url, thumbnailUrl: item.backdropUrl || item.posterUrl,
    };
  });
  return episodes.sort((a, b) => a.season - b.season || a.episodeNumber - b.episodeNumber);
}
