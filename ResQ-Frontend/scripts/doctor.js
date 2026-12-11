#!/usr/bin/env node
/* ResQ app "doctor": run it BEFORE `eas build` and after changing Firebase files or URLs.   npm run doctor
 * Needs nothing but Node (no network, no installs). Exit code 1 if something will break the build or the first login.
 */
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(root, f));
const json = (f) => JSON.parse(read(f).replace(/^\uFEFF/, ''));

const n = { ok: 0, warn: 0, fail: 0 };
const tag = { ok: '[ OK ]', warn: '[WARN]', fail: '[FAIL]' };
function say(level, msg, hint) {
  n[level]++;
  console.log(`${tag[level]} ${msg}`);
  if (hint) for (const l of String(hint).split('\n')) console.log(`       -> ${l}`);
}
const section = (t) => console.log(`\n== ${t}`);
const PLACEHOLDER = /REPLACE/i;

console.log('ResQ app doctor');

// ---------- app.json
section('1. App identity');
let androidPackage, iosBundle;
try {
  const app = json('app.json').expo;
  androidPackage = app.android && app.android.package; iosBundle = app.ios && app.ios.bundleIdentifier;
  say('ok', `Android package ${androidPackage}, iOS bundle ${iosBundle}`);
} catch (e) { say('fail', `app.json cannot be read: ${e.message}`); }

// ---------- Firebase files
section('2. Firebase (google-services.json)');
let webClientFromFirebase = null;
if (!exists('google-services.json')) {
  say('fail', 'google-services.json is missing', 'Firebase console > Project settings > Your apps > Android app > Download google-services.json, and put it in this folder.');
} else {
  try {
    const g = json('google-services.json');
    const clients = g.client || [];
    const mine = clients.find((c) => c.client_info && c.client_info.android_client_info && c.client_info.android_client_info.package_name === androidPackage);
    say('ok', `project "${g.project_info && g.project_info.project_id}"`);
    if (!mine) {
      const found = clients.map((c) => c.client_info && c.client_info.android_client_info && c.client_info.android_client_info.package_name).filter(Boolean).join(', ') || 'none';
      say('fail', `google-services.json has no Android app for package ${androidPackage} (found: ${found})`, 'Add an Android app with exactly that package name in Firebase, then download the file again.');
    } else {
      say('ok', `contains the Android app ${androidPackage}`);
      const oauth = mine.oauth_client || [];
      const sha1 = oauth.filter((o) => o.client_type === 1 && o.android_info && o.android_info.certificate_hash).map((o) => o.android_info.certificate_hash);
      webClientFromFirebase = (oauth.find((o) => o.client_type === 3) || {}).client_id || null;
      if (!sha1.length) {
        say('fail', 'No Android SHA-1 fingerprint is registered: phone OTP and Google sign-in will fail on a real device',
          'Get the build key fingerprints:  eas credentials --platform android  (see RUN_GUIDE.md Part 3, step 3).\nAdd SHA-1 AND SHA-256 in Firebase > Project settings > Your apps > Android > Add fingerprint, then download google-services.json again.');
      } else {
        say('ok', `${sha1.length} SHA-1 fingerprint(s) registered (${sha1.map((h) => h.slice(0, 6) + '...').join(', ')})`);
        say('warn', 'SHA-256 cannot be verified from this file', 'Make sure the SHA-256 of the same key is also added in Firebase (phone auth needs it).');
      }
      if (!webClientFromFirebase) say('warn', 'No web OAuth client (client_type 3) in google-services.json', 'Enable Google as a sign-in provider in Firebase Authentication, then download the file again.');
    }
  } catch (e) { say('fail', `google-services.json is not valid JSON: ${e.message}`); }
}
if (exists('GoogleService-Info.plist')) {
  const m = /<key>BUNDLE_ID<\/key>\s*<string>([^<]+)<\/string>/.exec(read('GoogleService-Info.plist'));
  if (m && iosBundle && m[1] !== iosBundle) say('warn', `GoogleService-Info.plist is for ${m[1]} but app.json iOS bundle is ${iosBundle} (only matters for iOS)`);
} else say('ok', 'GoogleService-Info.plist not present (only needed for iOS, skipped)');

