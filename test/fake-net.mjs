// Preloaded by test/check.test.mjs (node --import): replaces fetch so a check run touches nothing real.
// FAKE_COVER: the CYYJ cover code to report (SKC, FEW, SCT, BKN, OVC). FAKE_LOG: file to record calls in.
import fs from 'node:fs';

const now = new Date(process.env.CHECK_NOW || Date.now());
const log = (entry) => {
  const f = process.env.FAKE_LOG;
  if (!f) return;
  const all = JSON.parse(fs.readFileSync(f, 'utf8'));
  all.push(entry);
  fs.writeFileSync(f, JSON.stringify(all));
};
const ok = (x) => ({ ok: true, status: 200, headers: new Headers(), json: async () => x, text: async () => JSON.stringify(x) });

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  const body = opts.body ? (() => { try { return JSON.parse(opts.body); } catch { return opts.body; } })() : null;
  log({ url: u, body });
  if (u.includes('aviationweather.gov')) {
    const cover = process.env.FAKE_COVER || 'OVC';
    const clouds = ['SKC', 'CLR'].includes(cover) ? [] : [{ cover }];
    return ok([{ reportTime: new Date(now.getTime() - 10 * 60e3).toISOString(), clouds, rawOb: `METAR CYYJ FAKE ${cover}` }]);
  }
  if (u.includes('/device/state')) return ok({ code: 200, payload: { capabilities: [{ instance: 'powerSwitch', state: { value: 1 } }] } });
  if (u.includes('/device/diy-scenes')) return ok({ code: 200, payload: { capabilities: [] } });
  if (u.includes('/device/scenes')) return ok({ code: 200, payload: { capabilities: [{ type: 'devices.capabilities.dynamic_scene', instance: 'lightScene', parameters: { options: [{ name: 'Christmas Gumdrops', value: { paramId: 1, id: 2 } }] } }] } });
  if (u.includes('openapi.api.govee.com')) return ok({ code: 200, payload: {} });
  if (u.startsWith('https://ntfy.sh')) return ok({});
  throw new Error(`unexpected fetch ${u}`);
};

// No real pauses between Govee calls in tests.
const { _setTiming } = await import('../src/lights.mjs');
_setTiming({ sleep: async () => {} });
