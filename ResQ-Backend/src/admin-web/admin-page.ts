/**
 * ResQ moderator / admin console (presentation slide 32). One static page, no build step:
 * Firebase web sign-in (Google or email) -> ID token -> the same /api/v1/admin/* endpoints the API already protects.
 * Firebase JS SDK 10.12.2 from gstatic, Leaflet 1.9.4 (SRI pinned) + OpenStreetMap tiles to place help zones.
 */
export const ADMIN_PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' https://www.gstatic.com https://apis.google.com https://unpkg.com",
  "style-src 'unsafe-inline' https://unpkg.com",
  "img-src data: blob: https: ",
  "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://*.supabase.co",
  'frame-src https://*.firebaseapp.com https://*.web.app https://accounts.google.com https://apis.google.com',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export const ADMIN_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>ResQ admin console</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" crossorigin="">
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#F6F1EA;color:#13273F}
header{background:#13273F;color:#fff;padding:14px 22px;display:flex;align-items:center;gap:16px}header b{font-size:18px}header .sp{flex:1}
nav{display:flex;gap:6px;padding:10px 22px;background:#fff;border-bottom:1px solid #e5ddd2;flex-wrap:wrap}
nav button{border:0;background:#EEE6DA;padding:9px 14px;border-radius:999px;cursor:pointer;font-weight:600;color:#13273F}nav button.on{background:#13273F;color:#fff}
main{padding:18px 22px;max-width:1200px;margin:0 auto}.card{background:#fff;border-radius:14px;padding:16px;margin:0 0 14px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px;border-bottom:1px solid #eee;vertical-align:top}th{font-size:12px;color:#6b7280;text-transform:uppercase}
.btn{border:0;border-radius:9px;padding:8px 12px;font-weight:600;cursor:pointer;margin:2px}.p{background:#13273F;color:#fff}.g{background:#2F7D5B;color:#fff}.r{background:#C8102E;color:#fff}.o{background:#EEE6DA;color:#13273F}
input,select{padding:8px 10px;border:1px solid #d7cfc4;border-radius:8px;font-size:14px}label{font-size:13px;display:block;margin:6px 0 2px;color:#4b5563}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}.muted{color:#6b7280;font-size:13px}.pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:700;background:#EEE6DA}
.ok{background:#d8efe4;color:#1d5c41}.warn{background:#fde7c8;color:#8a4b00}#map{height:300px;border-radius:12px;margin-top:10px}#msg{position:fixed;bottom:16px;right:16px;background:#13273F;color:#fff;padding:12px 16px;border-radius:10px;display:none;max-width:420px}
.thumbs img{max-height:120px;border-radius:8px;margin:4px}
</style></head><body>
<header><b>ResQ</b><span>Admin console</span><span class="sp"></span><span id="who" class="muted" style="color:#cbd5e1"></span><button class="btn o" id="out" style="display:none">Sign out</button></header>
<nav id="tabs"></nav>
<main id="view"><div class="card">Loading…</div></main>
<div id="msg"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" crossorigin=""></script>
<script type="module">
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
const API = '/api/v1'; const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toast = (t) => { const m = $('#msg'); m.textContent = t; m.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => (m.style.display = 'none'), 4000); };
let auth, perms = [], tab = null;
async function call(path, opts = {}) {
  const t = await auth.currentUser.getIdToken();
  const r = await fetch(API + path, { ...opts, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || ('HTTP ' + r.status));
  return j.data !== undefined ? j.data : j;
}
const TABS = [
  { id: 'reports', label: 'Report moderation', need: 'report.review', render: reports },
  { id: 'places', label: 'Help zones', need: 'place.manage', render: places },
  { id: 'weights', label: 'Safety weights', need: 'config.manage', render: weights },
  { id: 'flags', label: 'Abuse flags', need: 'flag.handle', render: flags },
  { id: 'stats', label: 'Statistics', need: 'stats.view', render: stats },
  { id: 'audit', label: 'Audit log', need: 'audit.view', render: audit },
];
function nav() {
  const avail = TABS.filter((t) => perms.includes(t.need));
  $('#tabs').innerHTML = avail.map((t) => '<button data-t="' + t.id + '" class="' + (t.id === tab ? 'on' : '') + '">' + t.label + '</button>').join('');
  $('#tabs').querySelectorAll('button').forEach((b) => (b.onclick = () => { tab = b.dataset.t; nav(); TABS.find((x) => x.id === tab).render(); }));
  if (!avail.length) $('#view').innerHTML = '<div class="card"><b>No staff permissions.</b><p class="muted">Ask an administrator to grant you a role, e.g. <code>npm run admin:grant -- &lt;your uid&gt; MODERATOR</code>. Your uid: <code>' + esc(auth.currentUser.uid) + '</code></p></div>';
  else if (!tab) { tab = avail[0].id; nav(); avail[0].render(); }
}
async function reports() {
  const v = $('#view'); v.innerHTML = '<div class="card">Loading…</div>';
  try {
    const rows = await call('/admin/moderation/queue');
    v.innerHTML = '<div class="card"><h3>Reports waiting for review (' + rows.length + ')</h3><p class="muted">One report is not proof: verify only what is plausible and factual. Rejections need a reason. You cannot moderate your own report.</p>' +
      (rows.length ? '<table><tr><th>When</th><th>Category</th><th>Sev.</th><th>Description</th><th>Place</th><th>Status</th><th></th></tr>' + rows.map((r) =>
        '<tr><td>' + new Date(r.created_at).toLocaleString() + '</td><td>' + esc(r.category_code) + '</td><td>' + r.severity + '</td><td>' + esc(r.description || '—') +
        '<div class="thumbs" id="m' + r.report_id + '"></div></td><td>' + esc(r.landmark || '') + (r.lat ? '<br><a target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=' + r.lat + '&mlon=' + r.lng + '#map=17/' + r.lat + '/' + r.lng + '">map</a>' : '') +
        '</td><td><span class="pill">' + r.status + '</span></td><td style="white-space:nowrap"><button class="btn o" data-ph="' + r.report_id + '">Photos</button>' +
        (r.status === 'SUBMITTED' ? '<button class="btn o" data-d="START_REVIEW" data-id="' + r.report_id + '">Start review</button>' : '') +
        '<button class="btn g" data-d="VERIFY" data-id="' + r.report_id + '">Verify</button><button class="btn r" data-d="REJECT" data-id="' + r.report_id + '">Reject</button></td></tr>').join('') + '</table>' : '<p>Nothing to review.</p>') + '</div>';
    v.querySelectorAll('[data-d]').forEach((b) => (b.onclick = async () => {
      const d = b.dataset.d; let reason;
      if (d === 'REJECT') { reason = prompt('Reason for rejecting (shown in the audit log):'); if (!reason) return; }
      try { await call('/admin/reports/' + b.dataset.id + '/review', { method: 'POST', body: JSON.stringify(reason ? { decision: d, reason } : { decision: d }) }); toast('Saved'); reports(); } catch (e) { toast(e.message); }
    }));
    v.querySelectorAll('[data-ph]').forEach((b) => (b.onclick = async () => {
      try { const m = await call('/admin/reports/' + b.dataset.ph + '/media'); const el = document.getElementById('m' + b.dataset.ph);
        el.innerHTML = m.length ? m.map((x) => x.url ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener"><img src="' + esc(x.url) + '" alt="report photo"></a>' : '<span class="muted">' + esc(x.note || 'unavailable') + '</span>').join('') : '<span class="muted">No photos</span>';
      } catch (e) { toast(e.message); }
    }));
  } catch (e) { v.innerHTML = '<div class="card">' + esc(e.message) + '</div>'; }
}
let map, pin;
async function places() {
  const v = $('#view');
  v.innerHTML = '<div class="card"><h3>Add a help zone</h3><p class="muted">Click the map to set the position. Only verified places are shown in the app.</p>' +
    '<div class="row"><div><label>Name</label><input id="pn" size="28"></div><div><label>Category</label><select id="pc">' +
    ['POLICE', 'HOSPITAL', 'FIRE_STATION', 'PHARMACY', 'SAFE_HAVEN', 'CAMPUS', 'SECURITY_BOOTH'].map((c) => '<option>' + c + '</option>').join('') + '</select></div>' +
    '<div><label>Phone</label><input id="pp" size="14"></div><div><label>Address</label><input id="pa" size="28"></div>' +
    '<div><label><input type="checkbox" id="p24"> Open 24 h</label><label><input type="checkbox" id="pv" checked> Verified</label></div>' +
    '<div><label>Lat, lng</label><input id="pll" size="22" placeholder="click the map"></div><button class="btn p" id="padd">Add</button></div><div id="map"></div></div>' +
    '<div class="card"><div class="row"><h3 style="flex:1">Help zones</h3><select id="fs"><option value="UNVERIFIED">Waiting for verification</option><option value="VERIFIED">Verified</option><option value="">All</option></select><input id="fq" placeholder="search name"><button class="btn o" id="fgo">Show</button></div><div id="plist" class="muted">Loading…</div></div>';
  map = L.map('map').setView([23.7465, 90.3760], 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  map.on('click', (e) => { $('#pll').value = e.latlng.lat.toFixed(6) + ', ' + e.latlng.lng.toFixed(6); if (pin) pin.setLatLng(e.latlng); else pin = L.circleMarker(e.latlng, { radius: 8, color: '#C8102E' }).addTo(map); });
  $('#padd').onclick = async () => {
    const [lat, lng] = $('#pll').value.split(',').map(Number);
    if (!isFinite(lat) || !isFinite(lng)) return toast('Click the map to set the position');
    try { await call('/admin/places', { method: 'POST', body: JSON.stringify({ name: $('#pn').value, category: $('#pc').value, lat, lng, phone: $('#pp').value || undefined, address: $('#pa').value || undefined, is24h: $('#p24').checked, verified: $('#pv').checked }) });
      toast('Help zone added'); $('#pn').value = ''; loadPlaces(); } catch (e) { toast(e.message); }
  };
  $('#fgo').onclick = loadPlaces; loadPlaces();
}
async function loadPlaces() {
  const s = $('#fs').value, q = $('#fq').value.trim();
  try {
    const rows = await call('/admin/places?' + new URLSearchParams({ ...(s ? { status: s } : {}), ...(q ? { q } : {}), limit: '200' }));
    $('#plist').innerHTML = rows.length ? '<table><tr><th>Name</th><th>Category</th><th>Source</th><th>Phone</th><th>Status</th><th></th></tr>' + rows.map((p) =>
      '<tr><td>' + esc(p.name) + (p.is_synthetic ? ' <span class="pill warn">sample</span>' : '') + '<br><span class="muted">' + esc(p.address || '') + '</span></td><td>' + p.category + '</td><td>' + p.source + '</td><td>' + esc(p.phone || '') +
      '</td><td><span class="pill ' + (p.verification_status === 'VERIFIED' ? 'ok' : 'warn') + '">' + p.verification_status + '</span>' + (p.is_active ? '' : ' <span class="pill">hidden</span>') + '</td><td>' +
      '<button class="btn ' + (p.verification_status === 'VERIFIED' ? 'o' : 'g') + '" data-v="' + p.place_id + '">' + (p.verification_status === 'VERIFIED' ? 'Unverify' : 'Verify') + '</button>' +
      '<button class="btn o" data-h="' + p.place_id + '">' + (p.is_active ? 'Hide' : 'Show') + '</button></td></tr>').join('') + '</table>' : 'No places match.';
    const byId = Object.fromEntries(rows.map((p) => [p.place_id, p]));
    const save = (p, patch) => call('/admin/places/' + p.place_id, { method: 'PUT', body: JSON.stringify({ name: p.name, category: p.category, lat: p.lat, lng: p.lng, address: p.address || undefined, phone: p.phone || undefined, is24h: p.is_24h, verified: p.verification_status === 'VERIFIED', active: p.is_active, ...patch }) });
    $('#plist').querySelectorAll('[data-v]').forEach((b) => (b.onclick = async () => { const p = byId[b.dataset.v]; try { await save(p, { verified: p.verification_status !== 'VERIFIED' }); toast('Saved'); loadPlaces(); } catch (e) { toast(e.message); } }));
    $('#plist').querySelectorAll('[data-h]').forEach((b) => (b.onclick = async () => { const p = byId[b.dataset.h]; try { await save(p, { active: !p.is_active }); toast('Saved'); loadPlaces(); } catch (e) { toast(e.message); } }));
  } catch (e) { $('#plist').textContent = e.message; }
}
async function weights() {
  const v = $('#view'); v.innerHTML = '<div class="card">Loading…</div>';
  try {
    const w = await call('/admin/safety/weights');
    v.innerHTML = '<div class="card"><h3>Safety factor weights</h3><p class="muted">Active: ' + esc(w.config ? w.config.name + ' v' + w.config.version : 'none') + '. Saving creates a new version; weights must total 100. Scores are recomputed nightly (or now).</p>' +
      '<table><tr><th>Factor</th><th>Weight</th></tr>' + w.items.map((i) => '<tr><td>' + esc(i.name) + ' <span class="muted">' + i.code + '</span></td><td><input type="number" min="0" max="100" step="1" data-c="' + i.code + '" value="' + i.weight + '"></td></tr>').join('') +
      '</table><p>Total: <b id="tot"></b></p><button class="btn p" id="ws">Save new version</button> <button class="btn o" id="wr">Recompute scores now</button></div>';
    const sum = () => { const t = [...v.querySelectorAll('[data-c]')].reduce((s, i) => s + Number(i.value || 0), 0); $('#tot').textContent = t; return t; };
    v.querySelectorAll('[data-c]').forEach((i) => (i.oninput = sum)); sum();
    $('#ws').onclick = async () => { if (sum() !== 100) return toast('Weights must total 100');
      try { const r = await call('/admin/safety/weights', { method: 'PUT', body: JSON.stringify({ items: [...v.querySelectorAll('[data-c]')].map((i) => ({ code: i.dataset.c, weight: Number(i.value) })) }) }); toast('Saved as version ' + r.version); weights(); } catch (e) { toast(e.message); } };
    $('#wr').onclick = async () => { try { let n = 0; for (let b = 1; b <= 5; b++) n += (await call('/admin/safety/recompute', { method: 'POST', body: JSON.stringify({ timeBandId: b }) })).segmentsScored || 0; toast(n + ' segment scores computed'); } catch (e) { toast(e.message); } };
  } catch (e) { v.innerHTML = '<div class="card">' + esc(e.message) + '</div>'; }
}
async function flags() {
  const v = $('#view');
  try { const rows = await call('/admin/flags');
    v.innerHTML = '<div class="card"><h3>Open abuse flags (' + rows.length + ')</h3>' + (rows.length ? '<table><tr><th>When</th><th>Reason</th><th>Details</th><th></th></tr>' + rows.map((f) => '<tr><td>' + new Date(f.created_at).toLocaleString() + '</td><td>' + esc(f.reason_code) + '</td><td>' + esc(f.details || '') + '</td><td><button class="btn r" data-f="' + f.flag_id + '" data-s="UPHELD">Uphold</button><button class="btn o" data-f="' + f.flag_id + '" data-s="DISMISSED">Dismiss</button></td></tr>').join('') + '</table>' : '<p>No open flags.</p>') + '</div>';
    v.querySelectorAll('[data-f]').forEach((b) => (b.onclick = async () => { try { await call('/admin/flags/' + b.dataset.f + '/handle', { method: 'POST', body: JSON.stringify({ status: b.dataset.s }) }); toast('Saved'); flags(); } catch (e) { toast(e.message); } }));
  } catch (e) { v.innerHTML = '<div class="card">' + esc(e.message) + '</div>'; }
}
async function stats() {
  const v = $('#view');
  try { const rows = await call('/admin/stats');
    v.innerHTML = '<div class="card"><h3>Reports per week (last 12 weeks)</h3><p class="muted">Groups with fewer than 5 reports are hidden for privacy.</p>' + (rows.length ? '<table><tr><th>Week</th><th>Category</th><th>Reports</th><th>Verified</th></tr>' + rows.map((r) => '<tr><td>' + new Date(r.week).toLocaleDateString() + '</td><td>' + esc(r.category) + '</td><td>' + r.reports + '</td><td>' + r.verified + '</td></tr>').join('') + '</table>' : '<p>Not enough data yet.</p>') + '</div>';
  } catch (e) { v.innerHTML = '<div class="card">' + esc(e.message) + '</div>'; }
}
async function audit() {
  const v = $('#view');
  try { const rows = await call('/admin/audit?limit=100');
    v.innerHTML = '<div class="card"><h3>Audit log</h3><p class="muted">Append-only: nobody can edit or delete these rows.</p><table><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Details</th></tr>' + rows.map((r) => '<tr><td>' + new Date(r.created_at).toLocaleString() + '</td><td>' + esc(r.actor_user_id || 'system') + '</td><td>' + esc(r.action) + '</td><td>' + esc(r.entity_type) + ' ' + esc(r.entity_id || '') + '</td><td class="muted">' + esc(JSON.stringify(r.details || {})) + '</td></tr>').join('') + '</table></div>';
  } catch (e) { v.innerHTML = '<div class="card">' + esc(e.message) + '</div>'; }
}
function signInView(err) {
  $('#tabs').innerHTML = ''; $('#out').style.display = 'none'; $('#who').textContent = '';
  $('#view').innerHTML = '<div class="card" style="max-width:420px;margin:40px auto"><h2>Sign in</h2><p class="muted">Use the same account you use in the ResQ app. Only staff roles see data here.</p>' +
    '<button class="btn p" id="g" style="width:100%;padding:12px">Continue with Google</button><p class="muted" style="text-align:center">or</p>' +
    '<label>Email</label><input id="em" style="width:100%"><label>Password</label><input id="pw" type="password" style="width:100%"><button class="btn o" id="e" style="width:100%;margin-top:10px">Sign in with email</button>' +
    (err ? '<p style="color:#C8102E">' + esc(err) + '</p>' : '') + '</div>';
  $('#g').onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => signInView(e.message));
  $('#e').onclick = () => signInWithEmailAndPassword(auth, $('#em').value, $('#pw').value).catch((e) => signInView(e.message));
}
(async () => {
  const cfg = await fetch(API + '/admin-web/config').then((r) => r.json()).then((j) => j.data || j).catch(() => null);
  if (!cfg || !cfg.configured) { $('#view').innerHTML = '<div class="card"><b>The console is not configured.</b><p class="muted">Set FIREBASE_WEB_API_KEY (Firebase console, Project settings, General, Web API key) on the server and add this site to Authentication, Settings, Authorized domains.</p></div>'; return; }
  auth = getAuth(initializeApp({ apiKey: cfg.apiKey, authDomain: cfg.authDomain, projectId: cfg.projectId }));
  $('#out').onclick = () => signOut(auth);
  onAuthStateChanged(auth, async (u) => {
    if (!u) return signInView();
    $('#who').textContent = u.email || u.uid; $('#out').style.display = '';
    try { perms = (await call('/admin/me/permissions')).permissions; tab = null; nav(); }
    catch (e) { $('#view').innerHTML = '<div class="card">' + esc(e.message) + '<p class="muted">Sign in to the ResQ app once with this account so it has a profile.</p></div>'; }
  });
})();
</script></body></html>`;
