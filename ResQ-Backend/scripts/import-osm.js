#!/usr/bin/env node
/* ResQ OpenStreetMap importer (free data, no API key).
 *
 *   node scripts/import-osm.js places [--bbox s,w,n,e] [--file overpass.json] [--dry-run]
 *   node scripts/import-osm.js roads  [--bbox s,w,n,e] [--file overpass.json] [--no-score] [--dry-run]
 *   node scripts/import-osm.js score                                   (recompute safety scores for every time band)
 *
 * Default area: central Dhaka (Dhanmondi - Motijheel). Data © OpenStreetMap contributors, ODbL.
 * places: police, hospitals, fire stations, pharmacies (help zones) + shops, restaurants, bus stops (activity, used by scoring)
 *         - police / hospital / fire station are public emergency services and are stored VERIFIED (source OSM)
 *         - pharmacies and clinics are stored UNVERIFIED: a moderator verifies them in the admin console
 * roads:  the walkable road graph (road_nodes + road_segments) used by GET /routes, with lighting (lit=*) where mapped.
 * Re-running is safe: places are matched by OSM id and updated, already imported ways are skipped.
 * DATABASE_URL is read from the environment (or .env). Use --file to import a JSON you downloaded yourself
 * from https://overpass-turbo.eu if the Overpass server is busy. */
