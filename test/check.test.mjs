// The real-time check: what the string should show, and that a run changes the lights only when that changes.
// The end-to-end runs start src/check.mjs with fetch faked (test/fake-net.mjs): nothing reaches the real lights,
// ntfy or the weather services.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { decide, sameLights } from '../src/check.mjs';

const mars = { id: 'mars', kind: 'planet', name: 'Mars', alt: 30, az: 120 };
const venus = { id: 'venus', kind: 'planet', name: 'Venus', alt: 15, az: 240 };
const geminids = { id: 'geminids', kind: 'meteors', name: 'Geminids meteor shower', alt: 50, az: 90 };

test('decide: clear and dark with things up is a show with one look per event', () => {
  const d = decide({ cloud: 19, dark: true, visible: [mars, venus, geminids] });
  assert.equal(d.mode, 'show');
  assert.deepEqual(d.looks, ['mars', 'meteors', 'venus']);
});
test('decide: clear and dark with nothing up glows', () => {
  assert.equal(decide({ cloud: 0, dark: true, visible: [] }).mode, 'glow');
});
test('decide: cloudy (at or over the limit) or daylight goes to Gumdrops', () => {
  assert.equal(decide({ cloud: 100, dark: true, visible: [mars] }).mode, 'gumdrops');
  assert.equal(decide({ cloud: 50, dark: true, visible: [mars] }).mode, 'gumdrops');
  assert.equal(decide({ cloud: 0, dark: false, visible: [] }).mode, 'gumdrops');
});
test('decide: unknown cloud leaves the lights alone', () => {
  assert.equal(decide({ cloud: null, dark: true, visible: [mars] }).mode, 'unknown');
});
test('sameLights: a planet rising or setting, or clouds, count as a change', () => {
  const show = (looks) => ({ mode: 'show', looks });
  assert.ok(sameLights(show(['mars']), show(['mars'])));
  assert.ok(!sameLights(show(['mars']), show(['mars', 'venus'])));
  assert.ok(!sameLights(show(['mars', 'venus']), show(['venus'])));
  assert.ok(!sameLights(show(['mars']), { mode: 'gumdrops', looks: [] }));
  assert.ok(!sameLights(null, { mode: 'gumdrops', looks: [] }));
});

// --- End to end: run the check as a separate process with the network faked.
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-'));
const STATE = path.join(DIR, 'state.json');
const LOG = path.join(DIR, 'calls.json');
const FAKE = path.join(path.dirname(new URL(import.meta.url).pathname), 'fake-net.mjs');
const CHECK = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'check.mjs');
function runCheck({ now, cover }) {
  fs.writeFileSync(LOG, '[]');
  const out = execFileSync(process.execPath, ['--import', FAKE, CHECK, 'check'], {
    env: { ...process.env, STATE_FILE: STATE, CHECK_NOW: now, GOVEE_API_KEY: 'fake', NTFY_TOPIC: 'fake-topic', FAKE_COVER: cover, FAKE_LOG: LOG, ALERT_MODE: 'live' },
    encoding: 'utf8',
  });
  const calls = JSON.parse(fs.readFileSync(LOG, 'utf8'));
  return { out, calls, state: JSON.parse(fs.readFileSync(STATE, 'utf8')) };
}
const controls = (calls) => calls.filter((c) => c.url.includes('/device/control')).map((c) => c.body.payload.capability);
const alerts = (calls) => calls.filter((c) => c.url === 'https://ntfy.sh/' || c.url === 'https://ntfy.sh');
// Mid-December 2026 over Victoria (times in UTC): 10:55 AM local is daylight; 1 AM local, Mars and Jupiter are up.
const DAY = '2026-12-16T18:55:00Z';

test('her test: a light-test Mars show, then an overcast check, goes back to Gumdrops', () => {
  fs.writeFileSync(STATE, JSON.stringify({ lights: { mode: 'show', looks: ['mars'], test: true }, alerted: { looks: [] } }));
  const r = runCheck({ now: DAY, cover: 'OVC' });
  const c = controls(r.calls);
  assert.equal(c.length, 1, r.out);
  assert.equal(c[0].instance, 'lightScene'); // the fake Govee has Christmas Gumdrops as a built-in scene
  assert.equal(r.state.lights.mode, 'gumdrops');
  assert.equal(alerts(r.calls).length, 0);
  // The next check, still overcast, changes nothing.
  const again = runCheck({ now: DAY, cover: 'OVC' });
  assert.equal(controls(again.calls).length, 0, again.out);
});

test('night: clearing paints the planets up and alerts once; clouds go back to Gumdrops', () => {
  const night = '2026-12-17T09:00:00Z';
  fs.writeFileSync(STATE, JSON.stringify({ lights: { mode: 'gumdrops', looks: [] }, alerted: { looks: [] } }));
  const clear = runCheck({ now: night, cover: 'SKC' });
  assert.equal(clear.state.lights.mode, 'show', clear.out);
  assert.ok(clear.state.lights.looks.length > 0);
  assert.ok(controls(clear.calls).some((x) => x.instance === 'segmentedColorRgb'));
  assert.equal(alerts(clear.calls).length, 1);
  // Same sky a few minutes later: no repaint, no second alert.
  const same = runCheck({ now: '2026-12-17T09:05:00Z', cover: 'SKC' });
  assert.equal(controls(same.calls).length, 0, same.out);
  assert.equal(alerts(same.calls).length, 0);
  // Clouds come in.
  const cloudy = runCheck({ now: '2026-12-17T09:30:00Z', cover: 'BKN' });
  assert.equal(cloudy.state.lights.mode, 'gumdrops', cloudy.out);
  assert.deepEqual(controls(cloudy.calls).map((x) => x.instance), ['lightScene']);
});
