// The clear/cloudy reading for "now": Victoria airport METAR first, then Open-Meteo current, then the
// hourly forecast. fetch is faked; nothing reaches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { metarCloud, fetchCloudNow, withCloudNow } from '../src/data.mjs';

const NOW = new Date('2026-12-16T05:30:00Z');
const metar = (time, clouds, rawOb) => ({ reportTime: time, clouds, rawOb });
function fake({ metars, metarStatus = 200, om, omStatus = 200 }) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('aviationweather.gov')) return { ok: metarStatus === 200, status: metarStatus, json: async () => metars };
    if (u.includes('open-meteo.com')) return { ok: omStatus === 200, status: omStatus, json: async () => om };
    throw new Error(`unexpected fetch ${u}`);
  };
}

test('METAR cover codes become percent, cloudiest layer wins', () => {
  assert.equal(metarCloud(metar('x', [], 'METAR CYYJ 160500Z VRB02KT 20SM SKC 01/01 A3021')), 0);
  assert.equal(metarCloud(metar('x', [{ cover: 'CLR' }])), 0);
  assert.equal(metarCloud(metar('x', [{ cover: 'FEW', base: 4600 }, { cover: 'SCT', base: 20000 }])), 44);
  assert.equal(metarCloud(metar('x', [{ cover: 'FEW' }, { cover: 'BKN' }])), 75);
  assert.equal(metarCloud(metar('x', [{ cover: 'OVC' }])), 100);
  assert.equal(metarCloud(metar('x', [], 'METAR CYYJ 160500Z 00000KT')), null); // no cloud group: unknown, not clear
});

test('a recent CYYJ report is used, newest first', async () => {
  fake({ metars: [
    metar('2026-12-16T04:00:00.000Z', [{ cover: 'BKN' }], 'old'),
    metar('2026-12-16T05:00:00.000Z', [], 'METAR CYYJ 160500Z VRB02KT 20SM SKC 01/01 A3021'),
  ] });
  const r = await fetchCloudNow(NOW, () => 100);
  assert.equal(r.cloud, 0);
  assert.equal(r.source, 'CYYJ observation');
  assert.equal(r.fallback, undefined);
});

test('a stale report falls back to Open-Meteo current', async () => {
  fake({ metars: [metar('2026-12-16T03:30:00.000Z', [], 'SKC')], om: { current: { time: NOW.getTime() / 1000, cloud_cover: 45 } } });
  const r = await fetchCloudNow(NOW, () => 100);
  assert.equal(r.cloud, 45);
  assert.equal(r.source, 'Open-Meteo current');
  assert.match(r.fallback, /120 min old/);
});

test('both down: the hourly forecast, then nothing', async () => {
  fake({ metars: [], metarStatus: 502, om: {}, omStatus: 500 });
  const r = await fetchCloudNow(NOW, () => 57);
  assert.equal(r.cloud, 57);
  assert.equal(r.source, 'Open-Meteo hourly forecast');
  const none = await fetchCloudNow(NOW, () => null);
  assert.equal(none.cloud, null);
});

test('withCloudNow swaps the reading in only within 30 minutes of now', () => {
  const f = withCloudNow(() => 57, { cloud: 0 }, NOW);
  assert.equal(f(new Date('2026-12-16T06:00:00Z')), 0);
  assert.equal(f(new Date('2026-12-16T05:00:00Z')), 0);
  assert.equal(f(new Date('2026-12-16T07:00:00Z')), 57);
  assert.equal(withCloudNow(() => 57, { cloud: null }, NOW)(NOW), 57);
});
