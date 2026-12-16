// Bright Planets: one real-time sky check. No forecasts.
//
// Each run looks at the sky right now (the Victoria airport observation for cloud cover, astronomy-engine for
// what is up) and decides what the patio string should show:
//   - dark, clear, something up  -> "show": a bulb for each event that is up, night blue left of the pillar
//   - dark, clear, nothing up    -> "glow": the whole string night blue
//   - cloudy, or daylight        -> "gumdrops": the Christmas Gumdrops scene
//   - cloud cover unknown        -> leave the lights alone
// The lights are changed only when that differs from what was last set (state/sent.json), so a planet rising
// adds its bulb, a planet setting drops its bulb, and clouds coming in switch the whole string to Gumdrops.
// An alert goes out when something new becomes visible (a planet rises while it's clear, or the sky clears
// with things up).
//
// Usage: node src/check.mjs [check|lights|dry-run|light-test|govee-check|say]
//   check and lights do the same thing (both names are kept for the runs that call them).
// Env:   NTFY_TOPIC (required to send), NTFY_SERVER (default https://ntfy.sh), ALERT_MODE test|live,
//        CLOUD_MAX percent (default 50), LIGHTS=off to leave the lights alone, GOVEE_API_KEY, STATE_FILE,
//        CHECK_NOW (an ISO time, for trying a check as if it were then).
import fs from 'node:fs';
import path from 'node:path';
import { visibleNow, isDark, compass, heightWords } from './sky.mjs';
import { fetchCloudNow } from './data.mjs';
import * as lights from './lights.mjs';
import * as COLORS from './colors.mjs';

const LT_KEYS = { LT_VENUS: 'venus', LT_MARS: 'mars', LT_JUPITER: 'jupiter', LT_SATURN: 'saturn', LT_MOON: 'full-moon', LT_METEORS: 'meteors', LT_AURORA: 'aurora' };
// A ticked light-test box or a colour means a light test, even if the Command menu was left as it was.
const LT_TICKED = Object.keys(LT_KEYS).some((k) => process.env[k] === 'true') || !!(process.env.LT_COLORS || '').trim();
const CMD = LT_TICKED && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' ? 'light-test' : process.argv[2] || 'check';
const CLOUD_MAX = Number(process.env.CLOUD_MAX || 50);
const LIVE = (process.env.ALERT_MODE || 'live') === 'live';
const TOPIC = process.env.NTFY_TOPIC;
const SERVER = process.env.NTFY_SERVER || 'https://ntfy.sh';
const STATE_FILE = process.env.STATE_FILE || path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'state', 'sent.json');
const LIGHTS_ON = (process.env.LIGHTS || 'on') !== 'off';

async function send({ title, message, priority = 4 }) {
  if (!TOPIC) { console.log(`[no NTFY_TOPIC] ${title}\n${message}\n`); return; }
  const res = await fetch(SERVER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: TOPIC, title, message, priority }),
  });
  if (!res.ok) throw new Error(`ntfy ${res.status}: ${await res.text()}`);
  console.log(`sent: ${title} | ${message}`);
}

// State: what the lights were last set to, and which events the last alert covered.
export function loadState(file = STATE_FILE) {
  let s;
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { s = {}; }
  return { lights: s.lights || null, alerted: s.alerted || { looks: [] } };
}
function saveState(state, file = STATE_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state, null, 2) + '\n');
}

// What the string should show. `cloud` is a percent or null; `dark` a boolean; `visible` from visibleNow.
export function decide({ cloud, dark, visible, cloudMax = CLOUD_MAX }) {
  if (cloud === null || cloud === undefined) return { mode: 'unknown', looks: [], why: 'cloud cover unknown' };
  if (!dark) return { mode: 'gumdrops', looks: [], why: 'daylight' };
  if (cloud >= cloudMax) return { mode: 'gumdrops', looks: [], why: `cloudy (${cloud}%)` };
  const events = visible.filter((e) => COLORS.lookOf(e));
  const looks = [...new Set(events.map(COLORS.lookOf))].sort();
  if (!looks.length) return { mode: 'glow', looks: [], why: `clear (${cloud}%), nothing up` };
  return { mode: 'show', looks, events, why: `clear (${cloud}%), up: ${events.map((e) => e.name).join(', ')}` };
}
export const sameLights = (a, b) => !!a && !!b && a.mode === b.mode && JSON.stringify([...a.looks].sort()) === JSON.stringify([...b.looks].sort());

async function applyLights(want) {
  if (want.mode === 'gumdrops') {
    const r = await lights.gumdrops();
    console.log(r.did === 'scene' ? `lights: "${r.scene.name}"` : 'lights: off (no Gumdrops scene found)');
    return;
  }
  if ((await lights.poweredOn()) === false) await lights.power(true);
  await lights.paintMap(COLORS.showMap(want.looks));
  console.log(`lights: ${want.mode === 'glow' ? 'night blue' : want.looks.map((k) => `${k} bulb ${COLORS.EVENTS[k].bulb}`).join(', ')}`);
}

const listNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
function whereLine(e) {
  const where = e.lookAnywhere ? 'look anywhere overhead' : `look ${heightWords(e.alt)} in the ${compass(e.az)}`;
  return `${e.name}: ${where}${e.note ? ` (${e.note})` : ''}.`;
}

