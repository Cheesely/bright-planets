// Patio lights: a Govee H7038 string (45 bulbs). During a sky show each event that is up lights one
// bulb right of the patio pillar in its own colour, and the bulbs left of the pillar glow night blue; on a
// clear night with nothing up the whole string glows night blue (src/colors.mjs).
// Afterwards it goes back to how it was: off if it was off, otherwise her "Christmas Gumdrops" scene
// (LIGHTS_AFTER_SCENE overrides it; scene names match ignoring case, spaces and punctuation). That name is
// looked up among her DIY scenes, then her snapshots, then Govee's built-in scenes; if none has it, the
// lights are turned off rather than left on the show.
// Uses the Govee cloud API's per-bulb colour setting (segmentedColorRgb).
//
// Key: GOVEE_API_KEY (a GitHub Actions secret, never in git). No key = lights skipped, alerts unaffected.
import crypto from 'node:crypto';

const API = 'https://openapi.api.govee.com/router/api/v1';
const SKU = process.env.GOVEE_SKU || 'H7038';
const DEVICE = process.env.GOVEE_DEVICE || '11:60:D7:32:34:39:4C:47';
const TIMEOUT_MS = 8000;
export const AFTER_SCENE = process.env.LIGHTS_AFTER_SCENE || 'Christmas Gumdrops';
const DIY_TYPES = ['devices.capabilities.diy_color_setting', 'devices.capabilities.dynamic_scene'];
let diyType = DIY_TYPES[0];

export const hasKey = () => !!process.env.GOVEE_API_KEY;
const sceneKey = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Govee allows about 10 control calls a minute per device, so control calls are spaced CONTROL_GAP_MS
// apart (a show with every event up is about 10 calls, so it takes about a minute instead of tripping the
// limit). A call that gets 429 (rate limited), a 5xx, times out or can't reach Govee is tried again after
// RETRY_WAITS_MS (or Govee's Retry-After, if longer), then gives up with a clear error. Repeating a call is
// safe: each one sets a colour, power or scene, so a late original and its retry do the same thing.
export const CONTROL_GAP_MS = 6500;
export const RETRY_WAITS_MS = [10e3, 20e3, 40e3];
const MAX_RETRY_AFTER_MS = 60e3;
let sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let now = () => Date.now();
let lastControlAt = -Infinity;
// Tests swap in a fake sleep / clock so nothing really waits.
export function _setTiming({ sleep: s, now: n } = {}) {
  if (s) sleep = s;
  if (n) now = n;
  lastControlAt = -Infinity;
}

class Retryable extends Error {}