// ---------- git + EAS upload rules
section('3. What EAS will upload');
if (exists('.gitignore')) {
  const rules = read('.gitignore').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const ignored = rules.filter((r) => /^\/?google-services\.json$/.test(r) || r === '*.json');
  if (ignored.length) say('fail', `.gitignore excludes google-services.json (${ignored.join(', ')}): EAS Build will not receive it`, 'Remove that line from .gitignore and commit the file.');
  else say('ok', 'google-services.json is not git-ignored');
}
if (!exists('.git')) say('warn', 'This folder is not a git repository', 'EAS Build expects one. Run:  git init && git add -A && git commit -m "ResQ app baseline"');
else say('ok', 'git repository found (remember to commit your changes before building)');
if (exists('.env') && !/^\s*\.env\s*$/m.test(read('.gitignore'))) say('fail', '.env is not git-ignored');
if (!exists('node_modules')) say('warn', 'node_modules is missing', 'Run: npm install');

// ---------- eas.json + .env
section('4. Backend address and Google client id');
let easEnv = {};
try {
  const eas = json('eas.json');
  const profiles = eas.build || {};
  const resolve = (name, seen = []) => {
    const p = profiles[name] || {};
    const parent = p.extends && !seen.includes(p.extends) ? resolve(p.extends, [...seen, name]) : {};
    return { ...parent, ...p, env: { ...(parent.env || {}), ...(p.env || {}) } };
  };
  for (const name of ['development', 'preview', 'production']) {
    if (!profiles[name]) { say('fail', `eas.json has no "${name}" profile`); continue; }
    const env = resolve(name).env; easEnv[name] = env;
    const url = env.EXPO_PUBLIC_API_URL || '';
    if (!url || PLACEHOLDER.test(url)) say('warn', `eas.json "${name}": EXPO_PUBLIC_API_URL is still a placeholder`, name === 'development' ? 'Only used for native settings; the dev client reads .env through Metro. Set it anyway to keep things in sync.' : `Set your deployed https backend address before building the "${name}" profile, e.g. https://resq-api.onrender.com`);
    else if (!/^https:\/\//.test(url) && name !== 'development') say('fail', `eas.json "${name}": backend URL must be https (Android release builds block http): ${url}`);
    else say('ok', `eas.json "${name}": ${url}`);
  }
  const wc = (easEnv.development || {}).EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  if (wc && webClientFromFirebase && wc !== webClientFromFirebase) say('fail', 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID in eas.json differs from the web client in google-services.json', `eas.json:            ${wc}\ngoogle-services.json: ${webClientFromFirebase}\nUse the one from google-services.json (client_type 3).`);
  else if (wc) say('ok', 'Google web client id matches google-services.json');
  else say('warn', 'No EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID in eas.json: the Google button will say "not set up"');
} catch (e) { say('fail', `eas.json cannot be read: ${e.message}`, 'Restore it from the project zip.'); }

if (!exists('.env')) {
  say('fail', '.env is missing', 'Needed for `npm start` (development build). Copy .env.example to .env and set EXPO_PUBLIC_API_URL.');
} else {
  const kv = {}; for (const l of read('.env').split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l); if (m && !l.trim().startsWith('#')) kv[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
  const url = kv.EXPO_PUBLIC_API_URL;
  if (!url || PLACEHOLDER.test(url)) say('fail', '.env: EXPO_PUBLIC_API_URL is not set', 'Set it to your backend address, then restart Metro with --clear.');
  else {
    say('ok', `.env: backend ${url}`);
    const prod = (easEnv.preview || {}).EXPO_PUBLIC_API_URL;
    if (prod && !PLACEHOLDER.test(prod) && prod !== url) say('warn', `.env backend (${url}) differs from eas.json (${prod})`, 'Fine if intentional (for example a local server while developing).');
    if (/^http:\/\//.test(url) && !/^http:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url)) say('warn', 'The backend URL is plain http on a public address', 'Use https.');
  }
}

console.log(`\nSummary: ${n.ok} ok, ${n.warn} warning(s), ${n.fail} failure(s)`);
console.log(n.fail ? 'Fix the [FAIL] lines, then run `npm run doctor` again before building.' : 'No blocking problems found.');
process.exit(n.fail ? 1 : 0);