async function realtimeCheck({ dry = false } = {}) {
  const now = new Date(process.env.CHECK_NOW || Date.now());
  const sky = await fetchCloudNow(now);
  const at = sky.at ? sky.at.toISOString().slice(11, 16) + 'Z' : '?';
  console.log(`cloud now: ${sky.cloud ?? 'unknown'}% from ${sky.source} (${at})${sky.raw ? `: ${sky.raw}` : ''}${sky.fallback ? ` [fallback: ${sky.fallback}]` : ''}`);
  const dark = isDark(now);
  const visible = visibleNow(now);
  console.log(`dark: ${dark ? 'yes' : 'no'}; up now: ${visible.map((e) => e.name).join(', ') || 'nothing'}`);
  const want = decide({ cloud: sky.cloud, dark, visible });
  const state = loadState();
  console.log(`want: ${want.mode}${want.looks.length ? ` [${want.looks.join(', ')}]` : ''} (${want.why}); last set: ${state.lights ? `${state.lights.mode}${state.lights.looks.length ? ` [${state.lights.looks.join(', ')}]` : ''}` : 'nothing recorded'}`);
  if (want.mode === 'unknown') { console.log('leaving everything as it is'); return; }

  // Alert when something new is visible in a clear, dark sky.
  const newLooks = want.mode === 'show' ? want.looks.filter((k) => !state.alerted.looks.includes(k)) : [];
  if (newLooks.length) {
    const fresh = want.events.filter((e) => newLooks.includes(COLORS.lookOf(e)));
    const names = fresh.map((e) => e.name);
    const label = dry ? 'TEST (dry run): ' : LIVE ? '' : 'TEST: ';
    const msg = [...want.events.map(whereLine), `Cloud cover ${sky.cloud}% now.`].join(' ');
    if (dry) console.log(`would alert: ${label}${listNames(names)} ${names.length > 1 ? 'are' : 'is'} up and the sky is clear | ${msg}`);
    else await send({ title: `${label}${listNames(names)} ${names.length > 1 ? 'are' : 'is'} up and the sky is clear`, message: msg });
  }
  if (!dry) state.alerted = { looks: want.mode === 'show' ? want.looks : [], at: now.toISOString() };

  if (!LIGHTS_ON) console.log('lights: off (LIGHTS=off)');
  else if (sameLights(state.lights, want)) console.log('lights: already right, no change');
  else if (dry) console.log(`would change the lights to ${want.mode}`);
  else if (!lights.hasKey()) console.log('lights: GOVEE_API_KEY is not set');
  else {
    try {
      await applyLights(want);
      state.lights = { mode: want.mode, looks: want.looks, at: now.toISOString() };
    } catch (e) { console.warn(`lights failed, the next check tries again: ${e.message}`); }
  }
  if (!dry) saveState(state);
}

// Light test: paints the ticked events (none ticked = what's up now, or every event if nothing is) with optional
// colour overrides like "venus=#00ff00, sky=#000820", records it as the current show, and finishes. The next
// check then sets the lights to whatever the real sky calls for.
async function lightTest() {
  if (!lights.hasKey()) { console.log('GOVEE_API_KEY is not set'); process.exitCode = 1; return; }
  let looks = Object.entries(LT_KEYS).filter(([k]) => process.env[k] === 'true').map(([, v]) => v);
  if (!looks.length) {
    looks = [...new Set(visibleNow(new Date()).map(COLORS.lookOf).filter(Boolean))];
    console.log(`nothing ticked, showing what's up now: ${looks.join(', ') || 'none'}`);
    if (!looks.length) looks = Object.keys(COLORS.EVENTS);
  }
  let sky = COLORS.SKY;
  const colors = {};
  for (const part of String(process.env.LT_COLORS || '').split(/[,;\n]+/)) {
    const m = part.trim().match(/^([a-z -]+?)\s*[=:]\s*(#?[0-9a-f]{6})$/i);
    if (!m) { if (part.trim()) console.log(`ignored colour "${part.trim()}" (use name=#rrggbb)`); continue; }
    const name = m[1].toLowerCase().trim().replace(/\s+/g, '-').replace(/^moon$/, 'full-moon');
    const hex = m[2].startsWith('#') ? m[2] : `#${m[2]}`;
    if (name === 'sky') sky = hex; else if (COLORS.EVENTS[name]) colors[name] = hex; else console.log(`ignored colour for unknown "${name}"`);
  }
  if ((await lights.poweredOn()) === false) await lights.power(true);
  await lights.paintMap(COLORS.showMap(looks, { colors, sky }));
  console.log(`light test: sky ${sky}, ${looks.map((k) => `${k} bulb ${COLORS.EVENTS[k].bulb} ${colors[k] || COLORS.EVENTS[k].color}`).join(', ')}`);
  const state = loadState();
  state.lights = { mode: 'show', looks: [...looks].sort(), at: new Date().toISOString(), test: true };
  saveState(state);
  console.log('recorded as the current show; the next check sets the lights to match the real sky');
}

// Read-only: checks the Govee key and the Gumdrops scene. Doesn't change the lights.
async function goveeCheck() {
  if (!lights.hasKey()) { console.log('GOVEE_API_KEY is not set'); process.exitCode = 1; return; }
  const sc = await lights.findScene(lights.AFTER_SCENE);
  console.log(`Govee key works. "${lights.AFTER_SCENE}" ${sc.id ? `found ("${sc.name}", ${sc.kind})` : 'not found, so cloudy or daylight turns the lights off'}.`);
  console.log(`Found ${lights.describeNames(sc.names)}.`);
}

const run = {
  check: () => realtimeCheck(),
  lights: () => realtimeCheck(),
  'dry-run': () => realtimeCheck({ dry: true }),
  'light-test': lightTest,
  'govee-check': goveeCheck,
  say: () => send({ title: 'TEST', message: process.env.SAY_TEXT || 'test' }),
}[CMD];
if (import.meta.url === `file://${process.argv[1]}`) {
  if (!run) { console.error(`unknown command ${CMD}`); process.exit(2); }
  run().catch((e) => { console.error(e); process.exit(1); });
}
