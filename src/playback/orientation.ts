import * as ScreenOrientation from 'expo-screen-orientation';

// Les commandes de l'app et du lecteur doivent finir dans l'ordre demandé.
// Un ancien verrou portrait/default ne doit pas terminer après le verrou paysage.
let pending: Promise<void> = Promise.resolve();

export function lockScreenOrientation(lock: ScreenOrientation.OrientationLock): Promise<void> {
  const run = pending.then(() => ScreenOrientation.lockAsync(lock));
  pending = run.catch(() => {});
  return run;
}
