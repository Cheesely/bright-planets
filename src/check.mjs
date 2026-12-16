// Bright Planets: alerts through ntfy when something worth seeing is in the sky over
// Victoria AND the cloud cover is under the limit: the sky right now (Victoria airport observation,
// see fetchCloudNow in src/data.mjs) for "clear now", the hourly forecast for later hours.
//
// Usage: node src/check.mjs [check|dry-run|test-alerts|one|say|lights|light-test|govee-check|stop-selftest]
// Env:   NTFY_TOPIC (required to send), NTFY_SERVER (default https://ntfy.sh),
//        ALERT_MODE test|live (default test: alerts are labelled TEST),
//        CLOUD_MAX percent (default 50), KP_MIN (default 6), STATE_FILE.
import fs from 'node:fs';
import path from 'node:path';
import {
  SITE, darkWindow, nightKey, eventsForWindow, solarEclipseSoon, nextOfEachKind,
  hourMarks, compass, heightWords, localTime, localDay, localDate,
} from './sky.mjs';
import { fetchCloudCover, fetchCloudNow, withCloudNow, fetchKpForecast } from './data.mjs';
import * as lights from './lights.mjs';
import * as COLORS from './colors.mjs';

const HOUR = 3600e3;
// A ticked light-test box or a colour means a light test, even if the Command menu was left as it was.
const LT_TICKED = ['LT_VENUS', 'LT_MARS', 'LT_JUPITER', 'LT_SATURN', 'LT_MOON', 'LT_METEORS', 'LT_AURORA'].some((k) => process.env[k] === 'true') || !!(process.env.LT_COLORS || '').trim();
const CMD = LT_TICKED && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' ? 'light-test' : process.argv[2] || 'check';
const CLOUD_MAX = Number(process.env.CLOUD_MAX || 50);
const KP_MIN = Number(process.env.KP_MIN || 6);
const LIVE = (process.env.ALERT_MODE || 'test') === 'live';
const TOPIC = process.env.NTFY_TOPIC;
const SERVER = process.env.NTFY_SERVER || 'https://ntfy.sh';
const STATE_FILE = process.env.STATE_FILE || path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'state', 'sent.json');
const LIGHTS_ON = (process.env.LIGHTS || 'on') !== 'off';
const SHOW_LEAD_MIN = 20; // patio lights aim to start this long before the best time
const LOOKAHEAD_H = 9; // solar eclipse: alert when the clear peak is within this many hours


// The "Stop lights" button posts the show's id to this second ntfy topic, and the light check reads
// it back. Nothing secret goes in the notification: the worst anyone who knows the topic can do is
// stop a light show.
const STOP_TOPIC = process.env.NTFY_STOP_TOPIC || (TOPIC ? `${TOPIC}-stop` : null);
function stopButton(id, clear = false) {
  if (!STOP_TOPIC) return [];
  return [{ action: 'http', label: 'Stop lights', url: `${SERVER}/${STOP_TOPIC}`, method: 'POST', body: id, clear }];
}

async function send({ title, message, priority = 4, actions }) {
  if (!TOPIC) { console.log(`[no NTFY_TOPIC] ${title}\n${message}\n`); return; }
  const res = await fetch(SERVER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: TOPIC, title, message, priority, ...(actions && actions.length ? { actions } : {}) }),
  });
  if (!res.ok) throw new Error(`ntfy ${res.status}: ${await res.text()}`);
  console.log(`sent: ${title} | ${message}`);
}

function aurora(win, kp) {
  const blocks = kp.filter((b) => b.kp >= KP_MIN && b.end > win.start && b.start < win.end && b.observed !== 'observed');
  if (!blocks.length) return null;
  const maxKp = Math.max(...blocks.map((b) => b.kp));
  const samples = hourMarks(win.start, win.end)
    .filter((t) => blocks.some((b) => t >= b.start && t < b.end))
    .map((t) => ({ t, alt: 15, az: 0 }));
  if (!samples.length) return null;
  return {
    id: 'aurora', kind: 'aurora', name: 'Northern lights', title: 'Northern lights possible tonight', samples, lookNorth: true,
    note: `The space weather forecast shows Kp ${maxKp.toFixed(1)}, strong enough to reach Victoria. Get away from city lights; a phone camera picks up more colour than your eyes.`,
  };
}