async function attempt(path, payload, method = 'POST') {
  let res;
  try {
    res = await fetch(`${API}${path}`, method === 'GET'
      ? { method, headers: { 'Govee-API-Key': process.env.GOVEE_API_KEY }, signal: AbortSignal.timeout(TIMEOUT_MS) }
      : {
        method,
        headers: { 'Content-Type': 'application/json', 'Govee-API-Key': process.env.GOVEE_API_KEY },
        body: JSON.stringify({ requestId: crypto.randomUUID(), payload: { sku: SKU, device: DEVICE, ...payload } }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
  } catch (err) {
    const why = err && (err.name === 'TimeoutError' || err.name === 'AbortError')
      ? `didn't answer within ${TIMEOUT_MS / 1000} s` : `couldn't be reached (${err && err.message})`;
    throw new Retryable(`Govee ${why}`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || (body.code != null && body.code !== 200)) {
    const msg = `Govee ${res.status} ${body.code ?? ''} ${body.msg || body.message || ''}`.replace(/\s+/g, ' ').trim();
    if (res.status === 429 || body.code === 429 || res.status >= 500) {
      const err = new Retryable(msg);
      const ra = Number(res.headers && res.headers.get && res.headers.get('retry-after'));
      if (ra > 0) err.retryAfterMs = Math.min(ra * 1000, MAX_RETRY_AFTER_MS);
      throw err;
    }
    throw new Error(msg);
  }
  return body.payload || body.data || {};
}

async function govee(path, payload, { isControl = false, method = 'POST' } = {}) {
  for (let tries = 1; ; tries++) {
    if (isControl) {
      const wait = lastControlAt + CONTROL_GAP_MS - now();
      if (wait > 0) await sleep(wait);
      lastControlAt = now();
    }
    try {
      return await attempt(path, payload, method);
    } catch (err) {
      if (!(err instanceof Retryable)) throw err;
      if (tries > RETRY_WAITS_MS.length) {
        throw new Error(`${err.message} (gave up after ${tries} tries over about ${Math.round(RETRY_WAITS_MS.reduce((a, b) => a + b, 0) / 1000)} s)`);
      }
      const wait = Math.max(RETRY_WAITS_MS[tries - 1], err.retryAfterMs || 0);
      console.warn(`${err.message}; trying again in ${Math.round(wait / 1000)} s (try ${tries + 1} of ${RETRY_WAITS_MS.length + 1})`);
      await sleep(wait);
    }
  }
}
const control = (capability) => govee('/device/control', { capability }, { isControl: true });

export const BULBS = 45;
const hexInt = (hex) => parseInt(String(hex).replace('#', ''), 16);
export const isHex = (hex) => /^#?[0-9a-f]{6}$/i.test(String(hex).trim());

// Colours bulbs (numbered 1 to 45) in one call.
export async function paint(bulbs, hex) {
  const segment = bulbs.map((b) => b - 1).filter((i) => i >= 0 && i < BULBS);
  if (!segment.length) return;
  return control({ type: 'devices.capabilities.segment_color_setting', instance: 'segmentedColorRgb', value: { segment, rgb: hexInt(hex) } });
}

// Every bulb from `map` ({bulb: hex}): one call per colour. `only` limits it to the bulbs that changed.
export async function paintMap(map, { only } = {}) {
  const byColor = {};
  for (const [b, hex] of Object.entries(map)) if (!only || only.includes(Number(b))) (byColor[hex.toLowerCase()] ||= []).push(Number(b));
  for (const [hex, bulbs] of Object.entries(byColor)) await paint(bulbs, hex);
}

export async function power(on) {
  return control({ type: 'devices.capabilities.on_off', instance: 'powerSwitch', value: on ? 1 : 0 });
}

export async function poweredOn() {
  const { capabilities = [] } = await govee('/device/state', {});
  const p = capabilities.find((c) => c.instance === 'powerSwitch');
  return p && p.state ? p.state.value === 1 : null;
}

// What Govee reports about the lights right now, for noticing that someone changed them by hand.
// Govee doesn't say which scene is playing, so this is power, brightness and colour: turning them
// off, or picking a colour or white, shows up; switching straight to another scene may not.
const WATCHED = ['powerSwitch', 'brightness', 'colorRgb', 'colorTemperatureK', 'lightScene', 'diyScene'];
export async function snapshot() {
  const { capabilities = [] } = await govee('/device/state', {});
  const out = {};
  for (const c of capabilities) if (WATCHED.includes(c.instance)) out[c.instance] = c.state ? c.state.value ?? null : null;
  return out;
}
export function changedByHand(before, now) {
  if (!before) return false;
  if (now.powerSwitch === 0) return true;
  return WATCHED.some((k) => k in before && k in now && JSON.stringify(before[k]) !== JSON.stringify(now[k]));
}

// Where a scene can come from, in the order they're searched: her DIY scenes, her snapshots (saved in the
// Govee app, listed in the device's capabilities) and Govee's built-in scenes for this light.
export const SCENE_KINDS = ['diy', 'snapshot', 'builtin'];
const KIND_LABEL = { diy: 'DIY scenes', snapshot: 'snapshots', builtin: 'built-in scenes' };

async function sceneOptions(kind) {
  if (kind === 'diy') {
    const { capabilities = [] } = await govee('/device/diy-scenes', {});
    const cap = capabilities.find((c) => c.instance === 'diyScene') || capabilities[0];
    if (cap && DIY_TYPES.includes(cap.type)) diyType = cap.type;
    return { type: diyType, instance: 'diyScene', options: (cap && cap.parameters && cap.parameters.options) || [] };
  }
  if (kind === 'builtin') {
    const { capabilities = [] } = await govee('/device/scenes', {});
    const cap = capabilities.find((c) => c.instance === 'lightScene');
    return { type: (cap && cap.type) || 'devices.capabilities.dynamic_scene', instance: 'lightScene', options: (cap && cap.parameters && cap.parameters.options) || [] };
  }
  // Snapshots aren't in a scenes list: they're a capability of the device in /user/devices.
  const devices = await govee('/user/devices', null, { method: 'GET' });
  const dev = (Array.isArray(devices) ? devices : []).find((d) => d.device === DEVICE && (!d.sku || d.sku === SKU));
  const cap = dev && (dev.capabilities || []).find((c) => c.instance === 'snapshot');
  return { type: (cap && cap.type) || 'devices.capabilities.dynamic_scene', instance: 'snapshot', options: (cap && cap.parameters && cap.parameters.options) || [] };
}

// The scene with this name: {id, name, kind, type, instance, value, all, names}, or {id: null, all, names} if
// none has it. `all` is every name found; `names` the same by kind. `kinds` limits where it looks (in that
// order). A source that can't be read is skipped with a warning; if none can be read, it throws.
export async function findScene(name, { kinds = SCENE_KINDS } = {}) {
  const names = {};
  const failed = [];
  let found = null;
  for (const kind of kinds) {
    let src;
    try {
      src = await sceneOptions(kind);
    } catch (err) {
      failed.push(kind);
      console.warn(`couldn't read Govee ${KIND_LABEL[kind]}: ${err.message}`);
      continue;
    }
    names[kind] = src.options.map((o) => o.name);
    const o = src.options.find((x) => sceneKey(x.name) === sceneKey(name));
    if (o) {
      const id = kind === 'diy' ? o.value : `${kind}:${JSON.stringify(o.value)}`;
      found = { id, name: o.name, kind, type: src.type, instance: src.instance, value: o.value };
      break;
    }
  }
  if (!found && failed.length === kinds.length) throw new Error(`couldn't read any Govee scene list to find "${name}"`);
  const all = Object.values(names).flat();
  return found ? { ...found, all, names } : { id: null, all, names };
}

// What findScene found, as one line for the logs.
export function describeNames(names = {}) {
  return SCENE_KINDS.filter((k) => k in names)
    .map((k) => `${KIND_LABEL[k]}: ${names[k].length ? names[k].map((n) => `"${n}"`).join(', ') : 'none'}`).join('; ');
}

// Start a scene from findScene (or a DIY scene id, as before). DIY scenes go with the type Govee lists them
// under, and if refused, the other type once; snapshots and built-in scenes with what Govee listed.
export async function playScene(scene) {
  if (scene && typeof scene === 'object' && scene.kind !== 'diy') {
    return control({ type: scene.type, instance: scene.instance, value: scene.value });
  }
  const id = scene && typeof scene === 'object' ? scene.value : scene;
  const send = (type) => control({ type, instance: 'diyScene', value: id });
  try {
    return await send(diyType);
  } catch (err) {
    if (!/^Govee \d+/.test(err.message) || /\b429\b/.test(err.message)) throw err;
    const other = DIY_TYPES.find((t) => t !== diyType);
    const out = await send(other);
    diyType = other;
    return out;
  }
}

// After a show: off if they were off before; otherwise the after scene (AFTER_SCENE). If no DIY scene,
// snapshot or built-in scene has that name, it says so with every name it found and turns the lights off:
// the show must not stay up, and Govee can't say what was playing before it, so off is the one safe guess.
export async function restoreAfterShow(wasOn) {
  if (wasOn === false) { await power(false); return { did: 'off' }; }
  const sc = await findScene(AFTER_SCENE);
  if (sc.id) { await playScene(sc); return { did: 'scene', scene: sc }; }
  console.warn(`WARNING: no scene called "${AFTER_SCENE}" (looked in ${describeNames(sc.names) || 'nothing readable'}), so the lights are turned off instead of staying on the show. Save it in the Govee app (a snapshot works) or set LIGHTS_AFTER_SCENE to one of these names.`);
  await power(false);
  return { did: 'off-no-scene', names: sc.names };
}
