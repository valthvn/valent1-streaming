import type { MediaItem } from '../types/media';

/**
 * Bundled demo catalogue.
 *
 * Every entry points to a public sample stream (Apple, Mux and
 * Unified Streaming Platform test/demo streams) so the app is fully
 * playable out of the box, with no backend and no account.
 * Replace this file with your own catalogue, or host a `catalog.json` +
 * `manifest.json` pair anywhere and set `EXPO_PUBLIC_CATALOG_URL`.
 */
const MUX_SAMPLE = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
const APPLE_BIPBOP =
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_16x9/bipbop_16x9_variant.m3u8';
const TEARS_OF_STEEL =
  'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8';

export const DEMO_CATALOG: MediaItem[] = [
  {
    id: 'demo-bipbop',
    title: 'Apple bipbop (test stream)',
    type: 'movie',
    streamUrl: APPLE_BIPBOP,
    backdropUrl: '',
    posterUrl: '',
    synopsis:
      'Apple’s public HLS test stream, with multiple audio tracks and subtitle renditions — handy to validate track selection in the player.',
    genres: ['Documentaire'],
    year: 2024,
    matchScore: 70,
    quality: '720p HD',
    duration: '—',
    ageRating: 'TP',
    isFeatured: true,
  },
  {
    id: 'demo-mux-sample',
    title: 'Mux sample stream',
    type: 'movie',
    streamUrl: MUX_SAMPLE,
    backdropUrl: '',
    posterUrl: '',
    synopsis:
      'Public adaptive-bitrate test stream served by Mux (240p to 1080p variants), useful to validate HLS variant switching.',
    genres: ['Animation'],
    year: 2024,
    matchScore: 84,
    quality: '1080p FHD',
    duration: '—',
    ageRating: 'TP',
    isTrending: true,
  },
  {
    id: 'demo-tears-of-steel',
    title: 'Tears of Steel',
    type: 'movie',
    streamUrl: TEARS_OF_STEEL,
    backdropUrl: '',
    posterUrl: '',
    synopsis:
      'Unified Streaming Platform demo rendition of the Blender Institute open movie “Tears of Steel” (CC-BY).',
    genres: ['Science-Fiction', 'Action'],
    year: 2012,
    matchScore: 79,
    quality: '720p HD',
    duration: '0h12',
    ageRating: '12+',
    isTrending: true,
  },
  {
    id: 'demo-sample-series',
    title: 'Sample Series',
    type: 'series',
    streamUrl: TEARS_OF_STEEL,
    backdropUrl: '',
    posterUrl: '',
    synopsis:
      'Demo series assembled from the public sample streams above, to exercise seasons/episodes, continue-watching and per-episode downloads.',
    genres: ['Science-Fiction'],
    year: 2024,
    matchScore: 81,
    quality: '720p HD',
    duration: '3 Ép.',
    ageRating: 'TP',
    isFeatured: true,
    episodeUrls: [
      { url: TEARS_OF_STEEL, name: 'Épisode 1' },
      { url: MUX_SAMPLE, name: 'Épisode 2' },
      { url: APPLE_BIPBOP, name: 'Épisode 3' },
    ],
  },
];
