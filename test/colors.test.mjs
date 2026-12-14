// Bulb layout for the folded patio string. The Govee API is faked: fetch is replaced before anything
// is painted, so these tests never reach the real lights.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, SKY, DARK, FIRST_STRING, layout } from '../src/colors.mjs';

const calls = [];
process.env.GOVEE_API_KEY = 'fake';
globalThis.fetch = async (url, opts) => {
  calls.push({ url, body: JSON.parse(opts.body) });
  return { ok: true, json: async () => ({ code: 200, payload: {} }) };
};
const lights = await import('../src/lights.mjs');

// Along the patio from the far end (bulb 12 is the turnaround).
const PATIO_ORDER = [12, 11, 13, 10, 14, 9, 15, 8, 16, 7, 17, 6, 18, 5];
const ORDER = ['full-moon', 'venus', 'jupiter', 'mars', 'saturn', 'meteors', 'aurora', 'eclipse'];

test('events sit side by side in the first 8 patio spots, in order', () => {
  assert.deepEqual(ORDER.map((k) => EVENTS[k].bulb), PATIO_ORDER.slice(0, 8));
  assert.deepEqual(Object.keys(EVENTS).sort(), [...ORDER].sort());
});

test('colours are unchanged', () => {
  assert.deepEqual(Object.fromEntries(ORDER.map((k) => [k, EVENTS[k].color])), {
    'full-moon': '#ffffff', venus: '#ff3c9a', jupiter: '#ff8000', mars: '#ff0000',
    saturn: '#ffdd00', meteors: '#9fe8ff', aurora: '#00ff66', eclipse: '#ff5014',
  });
});

test('during a show only the event bulbs are lit; 1-7 and 16-45 are dark', () => {
  const lit = Object.fromEntries(ORDER.map((k) => [EVENTS[k].bulb, EVENTS[k].color]));
  const map = layout(lit);
  for (let b = 1; b <= 45; b++) {
    if (b >= 8 && b <= 15) assert.notEqual(map[b], DARK, `bulb ${b}`);
    else assert.equal(map[b], DARK, `bulb ${b}`);
  }
  const one = layout({ [EVENTS.venus.bulb]: EVENTS.venus.color });
  assert.equal(one[11], '#ff3c9a');
  for (let b = 1; b <= 45; b++) if (b !== 11) assert.equal(one[b], DARK, `bulb ${b}`);
});

test('clear night with nothing up glows on bulbs 1-15 only', () => {
  const map = layout({});
  assert.equal(FIRST_STRING, 15);
  for (let b = 1; b <= 45; b++) assert.equal(map[b], b <= 15 ? SKY : DARK, `bulb ${b}`);
});

test('painting a show sends the right segments to the (fake) Govee API', async () => {
  calls.length = 0;
  await lights.paintMap(layout({ [EVENTS.mars.bulb]: EVENTS.mars.color, [EVENTS.aurora.bulb]: EVENTS.aurora.color }));
  const seg = Object.fromEntries(calls.map((c) => [c.body.payload.capability.value.rgb, c.body.payload.capability.value.segment]));
  assert.deepEqual(seg[0xff0000], [9]);   // bulb 10
  assert.deepEqual(seg[0x00ff66], [14]);  // bulb 15
  assert.equal(seg[0].length, 43);
  assert.ok(calls.every((c) => c.url.startsWith('https://openapi.api.govee.com')));
});
