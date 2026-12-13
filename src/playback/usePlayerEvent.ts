import { useEffect, useState } from 'react';
import type { VideoPlayer, VideoPlayerEvents } from 'expo-video';

type StateEvent = 'statusChange' | 'playingChange' | 'videoTrackChange';

/** Event snapshots must belong to the current native player, including before effects run. */
export function usePlayerEvent<K extends StateEvent>(
  player: VideoPlayer,
  event: K,
  read: () => Parameters<VideoPlayerEvents[K]>[0],
): Parameters<VideoPlayerEvents[K]>[0] {
  const [state, setState] = useState(() => ({ player, value: read() }));
  useEffect(() => {
    let active = true;
    const subscription = player.addListener(event, (payload: Parameters<VideoPlayerEvents[K]>[0]) => {
      if (active) setState({ player, value: payload });
    });
    // Subscribe before rereading: native state may have changed since render.
    setState({ player, value: read() });
    return () => { active = false; subscription.remove(); };
  }, [player, event]);
  return state.player === player ? state.value : read();
}
