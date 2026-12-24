# Bright Planets

Watches the sky over Victoria, BC **right now** and sets the patio lights to match, with a push notification through
[ntfy](https://ntfy.sh) when something new is up in a clear sky. There are no forecasts: every check looks only at
this moment.

## What it watches
- Bright planets: Venus, Jupiter, Mars (when brighter than magnitude 1.0) and Saturn (brighter than 1.2), at least 10° up.
- A full moon (within 12 hours of exactly full) at least 10° up.
- Meteor showers on their peak night, with the radiant at least 20° up: Quadrantids, Lyrids, Eta Aquariids,
  Southern Delta Aquariids, Perseids, Orionids, Leonids, Geminids.
- A partial or total lunar eclipse in progress, with the moon up.

Northern lights and solar eclipses are not watched for now (both relied on looking ahead).

## How a check works
Each check (`check` or `lights`, they're the same) does this:
1. **Cloud cover now:** the latest observation at Victoria International (CYYJ) from
   [aviationweather.gov](https://aviationweather.gov/data/api/) (FEW = 19%, SCT = 44%, BKN = 75%, OVC = 100%,
   cloudiest layer; ignored when over 90 minutes old), or Open-Meteo's current cloud cover if that can't be used.
2. **What's up now:** positions computed locally with [astronomy-engine](https://github.com/cosinekitty/astronomy).
   Dark means the sun is more than 6° below the horizon.
3. **What the lights should be:**

   | Sky now | Lights |
   | --- | --- |
   | Dark, clear (under `CLOUD_MAX`), something up | a bulb for each thing up, night blue left of the pillar |
   | Dark, clear, nothing up | the whole string night blue |
   | Cloudy, or daylight | Christmas Gumdrops |
   | Cloud cover unknown (both sources down) | left as they are |

4. **Only changes the lights when that answer changes** from what was last set (kept in `state/sent.json`). So when a
   planet rises its bulb comes on next to the ones already lit, when one sets its bulb goes dark, and when clouds come
   in the whole string goes to Christmas Gumdrops. A check that finds nothing different leaves the lights alone, so
   if you turn them off by hand they stay off until the sky changes.
5. **Notification** (ntfy priority 4) when something new is visible in a clear, dark sky: a planet rises while it's
   clear, or the sky clears with things up. It lists everything up now and where to look. The same sky doesn't alert
   twice; if clouds come and go, the clearing alerts again. No buttons.

The checks are started by dispatches at about :07, :17 and :47 past each hour.

## Patio lights
The patio string is a Govee H7038 with 45 bulbs. Since it was re-hung on 2026-12-17 it runs from the plug corner out to
bulb 20 at the far end and turns back alongside itself to bulb 30, so along the patio from the far end the bulbs run
19, 20, 18, 21, 17, 22, 16, 23, 15, 24, 14, 25, 13, 26, 12, 27, 11, 28, 10, 29, 30, 9, 8, then 7 to 1 and 31 to 45 at
the plug end. A pillar stands between bulb 24 and bulb 14, after the
first 10 spots.
- Right of the pillar, each event that's up lights its spot, going from the pillar toward the far end: moon 24 white,
  Venus 15 pink, Jupiter 23 orange, Mars 16 red, Saturn 22 yellow, meteor shower 17 icy blue, (northern lights 21
  green), eclipse 18 purple. Spots with nothing up, and 20 and 19, are dark.
- Left of the pillar is night blue `#030420`.
- Christmas Gumdrops is looked for among your DIY scenes, then your snapshots, then Govee's built-in scenes. If none
  has that name, the lights turn off instead and the run log lists every name it found.

Colours and each event's spot are in `src/colors.mjs`. The patio order is kept by the home light hub, so after a re-hang
change it there; each check first copies it to `state/patio-order.json` (and uses the last copy when the hub doesn't
answer). That needs the repository secrets `LIGHT_HUB_URL` and `LIGHT_HUB_TOKEN`; without them the saved copy is used. Needs the repository secret `GOVEE_API_KEY`. Set the repository
variable `LIGHTS` to `off` to leave the lights alone (alerts still go out).

### Light test
Actions > Sky check > Run workflow, Command `light-test`. Tick the events to show (none ticked = what's up now), and
optionally try other colours in the colours box, like `venus=#00ff00, mars=#ff2000, sky=#030420`. It paints them,
records them as the current show, and finishes. The next check then sets the lights to whatever the real sky calls
for (so on a cloudy day, Christmas Gumdrops).

## Manual runs
Actions > Sky check > Run workflow:
- `check` (or `lights`): a real check, as above.
- `dry-run`: logs what a check would do, changes nothing and sends nothing.
- `light-test`: see above.
- `govee-check`: checks the Govee key and that Christmas Gumdrops can be found. Changes nothing.
- `say`: sends the text in the event box as a TEST notification.

Locally: `npm ci && NTFY_TOPIC=... node src/check.mjs dry-run`. Add `CHECK_NOW=2026-12-17T09:00:00Z` to try another time.

## Settings
Repository secrets: `NTFY_TOPIC` (the ntfy topic; without it nothing is sent) and `GOVEE_API_KEY`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `ALERT_MODE` | `live` | `test` labels every alert TEST |
| `CLOUD_MAX` | `50` | clear means cloud cover under this percent |
| `LIGHTS` | `on` | `off` leaves the lights alone |

## Tests
`npm test` checks the bulb layout, the cloud reading, the Govee pacing and scene lookup, and whole check runs (a light
test Mars show followed by an overcast check, a night clearing and clouding over) with the network faked, so nothing
reaches the real lights.
