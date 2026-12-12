// Patio light colours: the one place to tune how the string looks during a sky show.
//
// While something is visible, the whole string is SKY (dark night-sky blue) and each event that is up
// right now lights one bulb in its own colour. Bulbs are numbered 1 to 45 from the start of the string.
// Colours are hex, like '#ff0000' for red. Edit here (on GitHub: open this file and tap the pencil),
// commit, then run light-test to see the result.
//
// Moving or pulsing bulbs can't be driven from here (Govee allows about 10 changes a minute, and nothing
// runs between the 30-minute light checks). An event with `scene` plays that Govee DIY scene instead,
// if one with that name exists in the Govee app (for example "Meteor": blue string with one white bulb
// running along it; "Aurora": a bulb fading between green and purple). Without the scene it gets its bulb.

export const SKY = '#000a3c';

export const EVENTS = {
  venus:       { color: '#7fffd4', bulb: 9 },   // aquamarine
  mars:        { color: '#ff0000', bulb: 16 },  // red
  jupiter:     { color: '#1e90ff', bulb: 23 },  // bright blue
  saturn:      { color: '#ffb428', bulb: 30 },  // warm yellow-gold
  'full-moon': { color: '#c8dcff', bulb: 37 },  // soft cool white, one bulb
  meteors:     { color: '#ffffff', bulb: 4, scene: 'Meteor' },   // any meteor shower: white
  aurora:      { color: '#00ff64', bulb: 42, scene: 'Aurora' },  // northern lights: green
  eclipse:     { color: '#ff5014', bulb: 33 },  // lunar or solar eclipse: copper orange
};
