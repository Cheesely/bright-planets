// Finding and playing the after-show scene. fetch is faked (a fake Govee keyed by path) and the sleep /
// clock are swapped for fakes, so these tests never reach the real lights and never really wait.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.GOVEE_API_KEY = 'fake';
delete process.env.LIGHTS_AFTER_SCENE;
const lights = await import('../src/lights.mjs');
const DEVICE = '11:60:D7:32:34:39:4C:47';

const DYN = 'devices.capabilities.dynamic_scene';
const diyList = (opts) => ({ capabilities: [{ type: 'devices.capabilities.diy_color_setting', instance: 'diyScene', parameters: { dataType: 'ENUM', options: opts } }] });
const builtinList = (opts) => ({ capabilities: [{ type: DYN, instance: 'lightScene', parameters: { dataType: 'ENUM', options: opts } }] });
const devices = (snaps) => [
  { sku: 'H6008', device: 'AA:BB', capabilities: [{ type: DYN, instance: 'snapshot', parameters: { options: [{ name: 'Christmas Gumdrops', value: 1 }] } }] },
  { sku: 'H7038', device: DEVICE, capabilities: [{ type: 'devices.capabilities.on_off', instance: 'powerSwitch' }, { type: DYN, instance: 'snapshot', parameters: { dataType: 'ENUM', options: snaps } }] },
];

// answers: { diy, builtin, snapshots } (arrays of {name, value}), or 'error' to make that list fail.
function setup({ diy = [], builtin = [], snapshots = [] } = {}) {
  const calls = [];
  lights._setTiming({ sleep: async () => {}, now: () => 0 });
  globalThis.fetch = async (url, opts) => {
    const path = url.replace(/^.*\/router\/api\/v1/, '');
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ path, method: opts.method, body });
    const fail = { ok: false, status: 400, headers: new Headers(), json: async () => ({ code: 400, msg: 'nope' }) };
    const ok = (x) => ({ ok: true, status: 200, headers: new Headers(), json: async () => x });
    if (path === '/device/diy-scenes') return diy === 'error' ? fail : ok({ code: 200, payload: diyList(diy) });
    if (path === '/device/scenes') return builtin === 'error' ? fail : ok({ code: 200, payload: builtinList(builtin) });
    if (path === '/user/devices') return snapshots === 'error' ? fail : ok({ code: 200, message: 'success', data: devices(snapshots) });
    return ok({ code: 200, payload: {} });
  };
  const controls = () => calls.filter((c) => c.path === '/device/control').map((c) => c.body.payload.capability);
  return { calls, controls };
}
const quiet = async (fn) => {
  const warnings = [];
  const w = console.warn;
  console.warn = (...a) => warnings.push(a.join(' '));
  try { return { result: await fn(), warnings }; } finally { console.warn = w; }
};

test('the after scene defaults to Christmas Gumdrops', () => {
  assert.equal(lights.AFTER_SCENE, 'Christmas Gumdrops');
});

test('a built-in scene is found (ignoring case, spaces and punctuation) and played as a lightScene', async () => {
  const gum = { paramId: 4321, id: 8765 };
  const { controls, calls } = setup({ diy: [{ name: 'slower chase', value: 11 }], builtin: [{ name: 'Aurora', value: { paramId: 1, id: 2 } }, { name: 'christmas-gumdrops!', value: gum }] });
  const r = await lights.restoreAfterShow(true);
  assert.equal(r.did, 'scene');
  assert.equal(r.scene.kind, 'builtin');
  assert.deepEqual(controls(), [{ type: 'devices.capabilities.dynamic_scene', instance: 'lightScene', value: gum }]);
  assert.equal(calls.find((c) => c.path === '/user/devices').method, 'GET');
});

test('a snapshot is found on this device and played as a snapshot', async () => {
  const { controls } = setup({ snapshots: [{ name: 'Christmas  Gumdrops', value: 555 }] });
  const r = await lights.restoreAfterShow(true);
  assert.equal(r.scene.kind, 'snapshot');
  assert.deepEqual(controls(), [{ type: 'devices.capabilities.dynamic_scene', instance: 'snapshot', value: 555 }]);
});