// Attach cloud cover and pick the best clear time. Returns null if never clear.
function withClouds(ev, cloud, now, lookahead) {
  const rows = ev.samples
    .filter((s) => s.t.getTime() >= now.getTime() - 30 * 60e3)
    .map((s) => ({ ...s, cloud: cloud(s.t) }));
  const clear = rows.filter((s) => s.cloud !== null && s.cloud < CLOUD_MAX);
  if (!clear.length) return { ...ev, rows, clear: false };
  if (lookahead && !clear.some((s) => s.t.getTime() <= now.getTime() + lookahead * HOUR)) return { ...ev, rows, clear: false, later: true };
  const best = ev.bestBy === 'first' ? clear[0] : clear.reduce((a, b) => (b.alt > a.alt ? b : a));
  // Run of consecutive clear hours around the best time.
  const i = rows.indexOf(best);
  let a = i, b = i;
  while (a > 0 && rows[a - 1].cloud !== null && rows[a - 1].cloud < CLOUD_MAX) a--;
  while (b < rows.length - 1 && rows[b + 1].cloud !== null && rows[b + 1].cloud < CLOUD_MAX) b++;
  return { ...ev, rows, clear: true, best, window: [rows[a].t, new Date(rows[b].t.getTime() + HOUR)] };
}

function format(ev, { label = '' } = {}) {
  const { best } = ev;
  let where;
  if (ev.lookAnywhere) where = `Best around ${localTime(best.t)}.`;
  else if (ev.lookNorth) where = `Look low to the north, best around ${localTime(best.t)}.`;
  else where = `Look ${heightWords(best.alt)} in the ${compass(best.az)} around ${localTime(best.t)}.`;
  const clouds = best.cloud === null || best.cloud === undefined
    ? 'The cloud forecast for that time isn\'t out yet.'
    : `Cloud cover ${Math.round(best.cloud)}% then` + (ev.window ? `, with good viewing from ${localTime(ev.window[0])} to ${localTime(ev.window[1])}.` : '.');
  return {
    title: `${label}${ev.title}`,
    message: [where, clouds, ev.note].filter(Boolean).join(' '),
  };
}

function loadState() {
  let s;
  try { s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { s = {}; }
  return { sent: {}, shows: [], ...s };
}
function saveState(state) {
  const cutoff = Date.now() - 14 * 24 * HOUR;
  for (const [k, v] of Object.entries(state.sent)) if (new Date(v).getTime() < cutoff) delete state.sent[k];
  state.shows = state.shows.filter((sh) => new Date(sh.best).getTime() > Date.now() - 2 * 24 * HOUR);
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
}

function logSky(sky) {
  const at = sky.at ? sky.at.toISOString().slice(11, 16) + 'Z' : '?';
  console.log(`sky now: cloud ${sky.cloud ?? 'n/a'}% from ${sky.source} (${at})${sky.raw ? `: ${sky.raw}` : ''}${sky.fallback ? ` [fallback: ${sky.fallback}]` : ''}`);
}

async function gather(now) {
  const win = darkWindow(now);
  const night = nightKey(win);
  const [forecast, kp] = await Promise.all([
    fetchCloudCover(),
    fetchKpForecast().catch((e) => { console.warn(`aurora forecast unavailable: ${e.message}`); return []; }),
  ]);
  const sky = await fetchCloudNow(now, forecast);
  logSky(sky);
  const cloud = withCloudNow(forecast, sky, now);
  const events = eventsForWindow(win).map((e) => ({ ...e, key: `${night}|${e.id}` }));
  const au = aurora(win, kp);
  if (au) events.push({ ...au, key: `${night}|aurora` });
  const se = solarEclipseSoon(now, 24);
  if (se) events.push({ ...se, key: `${se.key}|solar-eclipse` });
  return { win, night, cloud, kp, events };
}

// Every hourly check sends an alert when something is at least 10 degrees up in a dark, clear sky.
// The alert names what is up and what comes up later in this part of the night (the evening and
// night, or the morning from 4 AM until it gets light), and lights its bulbs on the patio string.
// There is no limit on repeats yet: each check that finds something up sends again.
const MORNING_FROM = 4; // local hour the morning part starts
const partOf = (t) => {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: SITE.tz, hour: 'numeric', hourCycle: 'h23' }).format(t));
  return h >= MORNING_FROM && h < 12 ? 'morning' : 'night';
};
const listNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

