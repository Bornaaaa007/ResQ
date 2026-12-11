import { HttpException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { NearbyQuery, PlaceQuery } from './places.dto';

const d = (r: any) => (r && typeof r === 'object' ? r : {});
export const toPlace = (r: any) => ({
  id: r.place_id, name: r.name, nameBn: r.name_bn, category: { code: r.category_code, name: r.category_name },
  lat: r.lat, lng: r.lng, address: r.address, phone: r.phone, is24h: r.is_24h, openNow: r.open_now ?? null,
  closesAt: r.closes_at ?? null, distanceM: r.distance_m == null ? null : Math.round(r.distance_m),
  highlights: d(r.details).highlights ?? [], services: d(r.details).services ?? [], safeguards: d(r.details).safeguards ?? [],
  isSynthetic: !!r.is_synthetic,                       // development data is always labelled
});

@Injectable()
export class PlacesService {
  constructor(private readonly db: DatabaseService) {}

  nearby(uid: string, q: NearbyQuery) {
    return this.db.withUser(uid, async (c) => (await c.query('SELECT * FROM fn_nearby_places($1::float8,$2::float8,$3::int,$4,$5::int)', [q.lat, q.lng, q.radius ?? 2500, q.kind ?? 'HELP', q.limit ?? 20])).rows.map(toPlace));
  }
  one(uid: string, id: number, q: PlaceQuery) {
    return this.db.withUser(uid, async (c) => {
      const r = await c.query(
        `SELECT p.place_id, p.name, p.name_bn, pc.code AS category_code, pc.name_en AS category_name, ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lng,
                p.address, p.phone, p.is_24h, p.details, p.is_synthetic,
                CASE WHEN $2::float8 IS NULL OR $3::float8 IS NULL THEN NULL ELSE ST_Distance(p.location, fn_make_point($2::float8, $3::float8)) END AS distance_m,
                (SELECT jsonb_agg(jsonb_build_object('day', h.day_of_week, 'open', h.open_time, 'close', h.close_time) ORDER BY h.day_of_week, h.open_time)
                   FROM place_opening_hours h WHERE h.place_id = p.place_id) AS hours
           FROM places p JOIN place_categories pc USING (category_id) WHERE p.place_id = $1`, [id, q.lat ?? null, q.lng ?? null]);
      if (!r.rowCount) throw new HttpException({ code: 'NOT_FOUND', message: 'Place not found' }, 404);
      return { ...toPlace(r.rows[0]), hours: r.rows[0].hours ?? [] };
    });
  }
}
