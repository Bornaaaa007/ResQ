/**
 * Public configuration, inlined by Expo at build time (EXPO_PUBLIC_*).
 * Only PUBLIC values belong here. Never put Firebase Admin credentials or Supabase keys in the app.
 */
import Constants from 'expo-constants';

const configuredApiUrl = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, '');

// In development the phone loads the app from Metro on this computer, so the backend on the same computer
// is reachable at Metro's address. If EXPO_PUBLIC_API_URL points at a LAN/localhost address, swap in Metro's
// current host so the app keeps working when the computer's IP changes. Deployed (https/public) URLs are left alone.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

function resolveApiUrl(url: string): string {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return url;
  const metroHost = (Constants.expoConfig?.hostUri ?? '').split(':')[0];
  if (!metroHost) return url;
  if (!url) return `http://${metroHost}:3000`;
  const m = url.match(/^(https?:\/\/)([^/:]+)(:\d+)?(.*)$/);
  if (!m || !LOCAL_HOST.test(m[2])) return url;
  return `${m[1]}${metroHost}${m[3] ?? ':3000'}${m[4]}`;
}

export const env = {
  apiUrl: resolveApiUrl(configuredApiUrl),
  googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '',
  /** Map tiles. Default: OpenStreetMap (free, fair use). For heavy use set a free-tier provider URL with its key here. */
  mapTileUrl: process.env.EXPO_PUBLIC_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  mapAttribution: process.env.EXPO_PUBLIC_MAP_ATTRIBUTION || '&copy; OpenStreetMap contributors',
  /** EAS project id for Expo push tokens (eas.json / app config extra.eas.projectId also work). */
  easProjectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID ?? '',
};

export const apiConfigured = () => /^https?:\/\//.test(env.apiUrl);
export const googleConfigured = () => env.googleWebClientId.length > 10;