function upLine(r) {
  const { best } = r;
  let where;
  if (r.lookAnywhere) where = 'look anywhere overhead';
  else if (r.lookNorth) where = 'look low to the north';
  else where = `look ${heightWords(best.alt)} in the ${compass(best.az)}`;
  return `${r.name}: ${where}, clear until about ${localTime(r.window[1])}.`;
}

async function check({ dry }) {
  const now = new Date(process.env.CHECK_NOW || Date.now());
  const { win, night, cloud, events } = await gather(now);
  const part = partOf(now);
  const alertKey = `${night}|${part}`;
  console.log(`night ${night}, ${part}: dark ${win.start.toISOString()} to ${win.end.toISOString()}, ${events.length} candidate event(s)`);
  const state = loadState();
  const label = dry ? 'TEST (dry run): ' : LIVE ? '' : 'TEST: ';
  const lines = [];
  let sent = 0;

  // A solar eclipse is a daytime event: its own alert, once, when the peak is clear within the lookahead.
  for (const ev of events.filter((e) => e.kind === 'eclipse' && e.id === 'solar-eclipse')) {
    const r = withClouds(ev, cloud, now, dry ? null : LOOKAHEAD_H);
    if (!r.clear) { lines.push(`${ev.name}: ${r.later ? 'clear later' : 'too cloudy'}`); continue; }
    await send(format(r, { label }));
    sent++;
    if (!dry) state.sent[ev.key] = now.toISOString();
  }

  // Night-sky events, limited to the part of the night we are in.
  const upNow = [], later = [];
  for (const ev of events.filter((e) => !(e.kind === 'eclipse' && e.id === 'solar-eclipse'))) {
    const samples = ev.samples.filter((x) => partOf(x.t) === part);
    if (!samples.length) continue;
    const r = withClouds({ ...ev, samples }, cloud, now, null);
    const clearNow = r.rows.some((x) => Math.abs(x.t.getTime() - now.getTime()) <= 30 * 60e3 && x.cloud !== null && x.cloud < CLOUD_MAX);
    console.log(`  ${ev.key} (${part}): ${clearNow ? 'up and clear now' : r.clear ? 'clear later' : 'cloudy or not up'}`);
    if (clearNow) {
      const nowRow = r.rows.find((x) => Math.abs(x.t.getTime() - now.getTime()) <= 30 * 60e3);
      upNow.push(withClouds({ ...ev, samples, bestBy: 'first' }, cloud, nowRow.t, null));
    } else if (r.clear) later.push(r);
    lines.push(`${ev.name}: ${clearNow ? 'up and clear now' : r.clear ? `clear from ${localTime(r.window[0])}` : 'cloudy or not up'}`);
  }

  for (const r of [...upNow, ...later]) if (r.window[1] > win.end) r.window = [r.window[0], win.end];
  if (upNow.length) {
    const names = upNow.map((r) => r.name);
    const title = `${label}${listNames(names)} ${names.length > 1 ? 'are' : 'is'} up and the sky is clear`;
    const msg = upNow.map(upLine);
    if (later.length) msg.push(`Later: ${later.map((r) => `${r.name} from ${localTime(r.window[0])}`).join(', ')}.`);
    for (const r of [...upNow, ...later]) if (r.kind !== 'planet' && r.note) msg.push(r.note);
    let shows = [];
    if (!dry && LIGHTS_ON) {
      shows = [...upNow, ...later].map((r) => planShow(state, r, r.best.t, r.window, alertKey, now)).filter(Boolean);
      // A new alert brings the lights back, even if Stop lights was tapped or they were changed by hand earlier tonight.
      if (shows.length && state.glowOff === night) delete state.glowOff;
    }
    await send({ title, message: msg.join(' '), actions: shows.length ? stopButton(alertKey) : undefined });
    sent++;
    if (!dry) state.sent[alertKey] = now.toISOString(); // last alert for this part, for the record only
  }

  if (!dry) saveState(state);
  if (dry) {
    await send({
      title: 'TEST (dry run): summary',
      message: `Checked the ${part} of ${localDay(win.start)}, dark from ${localTime(win.start)} to ${localTime(win.end)}. ` +
        (lines.length ? lines.join('. ') + '.' : 'Nothing worth an alert.') + ` Cloud limit ${CLOUD_MAX}%.`,
    });
  }
  console.log(`done, ${sent} alert(s) sent`);
  return sent;
}

