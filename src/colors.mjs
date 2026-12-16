// Patio light colours and bulbs: the one place to tune how the string looks during a sky show.
//
// Bulbs are numbered 1 to 45 from the start of the string. The string is folded back on itself at bulb 12,
// so along the patio from the far end the bulbs run 12, 11, 13, 10, 14, 9, 15, 8, 16, 7, 17, 6, ... 22, 1, then
// 23 to 45 (PATIO). A pillar stands between bulb 7 and bulb 17: the first 10 spots (12 to 7) are right of it,
// everything after is left of it.
// Right of the pillar: each event that is up lights its own bulb; the rest of the right side is dark.
// Left of the pillar: night blue (SKY) whenever Bright Planets sets the lights.
// Clear and dark with nothing up: every bulb is SKY.
// Colours are hex, like '#ff0000' for red. Edit here, commit, then run light-test to see the result.

export const SKY = '#030420';   // night blue
export const DARK = '#000000';  // off: right-of-pillar bulbs with nothing on them while something is up

// Bulb numbers along the patio from the far end.
export const PATIO = [12, 11, 13, 10, 14, 9, 15, 8, 16, 7, 17, 6, 18, 5, 19, 4, 20, 3, 21, 2, 22, 1,
  ...Array.from({ length: 23 }, (_, i) => 23 + i)];
export const RIGHT_OF_PILLAR = PATIO.slice(0, PATIO.indexOf(7) + 1); // 12, 11, 13, 10, 14, 9, 15, 8, 16, 7

// Keyed by event id, or by kind for meteors (any shower) and eclipse.
export const EVENTS = {
  'full-moon': { color: '#ffffff', bulb: 7 },   // moon: white, right next to the pillar
  venus:       { color: '#ff3c9a', bulb: 16 },  // pink
  jupiter:     { color: '#ff8000', bulb: 8 },   // orange
  mars:        { color: '#ff0000', bulb: 15 },  // red
  saturn:      { color: '#ffdd00', bulb: 9 },   // yellow
  meteors:     { color: '#9fe8ff', bulb: 14 },  // any meteor shower: icy blue
  aurora:      { color: '#00ff66', bulb: 10 },  // northern lights: green (not watched for now)
  eclipse:     { color: '#9b30ff', bulb: 13 },  // lunar eclipse: purple
};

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
