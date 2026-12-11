import * as Location from 'expo-location';
import * as Battery from 'expo-battery';

export type Fix = { lat: number; lng: number; accuracyM?: number };

export const locationPermission = async () => (await Location.getForegroundPermissionsAsync()).granted;
export async function requestLocationPermission(): Promise<boolean> {
  try { return (await Location.requestForegroundPermissionsAsync()).granted; } catch { return false; }
}

/** Best-effort fix. An emergency must never wait for GPS: callers pass a short timeout and accept null. */
export async function currentFix(timeoutMs = 4000): Promise<Fix | null> {
  try {
    if (!(await locationPermission())) return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 60_000 });
    const fresh = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((r) => setTimeout(() => r(null), timeoutMs)),
    ]);
    const p = fresh ?? last; if (!p) return null;
    return { lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy ?? undefined };
  } catch { return null; }
}
export async function batteryPct(): Promise<number | undefined> {
  try { const l = await Battery.getBatteryLevelAsync(); return l >= 0 ? Math.round(l * 100) : undefined; } catch { return undefined; }
}
