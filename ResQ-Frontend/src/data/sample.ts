import { IncidentTypeId } from '../types';
import { IconName } from '../components/Icon';

export const incidentTypes: { id: IncidentTypeId; title: string; text: string; icon: IconName }[] = [
  { id: 'harassment', title: 'Harassment / Threat', text: 'Verbal harassment, stalking, intimidation', icon: 'shield' },
  { id: 'suspicious', title: 'Suspicious Activity', text: 'Unusual loitering, scouting, suspicious vehicles', icon: 'eye' },
  { id: 'unsafe', title: 'Unsafe Area', text: 'Poor lighting, broken street lights, isolated paths', icon: 'moon' },
  { id: 'accident', title: 'Accident', text: 'Traffic collision, pedestrian incident, trip hazard', icon: 'alert-octagon' },
  { id: 'theft', title: 'Theft', text: 'Pickpocketing, snatching, personal property loss', icon: 'lock' },
  { id: 'road', title: 'Road Safety Issue', text: 'Damaged road, open manhole, reckless driving', icon: 'alert-triangle' },
  { id: 'other', title: 'Other', text: 'General community safety concern', icon: 'more-horizontal' },
];

export const incidentLabel = (id?: IncidentTypeId) => incidentTypes.find((t) => t.id === id)?.title ?? 'Incident';

export const timeOptions = ['Just now', 'Today, about 30 mins ago', 'Today, earlier', 'Yesterday'];

/** UI previews of the two route styles. NOT live routing: real route scoring needs the road graph (see docs). */
export const journeyRoutes = [
  { id: 'lit' as const, title: 'Lit corridor', mins: 14, km: 1.2, text: 'Well-lit streets, 3 help points on the way', icon: 'sun' as IconName, tone: 'safe' as const,
    path: [{ x: 18, y: 70 }, { x: 30, y: 52 }, { x: 46, y: 46 }, { x: 62, y: 36 }, { x: 80, y: 24 }] },
  { id: 'fast' as const, title: 'Fastest route', mins: 9, km: 0.9, text: 'Shorter, two unlit stretches near the lake', icon: 'zap' as IconName, tone: 'warn' as const,
    path: [{ x: 18, y: 70 }, { x: 40, y: 64 }, { x: 58, y: 48 }, { x: 80, y: 24 }] },
];
