// The Stop lights listener. Govee is a fake object and the saved state / echo are stubs, so nothing reaches
// the real lights, ntfy or GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.GOVEE_API_KEY = 'fake';
const { handleTap, parseLine, ECHO_TAG, MAX_TAP_AGE_MS } = await import('../src/stop-listener.mjs');

const NOW = Date.parse('2026-12-14T05:30:00Z');
function fakeLights({ on = true, scene = true } = {}) {
  const calls = [];
  return {
    calls,
    power: async (v) => { calls.push(`power ${v ? 'on' : 'off'}`); },
    poweredOn: async () => { calls.push('state'); return on; },
    restoreAfterShow: async (wasOn) => { calls.push(`restore ${wasOn}`); return { did: scene ? 'scene' : 'off-no-scene' }; },
  };
}
const run = async (tap, { state = null, on, scene, stateFails = false } = {}) => {
  const lights = fakeLights({ on, scene });
  const echoes = [];
  const log = console.log; console.log = () => {};
  try {
    const did = await handleTap({ time: NOW - 5e3, ...tap }, {
      lights,
      loadState: async () => { if (stateFails) throw new Error('GitHub 500'); return state; },
      echo: async (id) => { echoes.push(id); },
      now: () => NOW,
    });
    return { did, calls: lights.calls, echoes };
  } finally { console.log = log; }
};

test('a tap stops the lights even when the saved state says the show is finished', async () => {
  const r = await run({ id: '2026-12-13|night' }, { state: { display: { on: false }, shows: [{ status: 'done' }] } });
  assert.equal(r.did, 'scene');
  assert.deepEqual(r.calls, ['state', 'restore true']);
  assert.deepEqual(r.echoes, []);
});

test('a tap on a light test whose run was cancelled still puts the lights back', async () => {
  const r = await run({ id: 'test-1765682628000' }, { state: { display: { on: false } } });
  assert.equal(r.did, 'scene');
});

test('lights that were off before the show go back off, and the stop is recorded for the night', async () => {
  const r = await run({ id: '2026-12-13|night' }, { state: { display: { on: true, id: 'night-2026-12-13', wasOn: false } } });
  assert.equal(r.did, 'off');
  assert.deepEqual(r.calls, ['power off']);
  assert.deepEqual(r.echoes, ['night-2026-12-13']);
});

test('a tap on the "Patio lights on" notice is not echoed again', async () => {
  const r = await run({ id: 'night-2026-12-13' }, { state: { display: { on: true, id: 'night-2026-12-13', wasOn: true } } });
  assert.equal(r.did, 'scene');
  assert.deepEqual(r.echoes, []);
});

test('lights already off are left alone', async () => {
  const r = await run({ id: 'x' }, { on: false });
  assert.equal(r.did, 'already-off');
  assert.deepEqual(r.calls, ['state']);
});

test('no saved state readable: the lights are still put back', async () => {
  const r = await run({ id: 'x' }, { stateFails: true });
  assert.equal(r.did, 'scene');
});

test('a tap older than 10 minutes (the Mac was asleep) is ignored', async () => {
  const r = await run({ id: 'x', time: NOW - MAX_TAP_AGE_MS - 1 });
  assert.equal(r.did, 'old');
  assert.deepEqual(r.calls, []);
});

test('the stream parser keeps taps and skips keepalives and its own echoes', () => {
  assert.equal(parseLine('{"id":"a","time":1,"event":"keepalive","topic":"t"}'), null);
  assert.equal(parseLine('not json'), null);
  assert.equal(parseLine(JSON.stringify({ id: 'b', time: 2, event: 'message', message: 'night-x', tags: [ECHO_TAG] })), null);
  assert.deepEqual(parseLine(JSON.stringify({ id: 'c', time: 3, event: 'message', message: ' 2026-12-13|night\n' })), { msgId: 'c', id: '2026-12-13|night', time: 3000 });
});