// Each alerted event gets a bulb on the patio string while it is up: from the start of its clear
// viewing window to the end (it sets, the sky gets light, or clouds are forecast to come back).
// Events with no colour in src/colors.mjs get no bulb. Every alert updates the window with the
// latest cloud forecast and turns the bulb back on if it was stopped, dismissed or had ended.
const lookOf = (ev) => (COLORS.EVENTS[ev.id] ? ev.id : COLORS.EVENTS[ev.kind] ? ev.kind : null);
function planShow(state, ev, best, window, group, alerted) {
  const look = lookOf(ev);
  if (!look) return null;
  const id = group ? `${group}|${ev.id}` : ev.key;
  const start = window ? window[0] : new Date(best.getTime() - SHOW_LEAD_MIN * 60e3);
  const until = new Date(Math.max(best.getTime() + 30 * 60e3, window ? window[1].getTime() : 0));
  const same = state.shows.find((sh) => sh.id === id);
  if (same) {
    const reopened = !OPEN.includes(same.status);
    if (reopened) { same.status = 'planned'; same.start = start.toISOString(); }
    Object.assign(same, { look, best: best.toISOString(), until: until.toISOString(), alerted: alerted.toISOString() });
    console.log(`  lights ${reopened ? 'back on' : 'still planned'} for ${ev.name}: bulb ${COLORS.EVENTS[look].bulb} until ${localTime(until)}`);
    return same;
  }
  const show = { id, ...(group ? { group } : {}), event: ev.name, look, start: start.toISOString(), best: best.toISOString(), until: until.toISOString(), alerted: alerted.toISOString(), status: 'planned' };
  state.shows.push(show);
  console.log(`  lights planned for ${ev.name}: bulb ${COLORS.EVENTS[look].bulb} from ${localTime(start)} to ${localTime(until)}`);
  return show;
}

// "Stop lights" taps from the stop topic's last 12 hours: a Map of id -> time of the latest tap (ms).
// A tap only counts against a show or display that started before it, so a tap from earlier in the
// night doesn't stop the lights that a later alert turned back on.
async function stopRequests() {
  if (!STOP_TOPIC) return new Map();
  const res = await fetch(`${SERVER}/${STOP_TOPIC}/json?poll=1&since=12h`);
  if (!res.ok) throw new Error(`ntfy poll ${res.status}`);
  const ids = new Map();
  for (const line of (await res.text()).split('\n')) {
    try {
      const m = JSON.parse(line);
      if (m.event !== 'message' || !m.message) continue;
      const id = m.message.trim(), t = (m.time || 0) * 1000;
      if (!ids.has(id) || t > ids.get(id)) ids.set(id, t);
    } catch {}
  }
  return ids;
}
const tappedAfter = (stops, id, since) => !!id && stops.has(id) && stops.get(id) >= (since ? new Date(since).getTime() : 0);

