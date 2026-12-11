import { IconName } from '../components/Icon';

/**
 * Incident categories come from the server (GET /reports/categories). This file only adds an icon and a one-line hint
 * per code for the picker, and keeps the last list the server sent so labels work everywhere (history, review, profile).
 */
export type Category = { code: string; title: string; text: string; icon: IconName; defaultSeverity: number; locationRequired: boolean };

const HINTS: Record<string, { text: string; icon: IconName }> = {
  HARASSMENT: { text: 'Verbal harassment, groping, intimidation', icon: 'shield' },
  THREAT: { text: 'Someone threatened you or others', icon: 'alert-octagon' },
  STALKING: { text: 'Being followed or watched repeatedly', icon: 'eye' },
  SUSPICIOUS_ACTIVITY: { text: 'Unusual loitering, scouting, suspicious vehicles', icon: 'eye' },
  POOR_LIGHTING: { text: 'Broken or missing street lights', icon: 'moon' },
  ISOLATED_AREA: { text: 'Deserted stretch with no one around', icon: 'map' },
  UNSAFE_AREA: { text: 'A place that feels unsafe for another reason', icon: 'alert-triangle' },
  UNSAFE_ROAD: { text: 'Dangerous crossing, no footpath', icon: 'alert-triangle' },
  ACCIDENT: { text: 'Traffic collision, pedestrian incident', icon: 'alert-octagon' },
  THEFT: { text: 'Snatching, pickpocketing, mugging', icon: 'lock' },
  ROAD_HAZARD: { text: 'Open manhole, damaged road, reckless driving', icon: 'alert-triangle' },
  CYBER_HARASSMENT: { text: 'Online threats or abuse (not shown on the map)', icon: 'smartphone' },
  OTHER: { text: 'General community safety concern', icon: 'more-horizontal' },
};
const titleCase = (code: string) => code.toLowerCase().split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

let cache: Category[] = [];
export function setCategories(list: { code: string; nameEn: string; defaultSeverity: number; locationRequired: boolean }[]) {
  cache = list.map((c) => ({ code: c.code, title: c.nameEn, text: HINTS[c.code]?.text ?? '', icon: HINTS[c.code]?.icon ?? 'flag', defaultSeverity: c.defaultSeverity, locationRequired: c.locationRequired }));
  return cache;
}
export const categories = () => cache;
export const categoryOf = (code?: string): Category | undefined => (code ? cache.find((c) => c.code === code) : undefined);
export const incidentLabel = (code?: string) => categoryOf(code)?.title ?? (code ? titleCase(code) : 'Incident');
export const incidentIcon = (code?: string): IconName => categoryOf(code)?.icon ?? (code ? HINTS[code]?.icon : undefined) ?? 'flag';

export const timeOptions = ['Just now', 'Today, about 30 mins ago', 'Today, earlier', 'Yesterday'];
