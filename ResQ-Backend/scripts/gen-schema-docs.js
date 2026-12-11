/* Generates docs/DATA_DICTIONARY.md and docs/ER_DIAGRAMS.md from the LIVE schema (so docs cannot drift). Usage: DATABASE_URL=... node scripts/gen-schema-docs.js */
require('dotenv').config(); const { Client } = require('pg'); const fs = require('fs'); const path = require('path');
const MODULES = {
  'M1 Access & Identity': ['users', 'roles', 'permissions', 'role_permissions', 'user_roles', 'user_settings', 'devices', 'auth_sessions'],
  'M2 Trusted Circle': ['relationship_types', 'emergency_contacts'],
  'M3 Emergency & Live Location': ['sos_trigger_types', 'sos_events', 'sos_notifications', 'location_pings', 'location_share_links'],
  'M4 Journey Guardian': ['journeys', 'journey_checkins'],
  'M5 Road Network & Safety Engine': ['road_types', 'road_nodes', 'road_segments', 'time_bands', 'safety_factors', 'safety_weight_configs', 'safety_weight_config_items', 'segment_safety_scores', 'segment_score_factors', 'route_options', 'route_option_segments'],
  'M6 Places & Partners': ['place_categories', 'places', 'place_opening_hours', 'partner_businesses'],
  'M7 Community & Reporting': ['incident_categories', 'incident_reports', 'report_media', 'report_confirmations', 'abuse_flags', 'reputation_events', 'responder_profiles'],
  'M8 Evidence Vault': ['evidence_items', 'evidence_files'],
  'M9 Content & Alerts': ['notifications', 'safety_resources'],
  'M10 Administration & Audit': ['audit_logs'],
};
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'false' ? false : undefined }); await c.connect();
  const cols = (await c.query(`SELECT c.table_name t, c.column_name col, c.ordinal_position pos, format_type(a.atttypid, a.atttypmod) typ, c.is_nullable nul, c.column_default def
     FROM information_schema.columns c JOIN pg_attribute a ON a.attrelid = ('public.' || quote_ident(c.table_name))::regclass AND a.attname = c.column_name WHERE c.table_schema='public' ORDER BY 1,3`)).rows;
  const cons = (await c.query(`SELECT conrelid::regclass::text t, contype, pg_get_constraintdef(oid) d, conname FROM pg_constraint WHERE connamespace='public'::regnamespace AND conrelid::regclass::text NOT LIKE 'location_pings\\_2%' ORDER BY 1,2,4`)).rows;
  const idx = (await c.query(`SELECT tablename t, indexname n, indexdef d FROM pg_indexes WHERE schemaname='public' AND tablename NOT LIKE 'location_pings\\_2%' ORDER BY 1,2`)).rows;
  const fks = (await c.query(`SELECT conrelid::regclass::text child, confrelid::regclass::text parent, a.attname col, confdeltype del FROM pg_constraint k JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[1] WHERE contype='f' AND connamespace='public'::regnamespace AND conrelid::regclass::text NOT LIKE 'location_pings\\_2%'`)).rows;
  const del = { a: 'NO ACTION', r: 'RESTRICT', c: 'CASCADE', n: 'SET NULL', d: 'SET DEFAULT' };
  let md = '# Data dictionary (generated from the live schema)\n\nTypes are PostgreSQL types. `user_id` columns are **TEXT = Firebase UID**. Regenerate with `node scripts/gen-schema-docs.js`.\n\n';
  let n = 0;
  for (const [mod, tables] of Object.entries(MODULES)) {
    md += `## ${mod}\n\n`;
    for (const t of tables) {
      n++; md += `### ${t}\n\n| Column | Type | Null | Default |\n|---|---|---|---|\n`;
      for (const r of cols.filter((x) => x.t === t)) md += `| ${r.col} | ${r.typ} | ${r.nul === 'YES' ? 'yes' : 'NO'} | ${(r.def ?? '').replace(/\|/g, '\\|').slice(0, 50)} |\n`;
      const cs = cons.filter((x) => x.t === t); const ix = idx.filter((x) => x.t === t && !cs.some((k) => k.conname === x.n));
      md += '\n**Constraints**\n\n' + cs.map((k) => `- ${{ p: 'PK', f: 'FK', u: 'UNIQUE', c: 'CHECK' }[k.contype] ?? k.contype}: \`${k.d.replace(/\n/g, ' ')}\``).join('\n') + '\n';
      if (ix.length) md += '\n**Indexes**\n\n' + ix.map((i) => `- \`${i.d.replace('public.', '')}\``).join('\n') + '\n';
      md += '\n';
    }
  }
  md += `_${n} tables._\n`;
  fs.writeFileSync(path.join(__dirname, '../docs/DATA_DICTIONARY.md'), md);
  let er = '# ER diagrams (generated from foreign keys)\n\nRender with any Mermaid viewer (GitHub, VS Code Mermaid preview). Cardinality shown is parent 1 : N child.\n\n';
  for (const [mod, tables] of Object.entries(MODULES)) {
    er += `## ${mod}\n\n\`\`\`mermaid\nerDiagram\n`;
    const rel = fks.filter((f) => tables.includes(f.child)); const seen = new Set();
    for (const f of rel) { const k = `${f.parent}-${f.child}-${f.col}`; if (seen.has(k)) continue; seen.add(k); er += `  ${f.parent} ||--o{ ${f.child} : "${f.col} (${del[f.del]})"\n`; }
    for (const t of tables) { er += `  ${t} {\n`; for (const r of cols.filter((x) => x.t === t).slice(0, 6)) er += `    ${r.typ.replace(/[^A-Za-z0-9]/g, '_')} ${r.col}\n`; er += '  }\n'; }
    er += '```\n\n';
  }
  fs.writeFileSync(path.join(__dirname, '../docs/ER_DIAGRAMS.md'), er);
  console.log('tables documented:', n); await c.end();
})().catch((e) => { console.error(e); process.exit(1); });