// Runs every 30 minutes through the dark hours. Lights a bulb for each event that is up now (the rest
// right of the pillar dark, left of it night blue), adds and drops bulbs as windows start and end, and puts the lights
// back when nothing is up. "Stop lights" on an alert drops the events it named; on the "Patio lights
// on" notice it ends the show and the night-blue glow. Changing the lights by hand does the same and
// leaves the change alone. Either way the next hourly alert turns the bulbs back on. Never sends an alert.
//
// `alerted`: the check just sent an alert. Then every bulb is painted again, even if the last show
// looks unchanged: the string is shared (the BudgetPlus fridge Christmas lights, task lights and the
// Govee app paint the same bulbs), and Govee's state doesn't report per-bulb colours, so a repaint by
// something else can't be noticed. An alert also wins over a change by hand.
const OPEN = ['planned', 'active', 'playing'];
async function lightsTick({ alerted = false } = {}) {
  const state = loadState();
  const now = new Date(process.env.CHECK_NOW || Date.now()).getTime();
  const d = state.display || { on: false };
  const before = JSON.stringify(state);
  const tonight = (sh) => new Date(sh.start || sh.best).getTime() < now + 12 * HOUR;
  const startOf = (sh) => new Date(sh.start || new Date(sh.best).getTime() - (SHOW_LEAD_MIN + 25) * 60e3).getTime();
  const open = () => state.shows.filter((sh) => OPEN.includes(sh.status));

  // Stop lights taps
  if (open().length || d.on) {
    const stops = await stopRequests().catch((e) => { console.warn(`could not read Stop lights taps: ${e.message}`); return new Set(); });
    if (d.on && tappedAfter(stops, d.id, d.since)) {
      for (const sh of open()) if (tonight(sh)) sh.status = 'stopped';
      state.glowOff = String(d.id).replace(/^night-/, '');
      console.log('lights: show stopped for the night from the notice');
    }
    for (const sh of open()) if (tappedAfter(stops, sh.id, sh.alerted) || tappedAfter(stops, sh.group, sh.alerted)) {
      sh.status = 'stopped';
      if (tappedAfter(stops, sh.group, sh.alerted)) state.glowOff = sh.group.split('|')[0]; // Stop on an alert also ends the night-blue glow
      console.log(`lights: ${sh.event} stopped from its alert`);
    }
  }

  // Changed by hand: the show ends for the night and the lights stay as they are (unless an alert was just sent).
  if (!alerted && d.on && d.snapshot && lights.hasKey()) {
    const nowState = await lights.snapshot().catch(() => null);
    if (nowState && lights.changedByHand(d.snapshot, nowState)) {
      for (const sh of open()) if (tonight(sh)) sh.status = 'dismissed';
      state.glowOff = String(d.id || '').replace(/^night-/, '');
      state.display = { on: false };
      console.log('lights: show dismissed, the lights were changed by hand');
      saveState(state);
      return;
    }
  }

  // Which events are up now
  for (const sh of open()) {
    if (sh.status === 'playing') sh.status = 'active';
    if (sh.status === 'planned' && !sh.look) sh.look = COLORS.EVENTS[String(sh.event).toLowerCase().replace(/[^a-z0-9]+/g, '-')] ? String(sh.event).toLowerCase().replace(/[^a-z0-9]+/g, '-') : null;
    if (!sh.look) { sh.status = 'skipped'; continue; }
    if (now >= new Date(sh.until).getTime()) sh.status = sh.status === 'active' ? 'done' : 'missed';
    else if (now >= startOf(sh)) sh.status = 'active';
  }
  const up = state.shows.filter((sh) => sh.status === 'active');
  const lit = {};
  for (const sh of up) lit[COLORS.EVENTS[sh.look].bulb] = COLORS.EVENTS[sh.look].color;

  // A clear, dark night with nothing up glows night blue, unless she stopped or changed the lights tonight.
  const win = darkWindow(new Date(now));
  const night = nightKey(win);
  let glow = false;
  if (LIGHTS_ON && !up.length && now >= win.start.getTime() && now < win.end.getTime() && state.glowOff !== night) {
    const forecast = await fetchCloudCover().catch((e) => { console.warn(`cloud forecast unavailable: ${e.message}`); return () => null; });
    const sky = await fetchCloudNow(new Date(now), forecast);
    logSky(sky);
    const c = sky.cloud;
    glow = c !== null && c < CLOUD_MAX;
    console.log(`lights: nothing up, cloud now ${c ?? 'n/a'}%, ${glow ? 'clear, night blue' : 'not clear'}`);
  }
  const show = up.length > 0 || glow;
  const map = COLORS.layout(lit);
  let drawn = false;

  if (!lights.hasKey()) {
    if (show) console.log('lights waiting: GOVEE_API_KEY is not set');
  } else {
    try {
      // An event with a Govee scene in colors.mjs (meteors, northern lights) plays that scene while it is
      // up, if she has made it in the Govee app; otherwise it gets its bulb like the rest.
      let scene = null;
      const withScene = up.map((sh) => COLORS.EVENTS[sh.look]).find((e) => e.scene);
      if (withScene) { const sc = await lights.findScene(withScene.scene, { kinds: ['diy'] }); if (sc.id) scene = sc; }
      const sceneId = scene && scene.id;
      const mode = sceneId ? `scene:${sceneId}` : 'sky';
      const draw = async (prev) => {
        if (scene) return lights.playScene(scene);
        if (prev && prev.mode === 'sky' && prev.map) {
          const changed = Object.keys(map).map(Number).filter((b) => map[b] !== prev.map[b]);
          return lights.paintMap(map, { only: changed });
        }
        return lights.paintMap(map);
      };
      const settle = () => new Promise((r) => setTimeout(r, 8000)); // let Govee catch up before reading the state back
      if (!show && d.on) {
        await restore(d.wasOn);
        state.display = { on: false };
        console.log('lights: nothing up and not clear, back to normal');
      } else if (show && !d.on) {
        const wasOn = await lights.poweredOn();
        if (wasOn === false) await lights.power(true);
        await draw(null);
        await settle();
        const id = `night-${night}`;
        state.display = { on: true, id, since: new Date(now).toISOString(), wasOn, mode, map, snapshot: await lights.snapshot().catch(() => null) };
        console.log(`lights: on for ${up.length ? up.map((sh) => sh.event).join(', ') : 'a clear sky'}${sceneId ? ` (scene "${withScene.scene}")` : ''}`);
        if (state.noticed !== night && alerted) state.noticed = night; // the alert just sent has its own Stop lights
        if (state.noticed !== night) {
          state.noticed = night;
          await send({
            title: 'Patio lights on',
            message: up.length
              ? `${up.map((sh) => `${sh.event} is bulb ${COLORS.EVENTS[sh.look].bulb}`).join(', ')}. The show runs while something is up.`
              : 'The sky is clear, so the lights are night blue until clouds come in or it gets light.',
            priority: 3,
            actions: stopButton(id, true),
          }).catch((e) => console.warn(`lights notice not sent: ${e.message}`));
        }
      } else if (show && alerted) {
        // Repaint everything: the record says the show is up, but the bulbs may have been painted over since.
        if ((await lights.poweredOn()) === false) await lights.power(true);
        await draw(null);
        await settle();
        state.display = { ...d, mode, map, snapshot: await lights.snapshot().catch(() => d.snapshot) };
        drawn = true;
        console.log(`lights: painted again for ${up.length ? up.map((sh) => sh.event).join(', ') : 'a clear sky'} with the alert`);
      } else if (show && (mode !== d.mode || (mode === 'sky' && JSON.stringify(map) !== JSON.stringify(d.map)))) {
        await draw(d.mode === mode ? d : null);
        await settle();
        state.display = { ...d, mode, map, snapshot: await lights.snapshot().catch(() => d.snapshot) };
        console.log(`lights: now showing ${up.length ? up.map((sh) => sh.event).join(', ') : 'a clear sky'}`);
      }
    } catch (e) { console.warn(`lights failed, will retry next check: ${e.message}`); }
  }
  if (JSON.stringify(state) !== before) saveState(state);
  else if (!drawn) console.log('lights: nothing due');
}

