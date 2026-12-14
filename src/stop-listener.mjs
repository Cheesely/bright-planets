// Stop lights listener: runs on Chelsey's Mac (launchd agent com.chelsey.bright-planets.stop-listener) and
// acts on a "Stop lights" tap within seconds, instead of waiting for the next half-hourly light check.
//
// It keeps one ntfy JSON stream open on the stop topic (<NTFY_TOPIC>-stop). When a tap arrives it puts the
// patio lights back straight away, with the same Govee pacing and retries as the light checks (src/lights.mjs):
//   - off, if the saved state says a show is on and the lights were off before it;
//   - nothing, if Govee says they're already off;
//   - otherwise the after-show scene ("Christmas Gumdrops"), or off if that scene can't be found.
// It does this whatever the saved state says, so a tap also stops lights the state calls finished (a light
// test whose run was cancelled, a show the state lost track of).
//
// The saved state (state/sent.json on main) is only read, never written: the GitHub run keeps it. So that the
// next light check doesn't paint a show back on, a tap on an alert is echoed as a tap on that night's
// "Patio lights on" notice (the display id), which ends the show and the night-blue glow for the night.
// Taps older than MAX_TAP_AGE_MS (say, made while the Mac slept) are ignored: a later alert may have
// brought the lights back since.
//
// Env: NTFY_TOPIC (or NTFY_STOP_TOPIC), NTFY_SERVER (default https://ntfy.sh), GOVEE_API_KEY,
//      GH_TOKEN (optional, to read the saved state), STATE_REPO (default Cheesely/bright-planets).
import * as realLights from './lights.mjs';

export const MAX_TAP_AGE_MS = 10 * 60e3;
export const ECHO_TAG = 'bp-listener';
const SERVER = process.env.NTFY_SERVER || 'https://ntfy.sh';
const STOP_TOPIC = process.env.NTFY_STOP_TOPIC || (process.env.NTFY_TOPIC ? `${process.env.NTFY_TOPIC}-stop` : null);
const REPO = process.env.STATE_REPO || 'Cheesely/bright-planets';
const IDLE_MS = 120e3; // ntfy sends a keepalive every 45 s; nothing for 2 minutes = reconnect
const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const log = (...a) => console.log(stamp(), ...a);

// One line of the ntfy JSON stream as a tap {msgId, id, time (ms)}, or null (keepalive, open, our own echo).
export function parseLine(line) {
  let m;
  try { m = JSON.parse(line); } catch { return null; }
  if (!m || m.event !== 'message' || !m.message) return null;
  if ((m.tags || []).includes(ECHO_TAG)) return null;
  return { msgId: m.id, id: String(m.message).trim(), time: (m.time || 0) * 1000 };
}

// The saved state from main, or null if it can't be read (then the lights are still put back).
export async function fetchState({ token = process.env.GH_TOKEN, repo = REPO } = {}) {
  if (!token) return null;
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/state/sent.json?ref=main`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw', 'User-Agent': 'bright-planets-stop-listener' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return JSON.parse(await res.text());
}

async function postEcho(id) {
  const res = await fetch(`${SERVER}/${STOP_TOPIC}`, { method: 'POST', headers: { Tags: ECHO_TAG }, body: id, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`ntfy ${res.status}`);
}

// Puts the lights back for one tap. Returns what it did: 'old', 'off', 'already-off', 'scene' or 'off-no-scene'.
export async function handleTap(tap, { lights = realLights, loadState = fetchState, echo = postEcho, now = Date.now } = {}) {
  const age = now() - tap.time;
  if (age > MAX_TAP_AGE_MS) { log(`tap "${tap.id}" is ${Math.round(age / 60e3)} min old, ignored`); return 'old'; }
  log(`Stop lights tapped ("${tap.id}")`);
  const state = await loadState().catch((e) => { log(`couldn't read the saved state (${e.message}), putting the lights back anyway`); return null; });
  const d = (state && state.display) || { on: false };
  if (!d.on) log('the saved state has no show on; stopping whatever is lit anyway');

  let did;
  if (d.on && d.wasOn === false) {
    await lights.power(false);
    did = 'off';
  } else if ((await lights.poweredOn()) === false) {
    did = 'already-off';
  } else {
    const r = await lights.restoreAfterShow(true);
    did = r.did;
  }
  log(did === 'off' ? 'lights off (they were off before the show)'
    : did === 'already-off' ? 'lights already off, nothing to do'
    : did === 'scene' ? 'lights back to the after-show scene' : 'after-show scene not found, lights off');

  // Tell the next light check the whole night is stopped, so it doesn't paint the show back on.
  if (d.on && d.id && tap.id !== d.id) {
    await echo(d.id).then(() => log(`recorded the stop for the night (${d.id})`), (e) => log(`couldn't record the stop for the night: ${e.message}`));
  }
  return did;
}

// Keeps the stream open for good, reconnecting with backoff. Taps are handled one at a time, in order.
async function listen() {
  let since = `${Math.floor(Date.now() / 1000) - 60}`; // a tap during a restart isn't lost
  let backoff = 2e3;
  let queue = Promise.resolve();
  const seen = new Set();
  for (;;) {
    const ctrl = new AbortController();
    let idle;
    const kick = () => { clearTimeout(idle); idle = setTimeout(() => ctrl.abort(new Error('no keepalive for 2 minutes')), IDLE_MS); };
    try {
      kick();
      const res = await fetch(`${SERVER}/${STOP_TOPIC}/json?since=${since}`, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`ntfy ${res.status}`);
      log('listening for Stop lights taps');
      backoff = 2e3;
      const dec = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body) {
        kick();
        buf += dec.decode(chunk, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          try { const m = JSON.parse(line); if (m.id && m.event === 'message') since = m.id; } catch {}
          const tap = parseLine(line);
          if (!tap || seen.has(tap.msgId)) continue;
          seen.add(tap.msgId);
          queue = queue.then(() => handleTap(tap)).catch((e) => log(`stop failed: ${e.message}`));
        }
      }
      throw new Error('stream ended');
    } catch (e) {
      log(`ntfy stream dropped (${(e && e.message) || e}), reconnecting in ${backoff / 1000} s`);
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 60e3);
    } finally {
      clearTimeout(idle);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!STOP_TOPIC || !realLights.hasKey()) {
    console.error(`${stamp()} NTFY_TOPIC and GOVEE_API_KEY are needed (see README, "Stop lights listener")`);
    process.exit(78);
  }
  listen();
}
