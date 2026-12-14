// Pacing and retries for the Govee calls. fetch is faked and the sleep / clock are swapped for fakes,
// so these tests never reach the real lights and never really wait.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, SKY, layout } from '../src/colors.mjs';

process.env.GOVEE_API_KEY = 'fake';
const lights = await import('../src/lights.mjs');

// A fake clock that only moves when the code sleeps, and a fake Govee that answers from a script.
function setup(answers = []) {
  let clock = 0;
  const sleeps = [];
  const calls = [];
  lights._setTiming({ sleep: async (ms) => { sleeps.push(ms); clock += ms; }, now: () => clock });
  globalThis.fetch = async (url, opts) => {
    calls.push({ at: clock, body: JSON.parse(opts.body) });
    const a = answers.shift() || 'ok';
    if (a === 'timeout') { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; }
    if (a === 429) return { ok: false, status: 429, headers: new Headers(), json: async () => ({ message: 'Too Many Requests' }) };
    if (a === '429-in-body') return { ok: true, status: 200, headers: new Headers(), json: async () => ({ code: 429, msg: 'rate limit' }) };
    if (a === 400) return { ok: false, status: 400, headers: new Headers(), json: async () => ({ code: 400, msg: 'bad params' }) };
    if (a && a.retryAfter) return { ok: false, status: 429, headers: new Headers({ 'retry-after': String(a.retryAfter) }), json: async () => ({}) };
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ code: 200, payload: {} }) };
  };
  return { calls, sleeps, clock: () => clock };
}
const quiet = (fn) => async () => { const w = console.warn; console.warn = () => {}; try { await fn(); } finally { console.warn = w; } };

const ALL = ['full-moon', 'venus', 'jupiter', 'mars', 'saturn', 'meteors', 'aurora', 'eclipse'];
const allTicked = () => layout(Object.fromEntries(ALL.map((k) => [EVENTS[k].bulb, EVENTS[k].color])), { sky: SKY });

test('every event ticked: one call per colour, spaced to stay under 10 a minute', async () => {
  const { calls, sleeps } = setup();
  await lights.paintMap(allTicked());
  assert.equal(calls.length, 10); // 8 event colours + dark + night blue
  for (let i = 1; i < calls.length; i++) assert.ok(calls[i].at - calls[i - 1].at >= lights.CONTROL_GAP_MS, `gap before call ${i + 1}`);
  assert.ok(lights.CONTROL_GAP_MS >= 6000, 'no more than 10 control calls in any minute');
  assert.equal(sleeps.length, 9); // no wait before the first call
  // every bulb is still painted exactly once, in its colour
  const painted = {};
  for (const c of calls) for (const i of c.body.payload.capability.value.segment) {
    assert.equal(painted[i + 1], undefined, `bulb ${i + 1} painted twice`);
    painted[i + 1] = c.body.payload.capability.value.rgb;
  }
  const map = allTicked();
  for (let b = 1; b <= 45; b++) assert.equal(painted[b], parseInt(map[b].slice(1), 16), `bulb ${b}`);
});

test('a single call does not wait', async () => {
  const { sleeps } = setup();
  await lights.power(true);
  assert.deepEqual(sleeps, []);
});

test('a 429 is tried again after a pause and then goes through', quiet(async () => {
  const { calls, sleeps } = setup([429, '429-in-body']);
  await lights.paint([1, 2], '#ff0000');
  assert.equal(calls.length, 3);
  assert.deepEqual(sleeps, [lights.RETRY_WAITS_MS[0], lights.RETRY_WAITS_MS[1]]);
}));

test('a timeout is tried again', quiet(async () => {
  const { calls } = setup(['timeout']);
  await lights.power(false);
  assert.equal(calls.length, 2);
}));

test('Retry-After from Govee is honoured when longer than the backoff', quiet(async () => {
  const { sleeps } = setup([{ retryAfter: 30 }]);
  await lights.power(true);
  assert.deepEqual(sleeps, [30e3]);
}));

test('gives up with a clear error after a few tries', quiet(async () => {
  const { calls } = setup([429, 429, 429, 429, 429]);
  await assert.rejects(lights.paint([3], '#00ff00'), /Govee 429.*gave up after 4 tries/);
  assert.equal(calls.length, 4);
}));

test('timeouts every time give up with a clear error too', quiet(async () => {
  setup(['timeout', 'timeout', 'timeout', 'timeout']);
  await assert.rejects(lights.power(true), /Govee didn't answer within 8 s .*gave up after 4 tries/);
}));

test('other errors are not retried', async () => {
  const { calls } = setup([400]);
  await assert.rejects(lights.paint([3], '#00ff00'), /Govee 400 400 bad params/);
  assert.equal(calls.length, 1);
});

test('state reads are not paced, but a 429 on them is retried', quiet(async () => {
  const { calls, sleeps } = setup(['ok', 429]);
  globalThis.fetch = ((f) => async (url, opts) => {
    const r = await f(url, opts);
    if (r.ok && url.endsWith('/device/state')) return { ...r, json: async () => ({ code: 200, payload: { capabilities: [{ instance: 'powerSwitch', state: { value: 1 } }] } }) };
    return r;
  })(globalThis.fetch);
  assert.equal(await lights.poweredOn(), true);
  assert.equal(await lights.poweredOn(), true);
  assert.equal(calls.length, 3);
  assert.deepEqual(sleeps, [lights.RETRY_WAITS_MS[0]]);
}));
