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

// Along the patio from the far end, as re-hung on 2026-12-17 (bulb 20 is the turnaround, 19 just past it);
// the pillar is between 24 and 14. Same order as PATIO_ORDER in BudgetPlus.
const PATIO_ORDER = [19, 20, 18, 21, 17, 22, 16, 23, 15, 24, 14, 25, 13, 26, 12, 27, 11, 28, 10, 29, 30, 9, 8,
  7, 6, 5, 4, 3, 2, 1, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45];
const RIGHT = [19, 20, 18, 21, 17, 22, 16, 23, 15, 24];
const LEFT = PATIO_ORDER.slice(10);
const ORDER = ['full-moon', 'venus', 'jupiter', 'mars', 'saturn', 'meteors', 'aurora', 'eclipse'];

test('patio order and the pillar split', () => {
  assert.deepEqual(PATIO, PATIO_ORDER);
  assert.deepEqual(RIGHT_OF_PILLAR, RIGHT);
  assert.equal(new Set(PATIO).size, 45);
});

test('events sit side by side from the pillar outward, moon next to the pillar', () => {
  assert.deepEqual(ORDER.map((k) => EVENTS[k].bulb), [24, 15, 23, 16, 22, 17, 21, 18]);
  assert.deepEqual(ORDER.map((k) => EVENTS[k].bulb), [...RIGHT].reverse().slice(0, 8));
  assert.equal(EVENTS['full-moon'].bulb, PATIO_ORDER[PATIO_ORDER.indexOf(14) - 1]); // moon's neighbour is the pillar
  assert.deepEqual(Object.keys(EVENTS).sort(), [...ORDER].sort());
});

test('colours are unchanged', () => {
  assert.deepEqual(Object.fromEntries(ORDER.map((k) => [k, EVENTS[k].color])), {
    'full-moon': '#ffffff', venus: '#ff3c9a', jupiter: '#ff8000', mars: '#ff0000',
    saturn: '#ffdd00', meteors: '#9fe8ff', aurora: '#00ff66', eclipse: '#9b30ff',
  });
});

test('during a show: events lit, 19 and 20 dark, left of the pillar night blue', () => {
  const lit = Object.fromEntries(ORDER.map((k) => [EVENTS[k].bulb, EVENTS[k].color]));
  const map = layout(lit);
  assert.equal(map[19], DARK);
  assert.equal(map[20], DARK);
  for (const k of ORDER) assert.equal(map[EVENTS[k].bulb], EVENTS[k].color, k);
  for (const b of LEFT) assert.equal(map[b], SKY, `bulb ${b}`);
  assert.equal(SKY, '#030420');
});

test('one event up: other right-side spots dark, left side night blue', () => {
  const one = layout({ [EVENTS.venus.bulb]: EVENTS.venus.color });
  assert.equal(one[15], '#ff3c9a');
  for (const b of RIGHT) if (b !== 15) assert.equal(one[b], DARK, `bulb ${b}`);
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
  assert.deepEqual(seg[0xff0000], [15]);  // bulb 16
  assert.deepEqual(seg[0x00ff66], [20]);  // bulb 21
  assert.deepEqual([...seg[0]].sort((a, b) => a - b), [19, 20, 18, 17, 22, 23, 15, 24].map((b) => b - 1).sort((a, b) => a - b)); // dark: the rest of the right side
  assert.equal(seg[0x030420].length, 35);
  assert.ok(calls.every((c) => c.url.startsWith('https://openapi.api.govee.com')));
});
