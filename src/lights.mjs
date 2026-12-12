// Patio lights: a Govee H7038 string (45 bulbs). During a sky show the whole string goes
// night-sky blue and each event that is up lights one bulb in its own colour (src/colors.mjs).
// Afterwards it goes back to how it was: off if it was off, otherwise her "slower chase" scene.
// Uses the Govee cloud API's per-bulb colour setting (segmentedColorRgb).
//
// Key: GOVEE_API_KEY (a GitHub Actions secret, never in git). No key = lights skipped, alerts unaffected.
import crypto from 'node:crypto';

const API = 'https://openapi.api.govee.com/router/api/v1';
const SKU = process.env.GOVEE_SKU || 'H7038';
const DEVICE = process.env.GOVEE_DEVICE || '11:60:D7:32:34:39:4C:47';
const TIMEOUT_MS = 8000;
export const AFTER_SCENE = process.env.LIGHTS_AFTER_SCENE || 'slower chase';
const DIY_TYPES = ['devices.capabilities.diy_color_setting', 'devices.capabilities.dynamic_scene'];
let diyType = DIY_TYPES[0];

export const hasKey = () => !!process.env.GOVEE_API_KEY;
const sceneKey = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function govee(path, payload) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Govee-API-Key': process.env.GOVEE_API_KEY },
    body: JSON.stringify({ requestId: crypto.randomUUID(), payload: { sku: SKU, device: DEVICE, ...payload } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || (body.code != null && body.code !== 200)) {
    throw new Error(`Govee ${res.status} ${body.code ?? ''} ${body.msg || body.message || ''}`.trim());
  }
  return body.payload || {};
}
const control = (capability) => govee('/device/control', { capability });

export const BULBS = 45;
const hexInt = (hex) => parseInt(String(hex).replace('#', ''), 16);
export const isHex = (hex) => /^#?[0-9a-f]{6}$/i.test(String(hex).trim());

// Colours bulbs (numbered 1 to 45) in one call.
export async function paint(bulbs, hex) {
  const segment = bulbs.map((b) => b - 1).filter((i) => i >= 0 && i < BULBS);
  if (!segment.length) return;
  return control({ type: 'devices.capabilities.segment_color_setting', instance: 'segmentedColorRgb', value: { segment, rgb: hexInt(hex) } });
}

// The whole string as `sky`, with `lit` ({bulb: hex}) on top: one call for the sky, one per colour.
export async function paintSky(sky, lit, { only } = {}) {
  const all = only || Array.from({ length: BULBS }, (_, i) => i + 1);
  const skyBulbs = all.filter((b) => !lit[b]);
  if (skyBulbs.length) await paint(skyBulbs, sky);
  const byColor = {};
  for (const [b, hex] of Object.entries(lit)) if (all.includes(Number(b))) (byColor[hex.toLowerCase()] ||= []).push(Number(b));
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