test('order is DIY, then snapshot, then built-in', async () => {
  let s = setup({ diy: [{ name: 'Christmas Gumdrops', value: 7 }], snapshots: [{ name: 'Christmas Gumdrops', value: 555 }], builtin: [{ name: 'Christmas Gumdrops', value: { paramId: 1, id: 2 } }] });
  let sc = await lights.findScene('Christmas Gumdrops');
  assert.equal(sc.kind, 'diy');
  assert.equal(sc.id, 7);
  assert.ok(!s.calls.some((c) => c.path !== '/device/diy-scenes'), 'stops looking once found');
  await lights.playScene(sc);
  assert.deepEqual(s.controls(), [{ type: 'devices.capabilities.diy_color_setting', instance: 'diyScene', value: 7 }]);

  setup({ snapshots: [{ name: 'Christmas Gumdrops', value: 555 }], builtin: [{ name: 'Christmas Gumdrops', value: { paramId: 1, id: 2 } }] });
  sc = await lights.findScene('Christmas Gumdrops');
  assert.equal(sc.kind, 'snapshot');
});

test('kinds limits the search (event scenes stay DIY only)', async () => {
  const { calls } = setup({ builtin: [{ name: 'Meteor', value: { paramId: 1, id: 2 } }] });
  const sc = await lights.findScene('Meteor', { kinds: ['diy'] });
  assert.equal(sc.id, null);
  assert.deepEqual(calls.map((c) => c.path), ['/device/diy-scenes']);
});

test('a DIY id still plays as before', async () => {
  const { controls } = setup();
  await lights.playScene(42);
  assert.deepEqual(controls(), [{ type: 'devices.capabilities.diy_color_setting', instance: 'diyScene', value: 42 }]);
});

test('no match anywhere: warns with every name found and turns the lights off', async () => {
  const { controls } = setup({ diy: [{ name: 'slower chase', value: 11 }], snapshots: [{ name: 'Porch', value: 3 }], builtin: [{ name: 'Aurora', value: { paramId: 1, id: 2 } }] });
  const { result, warnings } = await quiet(() => lights.restoreAfterShow(true));
  assert.equal(result.did, 'off-no-scene');
  assert.deepEqual(controls(), [{ type: 'devices.capabilities.on_off', instance: 'powerSwitch', value: 0 }]);
  const w = warnings.join('\n');
  assert.match(w, /no scene called "Christmas Gumdrops"/);
  for (const n of ['slower chase', 'Porch', 'Aurora']) assert.ok(w.includes(`"${n}"`), `lists ${n}`);
});

test('one list failing is skipped; the others are still searched', async () => {
  const { controls } = setup({ diy: 'error', builtin: [{ name: 'Christmas Gumdrops', value: { paramId: 9, id: 9 } }] });
  const { result, warnings } = await quiet(() => lights.restoreAfterShow(true));
  assert.equal(result.scene.kind, 'builtin');
  assert.equal(controls().length, 1);
  assert.match(warnings.join('\n'), /couldn't read Govee DIY scenes/);
});

test('every list failing throws (so the next check tries again) and changes nothing', async () => {
  const { controls } = setup({ diy: 'error', builtin: 'error', snapshots: 'error' });
  await assert.rejects(quiet(() => lights.restoreAfterShow(true)), /couldn't read any Govee scene list/);
  assert.deepEqual(controls(), []);
});

test('lights that were off before the show just go off, no lookup', async () => {
  const { calls, controls } = setup({ builtin: [{ name: 'Christmas Gumdrops', value: { paramId: 1, id: 2 } }] });
  await lights.restoreAfterShow(false);
  assert.deepEqual(calls.map((c) => c.path), ['/device/control']);
  assert.equal(controls()[0].value, 0);
});
