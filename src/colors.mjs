// Patio light colours and bulbs: the one place to tune how the string looks during a sky show.
//
// Bulbs are numbered 1 to 45 from the start of the string. The first string (bulbs 1 to 15) is the one
// outside, and each event that is up lights one bulb on it in its own colour (bulbs 5 to 12). While
// something is up, the other bulbs on the first string are dark. On a clear night with nothing up, the
// first string glows SKY, so a clear sky is never dark. The second string (16 to 45) is folded in with the
// Christmas lights, so Bright Planets always turns it off (DARK). Cloudy means the lights go back to how they were.
// Colours are hex, like '#ff0000' for red. Edit here (on GitHub: open this file and tap the pencil),
// commit, then run light-test to see the result.
//
// Moving or pulsing bulbs can't be driven from here (Govee allows about 10 changes a minute, and nothing
// runs between the 30-minute light checks). An event with `scene` plays that Govee DIY scene instead,
// if one with that name exists in the Govee app. Without the scene it gets its bulb.

export const SKY = '#030420';   // night blue
export const DARK = '#000000';  // off: unused first-string bulbs while something is up, and the whole second string
export const FIRST_STRING = 15; // bulbs 1 to 15 are the string outside

export const EVENTS = {
  'full-moon': { color: '#ffffff', bulb: 5 },   // moon: white
  venus:       { color: '#ff3c9a', bulb: 6 },   // pink
  jupiter:     { color: '#ff8000', bulb: 7 },   // orange
  mars:        { color: '#ff0000', bulb: 8 },   // red
  saturn:      { color: '#ffdd00', bulb: 9 },   // yellow
  meteors:     { color: '#9fe8ff', bulb: 10, scene: 'Meteor' },  // any meteor shower: icy blue
  aurora:      { color: '#00ff66', bulb: 11, scene: 'Aurora' },  // northern lights: green
  eclipse:     { color: '#ff5014', bulb: 12 },  // lunar or solar eclipse: copper orange
};

// Every bulb's colour for a show. `lit` is {bulb: hex} for the events that are up (empty = clear, nothing up).
export function layout(lit, { sky = SKY, bulbs = 45 } = {}) {
  const any = Object.keys(lit).length > 0;
  const map = {};
  for (let b = 1; b <= bulbs; b++) map[b] = b <= FIRST_STRING ? (lit[b] || (any ? DARK : sky)) : DARK;
  return map;
}