async function restore(wasOn) {
  const r = await lights.restoreAfterShow(wasOn);
  if (r.did === 'scene') console.log(`lights: back to the "${r.scene.name}" ${r.scene.kind === 'diy' ? 'DIY scene' : r.scene.kind === 'snapshot' ? 'snapshot' : 'built-in scene'}`);
  return r;
}

// Read-only: checks the Govee key and the after-show scene. Doesn't change the lights.
async function goveeCheck() {
  if (!lights.hasKey()) { console.log('GOVEE_API_KEY is not set'); process.exitCode = 1; return; }
  const sc = await lights.findScene(lights.AFTER_SCENE);
  console.log(`Govee key works. "${lights.AFTER_SCENE}" ${sc.id ? `found (${sc.kind === 'diy' ? 'DIY scene' : sc.kind === 'snapshot' ? 'snapshot' : 'built-in scene'} "${sc.name}")` : 'not found, so the lights are turned off after a show'}.`);
  console.log(`Found ${lights.describeNames(sc.names)}.`);
}


async function testAlerts() {
  const now = new Date();
  const [cloud, kp] = await Promise.all([fetchCloudCover().catch(() => () => null), fetchKpForecast().catch(() => [])]);
  const next = nextOfEachKind(now);
  const order = ['planet', 'moon', 'meteors', 'aurora', 'eclipse'];
  for (const kind of order) {
    let ev = next[kind];
    if (kind === 'aurora') {
      const win = darkWindow(now);
      const maxKp = kp.length ? Math.max(...kp.filter((b) => b.end > now).map((b) => b.kp)) : null;
      ev = {
        id: 'aurora', kind: 'aurora', name: 'Northern lights', title: 'Northern lights possible tonight', lookNorth: true,
        samples: [{ t: new Date(win.start.getTime() + 4 * HOUR), alt: 15, az: 0 }], night: nightKey(win),
        note: `Sample only: the real alert needs a forecast of Kp ${KP_MIN} or more, and today's highest forecast is ${maxKp === null ? 'unavailable' : `Kp ${maxKp.toFixed(1)}`}.`,
      };
    }
    if (!ev) continue;
    const best = ev.samples.reduce((a, b) => (ev.bestBy === 'first' ? a : b.alt > a.alt ? b : a));
    const c = cloud(best.t);
    const r = { ...ev, best: { ...best, cloud: c } };
    const f = format(r, { label: 'TEST: ' });
    const when = kind === 'aurora' ? '' : `Sample of a real upcoming event (night of ${localDay(new Date(ev.night + 'T20:00:00Z'), true)}). `;
    await send({ ...f, message: when + f.message });
  }
}