const fs = require('fs');
try { require('dotenv').config(); } catch (_) { /* optional */ }
const { Client } = require('pg');

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const BBOX = String(opt('bbox', '23.725,90.365,23.785,90.425')).split(',').map(Number);
const OVERPASS = String(opt('overpass', process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter'));
const DRY = !!opt('dry-run', false);
if (BBOX.length !== 4 || BBOX.some((x) => !isFinite(x)) || BBOX[0] >= BBOX[2] || BBOX[1] >= BBOX[3]) { console.error('--bbox must be south,west,north,east'); process.exit(2); }
const bb = BBOX.join(',');

/* ------------------------------------------------------------------ pure helpers (unit tested) */
const osmKey = (type, id) => Number(id) * 10 + ({ node: 1, way: 2, relation: 3 }[type] || 0);   // one numeric id across element types

const HELP = { police: ['POLICE', true], hospital: ['HOSPITAL', true], fire_station: ['FIRE_STATION', true], pharmacy: ['PHARMACY', false], clinic: ['HOSPITAL', false] };
const ACTIVITY_DEFAULT_HOURS = { SHOP: ['10:00', '21:00'], RESTAURANT: ['11:00', '23:00'], BUS_STOP: ['06:00', '23:00'] };
function placeCategory(tags) {
  if (HELP[tags.amenity]) return { code: HELP[tags.amenity][0], verified: HELP[tags.amenity][1], kind: 'HELP' };
  if (['restaurant', 'cafe', 'fast_food'].includes(tags.amenity)) return { code: 'RESTAURANT', verified: false, kind: 'ACTIVITY' };
  if (tags.highway === 'bus_stop' || tags.public_transport === 'platform') return { code: 'BUS_STOP', verified: false, kind: 'ACTIVITY' };
  if (tags.shop) return { code: 'SHOP', verified: false, kind: 'ACTIVITY' };
  return null;
}
const DAYS = { Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6 };
/** Understands the common simple forms: "24/7", "08:00-22:00", "Mo-Sa 09:00-21:00; Su 10:00-18:00". Anything else -> null. */
function parseHours(s) {
  if (!s) return null;
  const t = String(s).trim();
  if (/^24\/7$/.test(t)) return { is24h: true, rows: [] };
  const rows = [];
  for (const part of t.split(';').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(?:([A-Z][a-z])(?:-([A-Z][a-z]))?(?:,([A-Z][a-z]))*\s+)?(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(part);
    if (!m) return null;
    let days = [0, 1, 2, 3, 4, 5, 6];
    if (m[1]) {
      const a = DAYS[m[1]], b = m[2] ? DAYS[m[2]] : a; if (a === undefined || b === undefined) return null;
      days = []; for (let d = a; ; d = (d + 1) % 7) { days.push(d); if (d === b) break; }
      if (m[3] !== undefined) { const extra = DAYS[m[3]]; if (extra !== undefined && !days.includes(extra)) days.push(extra); }
    }
    let [o, c] = [m[4].padStart(5, '0'), m[5].padStart(5, '0')];
    if (c === '00:00' || c === '24:00') c = '24:00';
    if (c <= o) return null;                                          // past-midnight ranges are skipped (kept simple)
    for (const d of days) rows.push([d, o, c]);
  }
  return rows.length ? { is24h: false, rows } : null;
}
const ROAD_TYPES = {
  trunk: 'MAIN_ROAD', trunk_link: 'MAIN_ROAD', primary: 'MAIN_ROAD', primary_link: 'MAIN_ROAD',
  secondary: 'SECONDARY', secondary_link: 'SECONDARY', tertiary: 'SECONDARY', tertiary_link: 'SECONDARY',
  unclassified: 'RESIDENTIAL', residential: 'RESIDENTIAL', living_street: 'RESIDENTIAL', road: 'RESIDENTIAL',
  service: 'LANE', track: 'LANE', pedestrian: 'FOOTPATH', footway: 'FOOTPATH', path: 'FOOTPATH', steps: 'FOOTPATH', cycleway: 'FOOTPATH',
};
const walkable = (tags) => ROAD_TYPES[tags.highway] && tags.foot !== 'no' && tags.access !== 'private' && tags.access !== 'no' && tags.area !== 'yes';
const lit = (tags) => (tags.lit === 'yes' || tags.lit === '24/7' || tags.lit === 'automatic' ? true : tags.lit === 'no' ? false : null);

/** Splits ways at junctions (nodes shared by two or more ways) and at their ends: one road segment per piece. */
function splitWays(ways, nodePos) {
  const uses = new Map();
  for (const w of ways) for (const [i, n] of w.nodes.entries()) uses.set(n, (uses.get(n) || 0) + (i === 0 || i === w.nodes.length - 1 ? 2 : 1));
  const pieces = [];
  for (const w of ways) {
    const ns = w.nodes.filter((n) => nodePos.has(n));
    let start = 0;
    for (let i = 1; i < ns.length; i++) {
      if (i === ns.length - 1 || (uses.get(ns[i]) || 0) >= 2) {
        let seg = ns.slice(start, i + 1);
        if (seg[0] === seg[seg.length - 1]) {                            // closed loop: split in the middle (start <> end rule)
          const mid = Math.floor(seg.length / 2);
          if (mid > 0 && mid < seg.length - 1) { pieces.push({ way: w, nodes: seg.slice(0, mid + 1) }); seg = seg.slice(mid); }
          else seg = null;
        }
        if (seg && seg.length >= 2 && seg[0] !== seg[seg.length - 1]) pieces.push({ way: w, nodes: seg });
        start = i;
      }
    }
  }
  return pieces;
}

/* ------------------------------------------------------------------ data access */
async function overpass(query) {
  const file = opt('file', null);
  if (file && file !== true) { console.log(`reading ${file}`); return JSON.parse(fs.readFileSync(file, 'utf8')); }
  console.log(`downloading from ${OVERPASS} (bbox ${bb}) ...`);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(OVERPASS, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'ResQ-student-project/1.0' }, body: 'data=' + encodeURIComponent(query) });
    if (res.ok) return res.json();
    console.log(`  Overpass answered ${res.status}${attempt < 3 ? ', retrying in 20 s' : ''}`);
    if (attempt < 3) await new Promise((r) => setTimeout(r, 20000));
  }
  throw new Error('Overpass is busy. Try again later, a smaller --bbox, or download the JSON at overpass-turbo.eu and pass --file.');
}
async function connect() {
  const url = process.env.DATABASE_URL; if (!url) { console.error('DATABASE_URL is not set'); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(url);
  const c = new Client({ connectionString: url, ssl: process.env.DATABASE_SSL === 'false' || (local && process.env.DATABASE_SSL !== 'true') ? false : { rejectUnauthorized: false } });
  await c.connect(); await c.query('SET search_path = public, extensions'); return c;
}

async function importPlaces() {
  const data = await overpass(`[out:json][timeout:180];(
    nwr["amenity"~"^(police|hospital|clinic|fire_station|pharmacy|restaurant|cafe|fast_food)$"](${bb});
    nwr["shop"](${bb}); node["highway"="bus_stop"](${bb}););out center tags;`);
  const rows = [];
  for (const e of data.elements || []) {
    const tags = e.tags || {}; const cat = placeCategory(tags); if (!cat) continue;
    const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon; if (!isFinite(lat) || !isFinite(lng)) continue;
    const name = (tags['name:en'] || tags.name || '').trim();
    if (!name && cat.kind === 'HELP') continue;                         // an unnamed help point is not useful to show
    const hours = parseHours(tags.opening_hours);
    const assumed = !hours && cat.kind === 'ACTIVITY' ? ACTIVITY_DEFAULT_HOURS[cat.code] : null;
    rows.push({
      osm: osmKey(e.type, e.id), code: cat.code, verified: cat.verified, name: (name || cat.code.toLowerCase().replace('_', ' ')).slice(0, 150),
      nameBn: (tags['name:bn'] || '').slice(0, 150) || null, lat, lng,
      address: [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'] || tags['addr:city']].filter(Boolean).join(', ').slice(0, 255) || null,
      phone: (tags.phone || tags['contact:phone'] || '').split(';')[0].trim().slice(0, 20) || null,
      is24h: !!(hours && hours.is24h) || (!hours && ['POLICE', 'FIRE_STATION'].includes(cat.code)) || (tags.emergency === 'yes' && cat.code === 'HOSPITAL'),
      hours: hours ? hours.rows : assumed ? [0, 1, 2, 3, 4, 5, 6].map((d) => [d, assumed[0], assumed[1]]) : [],
      details: { source: 'OpenStreetMap', ...(assumed ? { hoursSource: 'assumed typical hours' } : {}), ...(tags.emergency === 'yes' ? { highlights: ['Emergency department'] } : {}) },
    });
  }
  const by = rows.reduce((m, r) => ((m[r.code] = (m[r.code] || 0) + 1), m), {});
  console.log(`parsed ${rows.length} places:`, by);
  if (DRY) return;
  const c = await connect();
  try {
    await c.query('BEGIN');
    let ins = 0, upd = 0;
    for (const r of rows) {
      const ex = (await c.query(`SELECT place_id, verification_status FROM places WHERE source = 'OSM' AND osm_id = $1`, [r.osm])).rows[0];
      let id;
      if (ex) {                                                          // keep a moderator's decision; refresh the map data
        await c.query(`UPDATE places SET name=$2, name_bn=$3, location=ST_SetSRID(ST_MakePoint($5,$4),4326)::geography, address=COALESCE($6,address), phone=COALESCE($7,phone), is_24h=$8, details=details || $9::jsonb WHERE place_id=$1`,
          [ex.place_id, r.name, r.nameBn, r.lat, r.lng, r.address, r.phone, r.is24h, JSON.stringify(r.details)]);
        id = ex.place_id; upd++;
      } else {
        id = (await c.query(`INSERT INTO places (category_id, name, name_bn, location, address, phone, is_24h, verification_status, verified_at, source, osm_id, details)
            SELECT category_id, $2, $3, ST_SetSRID(ST_MakePoint($5,$4),4326)::geography, $6, $7, $8, CASE WHEN $9 THEN 'VERIFIED' ELSE 'UNVERIFIED' END, CASE WHEN $9 THEN now() END, 'OSM', $10, $11::jsonb
              FROM place_categories WHERE code = $1 RETURNING place_id`,
          [r.code, r.name, r.nameBn, r.lat, r.lng, r.address, r.phone, r.is24h, r.verified, r.osm, JSON.stringify(r.details)])).rows[0].place_id;
        ins++;
      }
      if (r.hours.length) {
        await c.query('DELETE FROM place_opening_hours WHERE place_id = $1', [id]);
        await c.query(`INSERT INTO place_opening_hours (place_id, day_of_week, open_time, close_time) SELECT $1, d, o::time, cl::time FROM unnest($2::int[], $3::text[], $4::text[]) AS t(d, o, cl) ON CONFLICT DO NOTHING`,
          [id, r.hours.map((h) => h[0]), r.hours.map((h) => h[1]), r.hours.map((h) => h[2])]);
      }
    }
    await c.query('COMMIT');
    console.log(`places: ${ins} added, ${upd} updated. Pharmacies and clinics wait for a moderator (admin console > Help zones).`);
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { await c.end(); }
}

async function importRoads() {
  const data = await overpass(`[out:json][timeout:300];way["highway"~"^(${Object.keys(ROAD_TYPES).join('|')})$"](${bb});(._;>;);out body;`);
  const nodePos = new Map(); const ways = [];
  for (const e of data.elements || []) {
    if (e.type === 'node') nodePos.set(e.id, [e.lat, e.lon]);
    else if (e.type === 'way' && e.tags && walkable(e.tags) && Array.isArray(e.nodes) && e.nodes.length >= 2) ways.push(e);
  }
  const pieces = splitWays(ways, nodePos);
  console.log(`parsed ${ways.length} walkable ways -> ${pieces.length} segments`);
  if (DRY) return;
  const c = await connect();
  try {
    const types = Object.fromEntries((await c.query('SELECT code, road_type_id FROM road_types')).rows.map((r) => [r.code, r.road_type_id]));
    const done = new Set((await c.query('SELECT DISTINCT osm_way_id FROM road_segments WHERE osm_way_id IS NOT NULL')).rows.map((r) => Number(r.osm_way_id)));
    const todo = pieces.filter((p) => !done.has(p.way.id));
    const ends = [...new Set(todo.flatMap((p) => [p.nodes[0], p.nodes[p.nodes.length - 1]]))];
    await c.query('BEGIN');
    for (let i = 0; i < ends.length; i += 5000) {
      const part = ends.slice(i, i + 5000);
      await c.query(`INSERT INTO road_nodes (osm_node_id, location) SELECT id, ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography FROM unnest($1::bigint[], $2::float8[], $3::float8[]) AS t(id, lat, lng)
                     ON CONFLICT (osm_node_id) DO NOTHING`, [part, part.map((n) => nodePos.get(n)[0]), part.map((n) => nodePos.get(n)[1])]);
    }
    const ids = new Map((await c.query('SELECT node_id, osm_node_id FROM road_nodes WHERE osm_node_id = ANY($1::bigint[])', [ends])).rows.map((r) => [Number(r.osm_node_id), Number(r.node_id)]));
    let n = 0;
    for (let i = 0; i < todo.length; i += 2000) {
      const part = todo.slice(i, i + 2000);
      await c.query(`INSERT INTO road_segments (osm_way_id, start_node_id, end_node_id, geometry, length_m, road_type_id, name, has_street_lighting, is_one_way)
          SELECT w, a, b, ST_GeomFromText(wkt, 4326)::geography, GREATEST(ST_Length(ST_GeomFromText(wkt, 4326)::geography), 0.1), rt, nm, lt, ow
            FROM unnest($1::bigint[], $2::bigint[], $3::bigint[], $4::text[], $5::smallint[], $6::text[], $7::boolean[], $8::boolean[]) AS t(w, a, b, wkt, rt, nm, lt, ow)`,
        [part.map((p) => p.way.id), part.map((p) => ids.get(p.nodes[0])), part.map((p) => ids.get(p.nodes[p.nodes.length - 1])),
         part.map((p) => 'LINESTRING(' + p.nodes.map((x) => { const q = nodePos.get(x); return `${q[1]} ${q[0]}`; }).join(',') + ')'),
         part.map((p) => types[ROAD_TYPES[p.way.tags.highway]]), part.map((p) => (p.way.tags['name:en'] || p.way.tags.name || '').slice(0, 150) || null),
         part.map((p) => lit(p.way.tags)), part.map((p) => p.way.tags.oneway === 'yes')]);
      n += part.length; process.stdout.write(`\r  ${n} / ${todo.length} segments`);
    }
    await c.query('COMMIT');
    console.log(`\nroads: ${n} segments added (${pieces.length - todo.length} skipped, already imported).`);
  } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { await c.end(); }
  if (!opt('no-score', false)) await score();
}

async function score() {
  const c = await connect();
  try {
    const bands = (await c.query('SELECT time_band_id, code FROM time_bands ORDER BY time_band_id')).rows;
    for (const b of bands) {
      await c.query('BEGIN');
      const n = (await c.query('SELECT fn_compute_segment_scores($1::smallint) AS n', [b.time_band_id])).rows[0].n;
      await c.query('COMMIT');
      console.log(`scores ${b.code}: ${n} segments`);
    }
  } finally { await c.end(); }
}

module.exports = { osmKey, placeCategory, parseHours, splitWays, walkable, lit };
if (require.main === module) {
  const run = { places: importPlaces, roads: importRoads, score }[cmd];
  if (!run) { console.error('usage: node scripts/import-osm.js <places|roads|score> [--bbox s,w,n,e] [--file overpass.json] [--dry-run]'); process.exit(2); }
  run().then(() => process.exit(0)).catch((e) => { console.error('\n' + e.message); process.exit(1); });
}
