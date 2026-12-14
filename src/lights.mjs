// Patio lights: a Govee H7038 string (45 bulbs). During a sky show each event that is up lights one
// bulb right of the patio pillar in its own colour, and the bulbs left of the pillar glow night blue; on a
// clear night with nothing up the whole string glows night blue (src/colors.mjs).
// Afterwards it goes back to how it was: off if it was off, otherwise her "Christmas Gumdrops" scene
// (LIGHTS_AFTER_SCENE overrides it; scene names match ignoring case, spaces and punctuation).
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

async function attempt(path, payload) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method: 'POST',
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
  return body.payload || {};
}

async function govee(path, payload, { isControl = false } = {}) {
  for (let tries = 1; ; tries++) {
    if (isControl) {
      const wait = lastControlAt + CONTROL_GAP_MS - now();
      if (wait > 0) await sleep(wait);
      lastControlAt = now();
    }
    try {
      return await attempt(path, payload);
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

// Her DIY scene with this name, as {id, name}, or null if she hasn't made it.
export async function findScene(name) {
  const { capabilities = [] } = await govee('/device/diy-scenes', {});
  const cap = capabilities.find((c) => c.instance === 'diyScene') || capabilities[0];
  if (cap && DIY_TYPES.includes(cap.type)) diyType = cap.type;
  const options = (cap && cap.parameters && cap.parameters.options) || [];
  const found = options.find((o) => sceneKey(o.name) === sceneKey(name));
  return found ? { id: found.value, name: found.name, all: options.map((o) => o.name) } : { id: null, all: options.map((o) => o.name) };
}

// Start a DIY scene by id, with the type Govee lists it under; if refused, the other type once.
export async function playScene(id) {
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
