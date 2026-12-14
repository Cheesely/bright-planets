// Patio light colours and bulbs: the one place to tune how the string looks during a sky show.
//
// Bulbs are numbered 1 to 45 from the start of the string. The string is folded back on itself at bulb 12,
// so along the patio from the far end the bulbs run 12, 11, 13, 10, 14, 9, 15, 8, 16, 7, 17, 6, ... 22, 1, then
// 23 to 45 (PATIO). A pillar stands between bulb 7 and bulb 17: the first 10 spots (12 to 7) are right of it,
// everything after is left of it.
// Right of the pillar: the events take the 8 spots next to the pillar, side by side, starting at the pillar
// (7, 16, 8, 15, 9, 14, 10, 13: the moon sits right next to it), and the two far-end spots (11, 12) stay dark
// during a show. Event spots with nothing up are dark during a show.
// Left of the pillar: night blue (SKY) whenever Bright Planets sets the lights, during a show and in the glow.
// On a clear night with nothing up, every bulb glows SKY, so a clear sky is never dark.
// Cloudy means the lights go back to how they were.
// Colours are hex, like '#ff0000' for red. Edit here (on GitHub: open this file and tap the pencil),
// commit, then run light-test to see the result.
//
// Moving or pulsing bulbs can't be driven from here (Govee allows about 10 changes a minute, and nothing
// runs between the 30-minute light checks). An event with `scene` plays that Govee DIY scene instead,
// if one with that name exists in the Govee app. Without the scene it gets its bulb.

export const SKY = '#030420';   // night blue
export const DARK = '#000000';  // off: right-of-pillar bulbs with nothing on them while something is up

// Bulb numbers along the patio from the far end.
export const PATIO = [12, 11, 13, 10, 14, 9, 15, 8, 16, 7, 17, 6, 18, 5, 19, 4, 20, 3, 21, 2, 22, 1,
  ...Array.from({ length: 23 }, (_, i) => 23 + i)];
export const RIGHT_OF_PILLAR = PATIO.slice(0, PATIO.indexOf(7) + 1); // 12, 11, 13, 10, 14, 9, 15, 8, 16, 7

export const EVENTS = {
  'full-moon': { color: '#ffffff', bulb: 7 },   // moon: white, right next to the pillar
  venus:       { color: '#ff3c9a', bulb: 16 },  // pink
  jupiter:     { color: '#ff8000', bulb: 8 },   // orange
  mars:        { color: '#ff0000', bulb: 15 },  // red
  saturn:      { color: '#ffdd00', bulb: 9 },   // yellow
  meteors:     { color: '#9fe8ff', bulb: 14, scene: 'Meteor' },  // any meteor shower: icy blue
  aurora:      { color: '#00ff66', bulb: 10, scene: 'Aurora' },  // northern lights: green
  eclipse:     { color: '#ff5014', bulb: 13 },  // lunar or solar eclipse: copper orange
};

// Every bulb's colour for a show. `lit` is {bulb: hex} for the events that are up (empty = clear, nothing up).
// Left of the pillar is always `sky`; right of it is `sky` with nothing up, else the event bulbs and DARK.
export function layout(lit, { sky = SKY, bulbs = 45 } = {}) {
  const any = Object.keys(lit).length > 0;
  const right = new Set(RIGHT_OF_PILLAR);
  const map = {};
  for (let b = 1; b <= bulbs; b++) map[b] = !right.has(b) ? sky : any ? (lit[b] || DARK) : sky;
  return map;
}