// One event for tonight, worded exactly like a real alert, labelled TEST.
async function one(id) {
  const now = new Date();
  const { night, cloud, events } = await gather(now);
  const ev = events.find((e) => e.id === id);
  if (!ev) { console.log(`${id} isn't up on the night of ${night}`); return; }
  const r = withClouds(ev, cloud, now, null);
  if (!r.clear) { console.log(`${id} is too cloudy on the night of ${night}; sending anyway for the test`); }
  const best = r.best || r.rows.reduce((a, b) => (b.alt > a.alt ? b : a));
  await send(format({ ...r, best }, { label: 'TEST: ' }));
}

// Light test, started by hand from Actions: shows the sky look with the chosen events (the Run
// workflow checkboxes; none ticked = tonight's events), with optional colour overrides like
// "venus=#00ff00, sky=#000820". Sends a TEST notice with Stop lights and waits up to 10 minutes,
// checking for the tap every 10 seconds, then puts the lights back.
const TEST_PICKS = { LT_VENUS: ['venus'], LT_MARS: ['mars'], LT_JUPITER: ['jupiter'], LT_SATURN: ['saturn'], LT_MOON: ['full-moon'], LT_METEORS: ['meteors'], LT_AURORA: ['aurora'] };
async function lightTest() {
  if (!lights.hasKey()) { console.log('GOVEE_API_KEY is not set'); process.exitCode = 1; return; }
  let looks = Object.entries(TEST_PICKS).filter(([k]) => process.env[k] === 'true').flatMap(([, v]) => v);
  if (!looks.length) {
    looks = [...new Set(eventsForWindow(darkWindow(new Date())).map(lookOf).filter(Boolean))];
    console.log(`nothing ticked, showing tonight's events: ${looks.join(', ') || 'none'}`);
    if (!looks.length) looks = Object.keys(COLORS.EVENTS);
  }
  let sky = COLORS.SKY;
  const colors = Object.fromEntries(Object.entries(COLORS.EVENTS).map(([k, v]) => [k, v.color]));
  for (const part of String(process.env.LT_COLORS || '').split(/[,;\n]+/)) {
    const m = part.trim().match(/^([a-z -]+?)\s*[=:]\s*(#?[0-9a-f]{6})$/i);
    if (!m) { if (part.trim()) console.log(`ignored colour "${part.trim()}" (use name=#rrggbb)`); continue; }
    const name = m[1].toLowerCase().trim().replace(/\s+/g, '-').replace(/^moon$/, 'full-moon');
    const hex = m[2].startsWith('#') ? m[2] : `#${m[2]}`;
    if (name === 'sky') sky = hex; else if (colors[name]) colors[name] = hex; else console.log(`ignored colour for unknown "${name}"`);
  }
  const lit = {};
  for (const k of looks) lit[COLORS.EVENTS[k].bulb] = colors[k];
  let list = looks.map((k) => `${k} bulb ${COLORS.EVENTS[k].bulb} ${colors[k]}`).join(', ');
  const withScene = looks.map((k) => COLORS.EVENTS[k]).find((e) => e.scene);
  const sc = withScene ? await lights.findScene(withScene.scene, { kinds: ['diy'] }) : {};
  if (withScene) list += sc.id ? `. Playing your "${withScene.scene}" scene, which replaces the bulbs while it is up` : `. No Govee scene called "${withScene.scene}" yet, so it shows as a plain bulb`;
  const id = `test-${Date.now()}`;
  const wasOn = await lights.poweredOn();
  if (wasOn === false) await lights.power(true);
  if (sc.id) await lights.playScene(sc); else await lights.paintMap(COLORS.layout(lit, { sky }));
  console.log(`showing sky ${sky} with ${list}`);
  await send({
    title: 'TEST: Patio lights on',
    message: `Sky ${sky}. ${list}. Tap Stop lights to put the lights back; they go back by themselves in 10 minutes.`,
    priority: 4,
    actions: stopButton(id, true),
  });
  const end = Date.now() + 10 * 60e3;
  let tapped = false;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 10e3));
    if ((await stopRequests().catch(() => new Set())).has(id)) { tapped = true; break; }
  }
  await restore(wasOn);
  console.log(tapped ? 'Stop lights tapped: lights back to normal' : 'no tap within 10 minutes: lights back to normal');
}

async function stopSelfTest() {
  const id = `selftest-${Date.now()}`;
  const res = await fetch(`${SERVER}/${STOP_TOPIC}`, { method: 'POST', body: id });
  if (!res.ok) throw new Error(`ntfy ${res.status}`);
  await new Promise((r) => setTimeout(r, 3000));
  const ok = (await stopRequests()).has(id);
  console.log(`stop topic round trip: ${ok ? 'works' : 'FAILED'}`);
  if (!ok) process.exitCode = 1;
}

const run = { 'light-test': lightTest, 'govee-check': goveeCheck, 'stop-selftest': stopSelfTest, lights: lightsTick, say: () => send({ title: 'TEST', message: process.env.SAY_TEXT || 'test' }), one: () => one(process.argv[3] || 'venus'), check: async () => {
  // The check turns the lights on itself, so they don't wait for the separate light schedule.
  const sent = await check({ dry: false });
  if (LIGHTS_ON) await lightsTick({ alerted: sent > 0 });
}, 'dry-run': () => check({ dry: true }), 'test-alerts': testAlerts }[CMD];
if (!run) { console.error(`unknown command ${CMD}`); process.exit(2); }
run().catch((e) => { console.error(e); process.exit(1); });
