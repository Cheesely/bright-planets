// What is visible over Victoria, BC right now, computed locally with astronomy-engine.
// Everything here is about this moment: no forecasts.
import * as A from 'astronomy-engine';

export const SITE = { lat: 48.45, lon: -123.40, elev: 20, tz: 'America/Vancouver', name: 'Victoria' };
export const observer = new A.Observer(SITE.lat, SITE.lon, SITE.elev);

const HOUR = 3600e3;
export const MIN_ALT = 10; // degrees above the horizon to count as up
export const DARK_SUN_ALT = -6; // the sun below this = dark enough

// Major meteor showers. Peak solar longitude (J2000) from the IMO calendar.
export const SHOWERS = [
  { id: 'quadrantids', name: 'Quadrantids', peak: 283.15, zhr: 80, ra: 230, dec: 49 },
  { id: 'lyrids', name: 'Lyrids', peak: 32.32, zhr: 18, ra: 271, dec: 34 },
  { id: 'eta-aquariids', name: 'Eta Aquariids', peak: 45.5, zhr: 50, ra: 338, dec: -1 },
  { id: 'delta-aquariids', name: 'Southern Delta Aquariids', peak: 127, zhr: 25, ra: 340, dec: -16 },
  { id: 'perseids', name: 'Perseids', peak: 140.0, zhr: 100, ra: 48, dec: 58 },
  { id: 'orionids', name: 'Orionids', peak: 208, zhr: 20, ra: 95, dec: 16 },
  { id: 'leonids', name: 'Leonids', peak: 235.27, zhr: 15, ra: 152, dec: 22 },
  { id: 'geminids', name: 'Geminids', peak: 262.2, zhr: 150, ra: 112, dec: 33 },
];

const PLANETS = [
  { body: A.Body.Venus, id: 'venus', maxMag: 5 },
  { body: A.Body.Jupiter, id: 'jupiter', maxMag: 5 },
  { body: A.Body.Mars, id: 'mars', maxMag: 1.0 },
  { body: A.Body.Saturn, id: 'saturn', maxMag: 1.2 },
];

const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
export const compass = (az) => COMPASS[Math.round(((az % 360) + 360) % 360 / 45) % 8];
export function heightWords(alt) {
  if (alt < 20) return 'low';
  if (alt < 45) return 'partway up';
  if (alt < 70) return 'high';
  return 'nearly overhead';
}
export function localTime(d) {
  return new Intl.DateTimeFormat('en-US', { timeZone: SITE.tz, hour: 'numeric', minute: '2-digit' }).format(d);
}

function bodyHorizon(body, date) {
  const eq = A.Equator(body, date, observer, true, true);
  const hor = A.Horizon(date, observer, eq.ra, eq.dec, 'normal');
  return { alt: hor.altitude, az: hor.azimuth };
}
const sunAlt = (d) => bodyHorizon(A.Body.Sun, d).alt;
export const isDark = (now) => sunAlt(now) <= DARK_SUN_ALT;

function solarLongitudeJ2000(date) {
  const years = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / (365.25 * 24 * HOUR);
  return (((A.SunPosition(date).elon - 0.013969 * years) % 360) + 360) % 360;
}
const angleDiff = (a, b) => ((a - b + 540) % 360) - 180;

// Everything up right now: [{ id, kind, name, alt, az, note }]. Empty when it isn't dark.
// id matches the bulb names in src/colors.mjs (planets by name, 'full-moon', a meteor shower's
// own id with kind 'meteors', 'lunar-eclipse' with kind 'eclipse').
export function visibleNow(now = new Date()) {
  if (!isDark(now)) return [];
  const up = [];

  for (const p of PLANETS) {
    const pos = bodyHorizon(p.body, now);
    if (pos.alt < MIN_ALT) continue;
    const mag = A.Illumination(p.body, now).mag;
    if (mag > p.maxMag) continue;
    up.push({ id: p.id, kind: 'planet', name: p.body, ...pos, note: `magnitude ${mag.toFixed(1)}` });
  }

  // Full moon: within 12 hours of exactly full, and up.
  const fm = A.SearchMoonPhase(180, new Date(now.getTime() - 15 * HOUR), 2);
  if (fm && Math.abs(fm.date.getTime() - now.getTime()) <= 12 * HOUR) {
    const pos = bodyHorizon(A.Body.Moon, now);
    if (pos.alt >= MIN_ALT) {
      const isSuper = A.GeoMoon(fm.date).Length() * A.KM_PER_AU < 361000;
      up.push({ id: 'full-moon', kind: 'moon', name: isSuper ? 'Supermoon' : 'Full moon', ...pos });
    }
  }

  // Meteor shower: within about half a day of its peak, with the radiant at least 20 degrees up.
  const lam = solarLongitudeJ2000(now);
  for (const s of SHOWERS) {
    if (Math.abs(angleDiff(lam, s.peak)) > 0.5) continue;
    const hor = A.Horizon(now, observer, s.ra / 15, s.dec, 'normal');
    if (hor.altitude < 20) continue;
    up.push({ id: s.id, kind: 'meteors', name: `${s.name} meteor shower`, alt: hor.altitude, az: hor.azimuth, note: `up to about ${s.zhr} an hour`, lookAnywhere: true });
  }

  // Lunar eclipse (partial or total) in progress, with the moon up.
  const le = A.SearchLunarEclipse(new Date(now.getTime() - 6 * HOUR));
  if (le.kind !== A.EclipseKind.Penumbral && Math.abs(now.getTime() - le.peak.date.getTime()) <= le.sd_partial * 60e3) {
    const pos = bodyHorizon(A.Body.Moon, now);
    if (pos.alt > 0) up.push({ id: 'lunar-eclipse', kind: 'eclipse', name: `${le.kind === A.EclipseKind.Total ? 'Total' : 'Partial'} lunar eclipse`, ...pos });
  }
  return up;
}
