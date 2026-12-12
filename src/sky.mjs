// Sky events over Victoria, BC, computed locally with astronomy-engine.
import * as A from 'astronomy-engine';

export const SITE = { lat: 48.45, lon: -123.40, elev: 20, tz: 'America/Vancouver', name: 'Victoria' };
export const observer = new A.Observer(SITE.lat, SITE.lon, SITE.elev);

const HOUR = 3600e3;
export const MIN_ALT = 10; // degrees above the horizon to count as "well placed"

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

function bodyHorizon(body, date) {
  const eq = A.Equator(body, date, observer, true, true);
  const hor = A.Horizon(date, observer, eq.ra, eq.dec, 'normal');
  return { alt: hor.altitude, az: hor.azimuth };
}
function raDecHorizon(raDeg, dec, date) {
  const hor = A.Horizon(date, observer, raDeg / 15, dec, 'normal');
  return { alt: hor.altitude, az: hor.azimuth };
}
const sunAlt = (d) => bodyHorizon(A.Body.Sun, d).alt;

// The dark period (sun below -6 degrees) in progress now, or the next one.
export function darkWindow(now) {
  let start;
  if (sunAlt(now) <= -6) {
    const prevDusk = A.SearchAltitude(A.Body.Sun, observer, -1, new Date(now.getTime() - 20 * HOUR), 1, -6);
    start = prevDusk && prevDusk.date <= now ? prevDusk.date : now;
  } else {
    start = A.SearchAltitude(A.Body.Sun, observer, -1, now, 1, -6).date;
  }
  const end = A.SearchAltitude(A.Body.Sun, observer, +1, start, 1, -6).date;
  return { start, end };
}

