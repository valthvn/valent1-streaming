import type { AudioTrack, SubtitleTrack } from 'expo-video';

type Track = AudioTrack | SubtitleTrack;

/** Android exposes IDs; iOS selects tracks using their label and locale. */
export function sameTrack(a: Track | null, b: Track | null): boolean {
  if (!a || !b) return a === b;
  if (a.id != null || b.id != null) return a.id != null && a.id === b.id;
  return a.label === b.label && a.language === b.language && a.name === b.name;
}

export function uniqueTracks<T extends Track>(tracks: T[]): T[] {
  return tracks.filter((track, index) => !tracks.slice(0, index).some(other => sameTrack(track, other)));
}

export function trackLanguage(track: Track): string {
  const language = (track.language || '').toLowerCase().split(/[-_]/)[0];
  if (['fr', 'fre', 'fra'].includes(language)) return 'fr';
  if (['en', 'eng'].includes(language)) return 'en';
  return language;
}
