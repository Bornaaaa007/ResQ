import { HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';
import { DatabaseService } from '../database/database.service';
import { SAFETY_DISCLAIMER } from '../safety/safety.module';
import { Edge, NodePos, Path, WALK_MPS, buildAdjacency, haversineM, pathCoords, pathSafety, shortestPath } from './router';

export type RouteQuery = { fromLat: number; fromLng: number; toLat: number; toLng: number };
const levelOf = (avg: number | null, coverage: number) =>
  avg === null || coverage < 0.35 ? 'limited_data' : avg >= 70 ? 'higher_confidence' : avg >= 40 ? 'moderate' : 'lower_confidence';

@Injectable()
export class RoutesService {
  private readonly log = new Logger('Routes');
  private readonly geo: AppConfig['geocoder'];
  private cache = new Map<string, { at: number; v: unknown }>();
  private lastGeocode = 0;
  constructor(private readonly db: DatabaseService, config: ConfigService) { this.geo = config.getOrThrow<AppConfig>('app').geocoder; }

  /** Fastest (lambda 0) and safer (lambda 1) walking routes on the imported OpenStreetMap road graph. */
  async plan(uid: string, q: RouteQuery) {
    const straight = haversineM([q.fromLat, q.fromLng], [q.toLat, q.toLng]);
    if (straight > 25000) throw new HttpException({ code: 'ROUTE_TOO_LONG', message: 'Routes are planned for trips up to 25 km.' }, 422);
    const buffer = Math.max(800, Math.min(4000, straight * 0.35));
    return this.db.withUser(uid, async (c) => {
      const near = `SELECT node_id FROM road_nodes WHERE ST_DWithin(location, fn_make_point($1::float8,$2::float8), 600)
                    ORDER BY location <-> fn_make_point($1::float8,$2::float8) LIMIT 1`;
      const a = (await c.query(near, [q.fromLat, q.fromLng])).rows[0]?.node_id;
      const b = (await c.query(near, [q.toLat, q.toLng])).rows[0]?.node_id;
      if (!a || !b) throw new HttpException({ code: 'ROUTING_UNAVAILABLE', message: 'No road data near this place yet. The road map has not been imported for this area.' }, 404);

      const segs = (await c.query(
        `SELECT s.segment_id, s.start_node_id, s.end_node_id, s.length_m, s.is_one_way, s.has_street_lighting, s.name,
                ST_AsGeoJSON(s.geometry::geometry, 6)::json->'coordinates' AS coords, v.safety_score
           FROM road_segments s LEFT JOIN v_segment_current_score v ON v.segment_id = s.segment_id
          WHERE ST_DWithin(s.geometry, ST_MakeLine(fn_make_point($1::float8,$2::float8)::geometry, fn_make_point($3::float8,$4::float8)::geometry)::geography, $5::float8)
          LIMIT 200000`, [q.fromLat, q.fromLng, q.toLat, q.toLng, buffer])).rows;
      const edges: (Edge & { lit: boolean | null; name: string | null })[] = segs.map((r) => ({
        id: Number(r.segment_id), from: Number(r.start_node_id), to: Number(r.end_node_id), lengthM: Number(r.length_m), oneWay: false,  // pedestrians may walk both ways
        score: r.safety_score === null ? null : Number(r.safety_score), coords: (r.coords as [number, number][]).map(([lng, lat]) => [lat, lng] as [number, number]),
        lit: r.has_street_lighting, name: r.name }));
      const nodes: NodePos = new Map();
      for (const e of edges) { nodes.set(e.from, e.coords[0]); nodes.set(e.to, e.coords[e.coords.length - 1]); }
      const adj = buildAdjacency(edges);
      const fast = shortestPath(edges, nodes, Number(a), Number(b), 0, adj);
      const safe = shortestPath(edges, nodes, Number(a), Number(b), 1, adj);
      if (!fast || !safe) throw new HttpException({ code: 'NO_ROUTE', message: 'No connected walking route was found between these points.' }, 404);

      const band = (await c.query(`SELECT time_band_id, code FROM time_bands WHERE (now() AT TIME ZONE 'Asia/Dhaka')::time >= start_time AND (now() AT TIME ZONE 'Asia/Dhaka')::time < end_time LIMIT 1`)).rows[0];
      const cfg = (await c.query('SELECT config_id FROM safety_weight_configs WHERE is_active')).rows[0];
      const out = [];
      for (const [kind, p, lambda] of [['FASTEST', fast, 0], ['SAFER', safe, 1]] as [string, Path, number][]) {
        const s = pathSafety(p); const pc = pathCoords(p);
        const firstPt = pc[0] ?? ([q.toLat, q.toLng] as [number, number]); const lastPt = pc[pc.length - 1] ?? firstPt;
        const lengthM = Math.max(1, Math.round(p.lengthM + haversineM([q.fromLat, q.fromLng], firstPt) + haversineM(lastPt, [q.toLat, q.toLng])));
        const coords: [number, number][] = [[q.fromLat, q.fromLng], ...pc, [q.toLat, q.toLng]];
        const unlit = p.edges.filter((x) => (x.edge as Edge & { lit?: boolean | null }).lit === false).length;
        const notes = [
          s.avg === null ? 'No safety data on this route yet: treat it as unknown, not as safe.' : `Average safety score ${Math.round(s.avg)} / 100 for this time of day${s.min !== null ? `, lowest stretch ${s.min}` : ''}.`,
          unlit ? `${unlit} stretch${unlit === 1 ? '' : 'es'} mapped as unlit.` : 'No stretch is mapped as unlit (lighting data is incomplete).',
        ];
        let id: string | null = null;
        if (band && cfg) {
          id = (await c.query(
            `INSERT INTO route_options (user_id, origin, destination, route_kind, time_band_id, config_id, safety_lambda, distance_m, duration_s, avg_safety_score, min_segment_score)
             VALUES ($1, fn_make_point($2::float8,$3::float8), fn_make_point($4::float8,$5::float8), $6, $7, $8, $9, $10, $11, $12, $13) RETURNING route_option_id`,
            [uid, q.fromLat, q.fromLng, q.toLat, q.toLng, kind, band.time_band_id, cfg.config_id, lambda, lengthM, Math.max(1, Math.round(lengthM / WALK_MPS)), s.avg, s.min])).rows[0].route_option_id;
          if (p.edges.length) await c.query(`INSERT INTO route_option_segments (route_option_id, seq_no, segment_id) SELECT $1, ord, seg FROM unnest($2::bigint[]) WITH ORDINALITY AS t(seg, ord)`, [id, p.edges.map((x) => x.edge.id)]);
        }
        out.push({ id, kind, distanceM: lengthM, durationS: Math.max(60, Math.round(lengthM / WALK_MPS)), avgScore: s.avg, minScore: s.min, coverage: s.coverage,
          level: levelOf(s.avg, s.coverage), unlitStretches: unlit, coords, notes });
      }
      const same = fast.edges.length === safe.edges.length && fast.edges.every((x, i) => x.edge.id === safe.edges[i].edge.id);
      return { routes: out, sameRoute: same, timeBand: band?.code ?? null, disclaimer: SAFETY_DISCLAIMER };
    });
  }

  /** Geometry of a stored route (to redraw an active journey after the app restarts). */
  async get(uid: string, id: string) {
    return this.db.withUser(uid, async (c) => {
      const r = (await c.query(`SELECT route_option_id, route_kind, distance_m, duration_s, avg_safety_score, min_segment_score,
               ST_Y(origin::geometry) AS olat, ST_X(origin::geometry) AS olng, ST_Y(destination::geometry) AS dlat, ST_X(destination::geometry) AS dlng
          FROM route_options WHERE route_option_id = $1`, [id])).rows[0];
      if (!r) throw new HttpException({ code: 'NOT_FOUND', message: 'Route not found' }, 404);
      const segs = (await c.query(`SELECT ST_AsGeoJSON(s.geometry::geometry, 6)::json->'coordinates' AS coords FROM route_option_segments o
          JOIN road_segments s USING (segment_id) WHERE o.route_option_id = $1 ORDER BY o.seq_no`, [id])).rows;
      const pts: [number, number][] = [[Number(r.olat), Number(r.olng)]];
      for (const sg of segs) {
        let c2 = (sg.coords as [number, number][]).map(([lng, lat]) => [lat, lng] as [number, number]);
        const last = pts[pts.length - 1];
        if (pts.length > 1 && haversineM(last, c2[c2.length - 1]) < haversineM(last, c2[0])) c2 = c2.reverse();
        else if (pts.length === 1 && segs.length > 1) {   // orient the first segment towards the second
          const nxt = (segs[1].coords as [number, number][]).map(([lng, lat]) => [lat, lng] as [number, number]);
          const endTouches = Math.min(haversineM(c2[c2.length - 1], nxt[0]), haversineM(c2[c2.length - 1], nxt[nxt.length - 1]));
          const startTouches = Math.min(haversineM(c2[0], nxt[0]), haversineM(c2[0], nxt[nxt.length - 1]));
          if (startTouches < endTouches) c2 = c2.reverse();
        }
        pts.push(...c2);
      }
      pts.push([Number(r.dlat), Number(r.dlng)]);
      return { id: r.route_option_id, kind: r.route_kind, distanceM: r.distance_m, durationS: r.duration_s, avgScore: r.avg_safety_score === null ? null : Number(r.avg_safety_score), minScore: r.min_segment_score, coords: pts };
    });
  }

  /** Place search on OpenStreetMap Nominatim (free; policy: max 1 request/s, identify the app, cache results). */
  async geocode(text: string, near?: { lat: number; lng: number }) {
    const q = text.trim().slice(0, 120);
    const key = `${q.toLowerCase()}|${near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : ''}`;
    const hit = this.cache.get(key); if (hit && Date.now() - hit.at < 3600_000) return hit.v;
    const wait = this.lastGeocode + 1100 - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.lastGeocode = Date.now();
    const p = new URLSearchParams({ q, format: 'jsonv2', countrycodes: 'bd', limit: '6', addressdetails: '0', 'accept-language': 'en' });
    if (near) { const d = 0.25; p.set('viewbox', `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`); }
    try {
      const res = await fetch(`${this.geo.url}/search?${p}`, { headers: { 'User-Agent': this.geo.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = (await res.json()) as any[];
      const v = rows.map((r) => ({ name: String(r.name || r.display_name).slice(0, 150), address: String(r.display_name ?? '').slice(0, 255), lat: Number(r.lat), lng: Number(r.lon) }));
      this.cache.set(key, { at: Date.now(), v }); if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value as string);
      return v;
    } catch (e: any) {
      this.log.warn(`geocode failed: ${e.message}`);
      throw new HttpException({ code: 'GEOCODER_UNAVAILABLE', message: 'Place search is not available right now. Tap the map to pick the destination instead.' }, 503);
    }
  }
}