// Local calendar date of the evening a night belongs to, e.g. 2026-12-13.
export function nightKey(win) {
  const mid = new Date((win.start.getTime() + win.end.getTime()) / 2 - 12 * HOUR);
  return localDate(mid);
}
export function localDate(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: SITE.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export function localTime(d) {
  return new Intl.DateTimeFormat('en-US', { timeZone: SITE.tz, hour: 'numeric', minute: '2-digit' }).format(d);
}
export function localDay(d, withYear = false) {
  const year = withYear && localDate(d).slice(0, 4) !== localDate(new Date()).slice(0, 4) ? { year: 'numeric' } : {};
  return new Intl.DateTimeFormat('en-US', { timeZone: SITE.tz, weekday: 'long', month: 'short', day: 'numeric', ...year }).format(d);
}

// Hour marks inside a window (plus its start), used to sample positions and cloud cover.
export function hourMarks(start, end) {
  const marks = [];
  let t = Math.ceil(start.getTime() / HOUR) * HOUR;
  if (t - start.getTime() > 20 * 60e3) marks.push(new Date(start.getTime()));
  for (; t <= end.getTime(); t += HOUR) marks.push(new Date(t));
  return marks;
}

function solarLongitudeJ2000(date) {
  const years = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / (365.25 * 24 * HOUR);
  return (((A.SunPosition(date).elon - 0.013969 * years) % 360) + 360) % 360;
}
const angleDiff = (a, b) => ((a - b + 540) % 360) - 180;

// Every candidate event for one dark window. Each has: id, kind, title, samples
// (times when it's visible, with direction), and optional extra lines.
export function eventsForWindow(win) {
  const marks = hourMarks(win.start, win.end);
  const events = [];
  const mid = new Date((win.start.getTime() + win.end.getTime()) / 2);

  for (const p of PLANETS) {
    const samples = marks
      .map((t) => ({ t, ...bodyHorizon(p.body, t) }))
      .filter((s) => s.alt >= MIN_ALT);
    if (!samples.length) continue;
    const mag = A.Illumination(p.body, samples[0].t).mag;
    if (mag > p.maxMag) continue;
    events.push({ id: p.id, kind: 'planet', name: p.body, title: `${p.body} is up`, samples, note: `Brightness: magnitude ${mag.toFixed(1)}.` });
  }

  // Full moon: the night whose middle is within 12 hours of the exact full moon.
  const fm = A.SearchMoonPhase(180, new Date(mid.getTime() - 12 * HOUR), 1);
  if (fm && Math.abs(fm.date.getTime() - mid.getTime()) <= 12 * HOUR) {
    const samples = marks.map((t) => ({ t, ...bodyHorizon(A.Body.Moon, t) })).filter((s) => s.alt >= MIN_ALT);
    const distKm = A.GeoMoon(fm.date).Length() * A.KM_PER_AU;
    const isSuper = distKm < 361000;
    if (samples.length) {
      events.push({
        id: 'full-moon', kind: 'moon', name: 'Full moon',
        title: isSuper ? 'Supermoon tonight' : 'Full moon tonight', samples,
        note: `Exactly full at ${localTime(fm.date)} ${localDay(fm.date)}.` + (isSuper ? ' It is close to Earth, so a bit bigger and brighter than usual.' : ''),
        bestBy: 'first',
      });
    }
  }

  // Meteor shower peaks: the night whose middle is within half a day of the peak.
  const lam = solarLongitudeJ2000(mid);
  for (const s of SHOWERS) {
    if (Math.abs(angleDiff(lam, s.peak)) > 0.5) continue;
    const samples = marks.map((t) => ({ t, ...raDecHorizon(s.ra, s.dec, t) })).filter((x) => x.alt >= 20);
    if (!samples.length) continue;
    const moonIllum = A.Illumination(A.Body.Moon, mid).phase_fraction;
    const moonNote = moonIllum > 0.5 ? ` The moon is ${Math.round(moonIllum * 100)}% lit, so fainter meteors will be washed out when it's up.` : '';
    events.push({
      id: s.id, kind: 'meteors', name: s.name, title: `${s.name} meteor shower peaks tonight`, samples,
      note: `Up to about ${s.zhr} meteors an hour under dark skies. Look anywhere overhead; they come from the ${compass(samples[0].az)}.${moonNote}`,
      lookAnywhere: true,
    });
  }

  // Lunar eclipse (partial or total) whose middle falls in the window with the moon up.
  const le = A.SearchLunarEclipse(new Date(win.start.getTime() - 4 * HOUR));
  if (le.kind !== A.EclipseKind.Penumbral && le.peak.date >= win.start && le.peak.date <= win.end) {
    const pos = bodyHorizon(A.Body.Moon, le.peak.date);
    if (pos.alt > 0) {
      const half = le.sd_partial * 60e3;
      events.push({
        id: 'lunar-eclipse', kind: 'eclipse', name: 'Lunar eclipse',
        title: `${le.kind === A.EclipseKind.Total ? 'Total' : 'Partial'} lunar eclipse tonight`,
        samples: [{ t: le.peak.date, ...pos }],
        note: `It starts around ${localTime(new Date(le.peak.date.getTime() - half))} and ends around ${localTime(new Date(le.peak.date.getTime() + half))}.`,
      });
    }
  }
  return events;
}

// Solar eclipse whose peak is in the next `hours` hours with the sun up.
export function solarEclipseSoon(now, hours) {
  const se = A.SearchLocalSolarEclipse(new Date(now.getTime() - 6 * HOUR), observer);
  const peak = se.peak.time.date;
  if (peak < now || peak.getTime() > now.getTime() + hours * HOUR || se.peak.altitude <= 0) return null;
  const pos = bodyHorizon(A.Body.Sun, peak);
  return {
    id: 'solar-eclipse', kind: 'eclipse', name: 'Solar eclipse', key: localDate(peak),
    title: `${se.kind[0].toUpperCase()}${se.kind.slice(1)} solar eclipse today`,
    samples: [{ t: peak, ...pos }],
    note: `It runs from ${localTime(se.partial_begin.time.date)} to ${localTime(se.partial_end.time.date)}, covering ${Math.round(se.obscuration * 100)}% of the sun at its peak. Never look at the sun without eclipse glasses.`,
  };
}

// Next occurrence of each kind, for the test alerts.
export function nextOfEachKind(now) {
  const found = {};
  let win = darkWindow(now);
  for (let i = 0; i < 400 && Object.keys(found).length < 3; i++) {
    for (const e of eventsForWindow(win)) if (!found[e.kind]) found[e.kind] = { ...e, night: nightKey(win) };
    win = darkWindow(new Date(win.end.getTime() + HOUR));
  }
  // Next visible eclipse of either kind, within ~3 years.
  let le = A.SearchLunarEclipse(now);
  for (let i = 0; i < 10; i++, le = A.NextLunarEclipse(le.peak)) {
    if (le.kind === A.EclipseKind.Penumbral) continue;
    const pos = bodyHorizon(A.Body.Moon, le.peak.date);
    if (pos.alt > 0 && sunAlt(le.peak.date) < -6) {
      found.eclipse = {
        id: 'lunar-eclipse', kind: 'eclipse', name: 'Lunar eclipse', night: localDate(le.peak.date),
        title: `${le.kind === A.EclipseKind.Total ? 'Total' : 'Partial'} lunar eclipse`, samples: [{ t: le.peak.date, ...pos }],
        note: `Peak at ${localTime(le.peak.date)} on ${localDay(le.peak.date, true)}.`,
      };
      break;
    }
  }
  return found;
}
