import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { Accelerometer } from 'expo-sensors';
import { ShakeDetector, ShakeOptions } from './shake';

/**
 * Listens to the accelerometer while `enabled` and the app is in the foreground (Expo cannot read sensors in the
 * background without a custom native service). Calls `onShake` once per burst of 3 firm shakes; `onPeak` per shake.
 */
export function useShake(enabled: boolean, onShake: () => void, opts: ShakeOptions = {}, onPeak?: (peaks: number) => void) {
  const cb = useRef({ onShake, onPeak }); cb.current = { onShake, onPeak };
  const key = JSON.stringify(opts);
  useEffect(() => {
    if (!enabled) return;
    const det = new ShakeDetector(JSON.parse(key));
    let sub: { remove(): void } | null = null;
    let last = 0;
    const start = () => {
      if (sub) return;
      Accelerometer.setUpdateInterval(40);
      sub = Accelerometer.addListener(({ x, y, z }) => {
        const r = det.sample(x, y, z, Date.now());
        if (r.peaks !== last) { last = r.peaks; if (r.peaks > 0) cb.current.onPeak?.(r.peaks); }
        if (r.fired) { last = 0; cb.current.onShake(); }
      });
    };
    const stop = () => { sub?.remove(); sub = null; det.reset(); };
    Accelerometer.isAvailableAsync().then((ok) => { if (ok && AppState.currentState === 'active') start(); }).catch(() => undefined);
    const as = AppState.addEventListener('change', (s) => (s === 'active' ? start() : stop()));
    return () => { as.remove(); stop(); };
  }, [enabled, key]);
}
