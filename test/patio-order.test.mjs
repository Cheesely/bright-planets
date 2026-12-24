// The patio order copied from the home light hub. The hub is faked; the order file is a scratch copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bp-order-')), 'order.json');
const saved = fs.readFileSync(new URL('../state/patio-order.json', import.meta.url), 'utf8');
process.env.PATIO_ORDER_FILE = file;
const { refreshOrder, readOrder, isOrder } = await import('../src/patio-order.mjs');
const original = JSON.parse(saved);
const flipped = [...original].reverse();

let calls = [];
let answer;   // () => the fake hub's response
globalThis.fetch = async (url, opts) => { calls.push({ url, auth: opts.headers.Authorization }); return answer(); };
const reply = (body, status = 200) => () => ({ ok: status === 200, status, json: async () => body });
const reset = () => {
  fs.writeFileSync(file, saved); calls = [];
  process.env.LIGHT_HUB_URL = 'https://hub.test/'; process.env.LIGHT_HUB_TOKEN = 'tok';
};

test('the saved order holds every bulb once', () => assert.ok(isOrder(original)));

test('a new order from the hub is saved', async () => {
  reset(); answer = reply({ order: flipped });
  assert.match(await refreshOrder(), /^updated/);
  assert.deepEqual(readOrder(), flipped);
  assert.deepEqual(calls, [{ url: 'https://hub.test/layout?target=11%3A60%3AD7%3A32%3A34%3A39%3A4C%3A47', auth: 'Bearer tok' }]);
});

test('the same order leaves the file byte for byte as it was, so nothing is committed', async () => {
  reset(); answer = reply({ order: original });
  assert.match(await refreshOrder(), /^same/);
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
});

test('hub down, refusing, or sending a bad order: the saved order stays', async () => {
  for (const a of [() => { throw new TypeError('fetch failed'); }, reply({ error: 'no' }, 404), reply({}), reply({ order: [1, 2, 3] }), reply({ order: [...original.slice(1), 20] })]) {
    reset(); answer = a;
    assert.match(await refreshOrder(), /using the saved/);
    assert.equal(fs.readFileSync(file, 'utf8'), saved);
  }
});

test('hub not set up: it is not asked', async () => {
  reset(); delete process.env.LIGHT_HUB_TOKEN;
  assert.match(await refreshOrder(), /not set up/);
  assert.equal(calls.length, 0);
});
