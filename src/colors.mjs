// Patio light colours and bulbs: the one place to tune how the string looks during a sky show.
//
// Bulbs are numbered 1 to 45 from the start of the string. Since the re-hang on 2026-12-17 the string runs from
// the plug corner out to bulb 20 at the far end and turns back alongside itself to bulb 30, so along the patio
// from the far end the bulbs run 19, 20, 18, 21, 17, 22, 16, 23, 15, 24, 14, 25, ... 10, 29, 30, 9, 8, then 7 down
// to 1 and 31 to 45 at the plug end (PATIO, the same order as PATIO_ORDER in BudgetPlus's lib/taskLights.js).
// The pillar stands after the first 10 spots (19 to 24): those are right of it, everything after is left of it.
// (Before 2026-12-17: 12, 11, 13, 10, 14, 9, 15, 8, 16, 7 | pillar | 17, 6, 18 ... 22, 1, then 23 to 45.)
// Right of the pillar: each event that is up lights its own spot; the rest of the right side is dark.
// Left of the pillar: night blue (SKY) whenever Bright Planets sets the lights.
// Clear and dark with nothing up: every bulb is SKY.
// Events are placed by spot along the patio, so a re-hang only needs PATIO changed.
// Colours are hex, like '#ff0000' for red. Edit here, commit, then run light-test to see the result.

export const SKY = '#030420';   // night blue
export const DARK = '#000000';  // off: right-of-pillar bulbs with nothing on them while something is up

// Bulb numbers along the patio from the far end.
export const PATIO = [19, 20, 18, 21, 17, 22, 16, 23, 15, 24, 14, 25, 13, 26, 12, 27, 11, 28, 10, 29, 30, 9, 8,
  7, 6, 5, 4, 3, 2, 1, ...Array.from({ length: 15 }, (_, i) => 31 + i)];
export const PILLAR_AFTER = 10; // spots right of the pillar, counted from the far end
export const RIGHT_OF_PILLAR = PATIO.slice(0, PILLAR_AFTER); // 19, 20, 18, 21, 17, 22, 16, 23, 15, 24

// Keyed by event id, or by kind for meteors (any shower) and eclipse. `spot` counts from the far end (1 = far
// end, 10 = next to the pillar); `bulb` is the bulb at that spot.
const SPOTS = {
  'full-moon': { color: '#ffffff', spot: 10 },  // moon: white, right next to the pillar
  venus:       { color: '#ff3c9a', spot: 9 },   // pink
  jupiter:     { color: '#ff8000', spot: 8 },   // orange
  mars:        { color: '#ff0000', spot: 7 },   // red
  saturn:      { color: '#ffdd00', spot: 6 },   // yellow
  meteors:     { color: '#9fe8ff', spot: 5 },   // any meteor shower: icy blue
  aurora:      { color: '#00ff66', spot: 4 },   // northern lights: green (not watched for now)
  eclipse:     { color: '#9b30ff', spot: 3 },   // lunar eclipse: purple
};
export const EVENTS = Object.fromEntries(Object.entries(SPOTS).map(([k, v]) => [k, { ...v, bulb: PATIO[v.spot - 1] }]));

// The colour key for an event from src/sky.mjs, or null if it has no bulb.
export const lookOf = (ev) => (EVENTS[ev.id] ? ev.id : EVENTS[ev.kind] ? ev.kind : null);

// Every bulb's colour. `lit` is {bulb: hex} for the events that are up (empty = clear, nothing up).
export function layout(lit, { sky = SKY, bulbs = 45 } = {}) {
  const any = Object.keys(lit).length > 0;
  const right = new Set(RIGHT_OF_PILLAR);
  const map = {};
  for (let b = 1; b <= bulbs; b++) map[b] = !right.has(b) ? sky : any ? (lit[b] || DARK) : sky;
  return map;
}

// The map for a list of looks (keys of EVENTS), with optional colour overrides {look: hex}.
export function showMap(looks, { colors = {}, sky = SKY } = {}) {
  const lit = {};
  for (const k of looks) if (EVENTS[k]) lit[EVENTS[k].bulb] = colors[k] || EVENTS[k].color;
  return layout(lit, { sky });
}
