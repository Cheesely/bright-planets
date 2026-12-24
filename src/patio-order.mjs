// Refreshes state/patio-order.json: which bulb sits where along the patio, from the far end.
//
// The home light hub keeps the real order (change it there after a re-hang). This runs before each check, asks the
// hub, and saves its answer; the workflow commits the file when it changed. Hub not set up, down, or an odd answer =
// the file stays as it was, so checks keep working on the last order the hub gave. Never fails the run.
//
// Usage: node src/patio-order.mjs
// Env:   LIGHT_HUB_URL, LIGHT_HUB_TOKEN (secrets; both unset = nothing to ask), GOVEE_DEVICE, PATIO_ORDER_FILE.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ORDER_FILE = process.env.PATIO_ORDER_FILE || fileURLToPath(new URL('../state/patio-order.json', import.meta.url));
const BULBS = 45;
const TIMEOUT_MS = 5000;

// Every bulb exactly once, or it isn't used.
export const isOrder = (o) => Array.isArray(o) && o.length === BULBS && new Set(o).size === BULBS
  && o.every((n) => Number.isInteger(n) && n >= 1 && n <= BULBS);

export const readOrder = () => JSON.parse(fs.readFileSync(ORDER_FILE, 'utf8'));

export async function refreshOrder() {
  const url = (process.env.LIGHT_HUB_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.LIGHT_HUB_TOKEN || '').trim();
  if (!url || !token) return 'light hub not set up, using the saved order';
  const device = process.env.GOVEE_DEVICE || '11:60:D7:32:34:39:4C:47';
  try {
    const res = await fetch(`${url}/layout?target=${encodeURIComponent(device)}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return `light hub answered ${res.status}, using the saved order`;
    const { order } = await res.json();
    if (!isOrder(order)) return 'light hub sent an order that is not every bulb once, using the saved one';
    if (order.join() === readOrder().join()) return 'same as the light hub';
    fs.writeFileSync(ORDER_FILE, `[${order.join(', ')}]\n`);
    return 'updated from the light hub';
  } catch {
    return 'light hub did not answer, using the saved order';   // no address in the log: this repository is public
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`patio order: ${await refreshOrder()}`);
