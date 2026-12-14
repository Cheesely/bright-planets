// Bulb layout for the folded patio string. The Govee API is faked: fetch is replaced before anything
// is painted, so these tests never reach the real lights.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, SKY, DARK, PATIO, RIGHT_OF_PILLAR, layout } from '../src/colors.mjs';

const calls = [];
process.env.GOVEE_API_KEY = 'fake';
globalThis.fetch = async (url, opts) => {
  calls.push({ url, body: JSON.parse(opts.body) });
  return { ok: true, json: async () => ({ code: 200, payload: {} }) };
};
const lights = await import('../src/lights.mjs');
lights._setTiming({ sleep: async () => {} }); // no real pauses between the fake calls

// Along the patio from the far end (bulb 12 is the turnaround); the pillar is between 7 and 17.
const PATIO_ORDER = [12, 11, 13, 10, 14, 9, 15, 8, 16, 7, 17, 6, 18, 5, 19, 4, 20, 3, 21, 2, 22, 1,
  23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45];
const RIGHT = [12, 11, 13, 10, 14, 9, 15, 8, 16, 7];
const LEFT = PATIO_ORDER.slice(10);
const ORDER = ['full-moon', 'venus', 'jupiter', 'mars', 'saturn', 'meteors', 'aurora', 'eclipse'];

test('patio order and the pillar split', () => {
  assert.deepEqual(PATIO, PATIO_ORDER);
  assert.deepEqual(RIGHT_OF_PILLAR, RIGHT);
  assert.equal(new Set(PATIO).size, 45);
});

test('events sit side by side from the pillar outward, moon next to the pillar', () => {
  assert.deepEqual(ORDER.map((k) => EVENTS[k].bulb), [7, 16, 8, 15, 9, 14, 10, 13]);
  assert.deepEqual(ORDER.map((k) => EVENTS[k].bulb), [...RIGHT].reverse().slice(0, 8));
  assert.equal(EVENTS['full-moon'].bulb, PATIO_ORDER[PATIO_ORDER.indexOf(17) - 1]); // moon's neighbour is the pillar
  assert.deepEqual(Object.keys(EVENTS).sort(), [...ORDER].sort());
});

test('colours are unchanged', () => {
  assert.deepEqual(Object.fromEntries(ORDER.map((k) => [k, EVENTS[k].color])), {
    'full-moon': '#ffffff', venus: '#ff3c9a', jupiter: '#ff8000', mars: '#ff0000',
    saturn: '#ffdd00', meteors: '#9fe8ff', aurora: '#00ff66', eclipse: '#ff5014',
  });
});

test('during a show: events lit, 12 and 11 dark, left of the pillar night blue', () => {
  const lit = Object.fromEntries(ORDER.map((k) => [EVENTS[k].bulb, EVENTS[k].color]));
  const map = layout(lit);
  assert.equal(map[12], DARK);
  assert.equal(map[11], DARK);
  for (const k of ORDER) assert.equal(map[EVENTS[k].bulb], EVENTS[k].color, k);
  for (const b of LEFT) assert.equal(map[b], SKY, `bulb ${b}`);
  assert.equal(SKY, '#030420');
});

test('one event up: other right-side spots dark, left side night blue', () => {
  const one = layout({ [EVENTS.venus.bulb]: EVENTS.venus.color });
  assert.equal(one[16], '#ff3c9a');
  for (const b of RIGHT) if (b !== 16) assert.equal(one[b], DARK, `bulb ${b}`);
  for (const b of LEFT) assert.equal(one[b], SKY, `bulb ${b}`);
});

test('clear night with nothing up glows night blue on every bulb', () => {
  const map = layout({});
  for (let b = 1; b <= 45; b++) assert.equal(map[b], SKY, `bulb ${b}`);
});

test('painting a show sends the right segments to the (fake) Govee API', async () => {
  calls.length = 0;
  await lights.paintMap(layout({ [EVENTS.mars.bulb]: EVENTS.mars.color, [EVENTS.aurora.bulb]: EVENTS.aurora.color }));
  const seg = Object.fromEntries(calls.map((c) => [c.body.payload.capability.value.rgb, c.body.payload.capability.value.segment]));
  assert.deepEqual(seg[0xff0000], [14]);  // bulb 15
  assert.deepEqual(seg[0x00ff66], [9]);   // bulb 10
  assert.deepEqual([...seg[0]].sort((a, b) => a - b), [12, 11, 13, 14, 9, 8, 16, 7].map((b) => b - 1).sort((a, b) => a - b)); // dark: the rest of the right side
  assert.equal(seg[0x030420].length, 35);
  assert.ok(calls.every((c) => c.url.startsWith('https://openapi.api.govee.com')));
});
