import { useEffect, useState } from 'react';
import type { VideoPlayer } from 'expo-video';

function snapshot(player: VideoPlayer) {
  return {
    player,
    availableAudioTracks: player.availableAudioTracks,
    availableSubtitleTracks: player.availableSubtitleTracks,
    audioTrack: player.audioTrack,
    subtitleTrack: player.subtitleTrack,
  };
}

export function usePlayerTracks(player: VideoPlayer) {
  const [tracks, setTracks] = useState(() => snapshot(player));
  useEffect(() => {
    let active = true;
    const refresh = () => { if (active) setTracks(snapshot(player)); };
    const subscriptions = [
      player.addListener('availableAudioTracksChange', refresh),
      player.addListener('availableSubtitleTracksChange', refresh),
      player.addListener('audioTrackChange', refresh),
      player.addListener('subtitleTrackChange', refresh),
      player.addListener('sourceLoad', refresh),
      player.addListener('sourceChange', () => {
        if (active) setTracks({ player, availableAudioTracks: [], availableSubtitleTracks: [], audioTrack: null, subtitleTrack: null });
      }),
    ];
    refresh();
    return () => { active = false; subscriptions.forEach(subscription => subscription.remove()); };
  }, [player]);
  // useEvent retains its previous value when the native player changes.
  return tracks.player === player ? tracks : snapshot(player);
}
