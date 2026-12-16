# Bright Planets

Sends a push notification through [ntfy](https://ntfy.sh) when something worth seeing is in the sky over Victoria, BC, and the cloud cover is under 50%: the sky right now (the Victoria airport's weather observation) for "clear now" and the night-blue patio glow, the hourly forecast for later hours.

## What it watches
- Bright planets: Venus, Jupiter, Mars (when brighter than magnitude 1.0) and Saturn (brighter than 1.2), at least 10° up while it's dark.
- Meteor shower peak nights: Quadrantids, Lyrids, Eta Aquariids, Southern Delta Aquariids, Perseids, Orionids, Leonids, Geminids.
- Northern lights: NOAA's 3-day Kp forecast at Kp 6 or more during dark hours.
- Eclipses: partial and total lunar eclipses with the moon up, and solar eclipses visible from Victoria.
- Full moons, including supermoons (under 361,000 km).

## How it works
- Runs on GitHub Actions every hour, at about 7 minutes past.
- Sky positions are computed locally with [astronomy-engine](https://github.com/cosinekitty/astronomy). Cloud cover right now comes from the latest METAR at Victoria International (CYYJ) via [aviationweather.gov](https://aviationweather.gov/data/api/) (FEW = 19%, SCT = 44%, BKN = 75%, OVC = 100%, cloudiest layer; ignored when over 90 minutes old), falling back to Open-Meteo's current cloud cover, then its hourly forecast. Forecast cloud cover for later hours comes from [Open-Meteo](https://open-meteo.com). Aurora forecast from [NOAA SWPC](https://www.swpc.noaa.gov). All free, no keys.
- Every hourly check that finds something at least 10 degrees up in a dark, clear sky sends an alert, so on a clear night one comes each hour. There's no limit on repeats for now. Each alert names what's up now and what comes up later in that part of the night (the evening and night, or the morning from 4 AM until it gets light). Light shows and the time of the last alert are kept in `state/sent.json`.
- Alerts go at ntfy priority 4 (high) so they pop up.
- Each alert says what to look at, where, the best time, cloud cover then, and how long good viewing lasts.

## Patio lights
The patio string is a Govee H7038 with 45 bulbs, folded back on itself at bulb 12, so along the patio from the far end
the bulbs run 12, 11, 13, 10, 14, 9, 15, 8, 16, 7, 17, 6, 18, 5, 19, 4, 20, 3, 21, 2, 22, 1, then 23 to 45.
A pillar stands between bulb 7 and bulb 17.
- **Something up:** each alert lights the bulbs of the events it names, and each one that is up lights one bulb right of the pillar.
  The events take the 8 spots next to the pillar, side by side, going from the pillar toward the far end: moon 7 white
  (right next to the pillar), Venus 16 pink, Jupiter 8 orange, Mars 15 red, Saturn 9 yellow, meteor shower 14 icy blue,
  northern lights 10 green, eclipse 13 purple. The two far-end spots (11 and 12) are dark. Event spots with nothing up are dark.
- **Left of the pillar** (17, 6, 18, 5, 19, 4, 20, 3, 21, 2, 22, 1 and 23 to 45): night blue `#030420` whenever Bright Planets
  sets the lights, both during a show and in the clear-night glow.
- **Clear, nothing up:** on a dark, clear night the whole string glows night blue `#030420`, so a clear sky is never dark.
- **Cloudy, or daylight:** the lights go back to how they were (off if they were off, otherwise the "Christmas Gumdrops" scene).
  That name is looked for among your DIY scenes, then your snapshots, then Govee's built-in scenes. If none has it,
  the run logs a warning listing every name it found and turns the lights off, so a show never stays on by mistake.

A light check runs every 30 minutes from 5 PM to 10 AM. One "Patio lights on" notification goes out the first time the
lights come on each night.

Colours and bulb numbers are all in `src/colors.mjs`, with the night blue as `SKY`. Moving or pulsing bulbs can't be driven from here (Govee allows
about 10 changes a minute, and nothing runs between checks), so meteor showers and northern lights play a Govee
DIY scene called "Meteor" or "Aurora" if one exists in the Govee app, and a plain bulb otherwise.

Stopping a show:
- **Stop lights** on an alert drops the bulbs of the events it named. On the "Patio lights on" notification it ends
  the show and the night-blue glow. The tap posts an id to the ntfy topic `<alert topic>-stop`. The Stop lights listener on
  Chelsey's Mac (below) puts the lights back within a few seconds; the next light check also reads the tap. No secret
  is in the notification: anyone who knows the topic can only stop a show.
- Changing the lights yourself while a show plays (turning them off, picking a colour or white, changing brightness)
  ends the show and the night-blue glow and leaves your setting alone. Switching straight to another scene may not be noticed.
- Either way, the lights stay off only until the next hourly alert, which turns the bulbs back on. A tap only counts
  against lights that were on before it, so an earlier tap doesn't stop the lights a later alert brought back.
- Every alert paints all the bulbs again, even when the show is already on: the string is shared with the BudgetPlus
  fridge (Christmas lights, task lights), and Govee doesn't report bulb colours, so a repaint by something else can't
  be noticed between checks.

Needs the repository secret `GOVEE_API_KEY`. Set the variable `LIGHTS` to `off` to stop the shows.

### Stop lights listener (on the Mac)
The light checks run every 30 minutes, so on their own a tap could wait up to half an hour, and a tap counted only
when the saved state still had a show on (a light test whose run was cancelled, for one, left its lights on with
nothing in the state to stop). So a small listener on Chelsey's Mac keeps an ntfy stream open on the stop topic and,
within a few seconds of a tap, puts the lights back itself (`src/stop-listener.mjs`, same Govee pacing and retries as
the light checks):
- off, if a show is on and the lights were off before it; nothing, if they're already off;
- otherwise the after-show scene ("Christmas Gumdrops"), or off if it can't be found.

It does this whatever `state/sent.json` says, so a tap stops whatever is lit. It only reads the state (from main, with
the Cheesely gh token) and never writes it; a tap on an alert is echoed as a tap on that night's "Patio lights on" notice,
so the next light check ends the whole show and glow for the night instead of painting it back. Taps more than 10
minutes old are ignored (a later alert may have turned the lights back on).

It's the launchd agent `com.chelsey.bright-planets.stop-listener` (`launchd/`), started at login and restarted if it
stops. **It only works while the Mac is awake**; asleep or off, a tap waits for the next light check as before.
Log: `~/Library/Logs/bright-planets/stop-listener.log`. Settings go in `~/.config/bright-planets/listener.env`
(never in git): `NTFY_TOPIC=` and `GOVEE_API_KEY=`, the same values as the GitHub secrets. Until both are filled in it
logs "waiting" and checks again every 5 minutes. Install or reload:

```
cp launchd/com.chelsey.bright-planets.stop-listener.plist ~/Library/LaunchAgents/
launchctl bootout gui/$(id -u)/com.chelsey.bright-planets.stop-listener 2>/dev/null
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.chelsey.bright-planets.stop-listener.plist
```

### Light test
Actions > Sky check > Run workflow, Command `light-test`. Tick the events to show (none ticked = tonight's events),
and optionally try other colours in the colours box, like `venus=#00ff00, mars=#ff2000, sky=#030420`.
A TEST notification with Stop lights arrives; a tap puts the lights back within about 10 seconds, or they go back
after 10 minutes.

### Tests
`npm test` checks the bulb layout and the Stop lights listener with the Govee calls faked (nothing reaches the real lights).

## Settings
Repository secrets (never in a file, and masked in run logs):
- `NTFY_TOPIC`: the ntfy topic the alerts go to. Stop lights taps use the same name plus `-stop`. Without it nothing is sent.
- `GOVEE_API_KEY`: the Govee key for the patio lights.

Repository variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `ALERT_MODE` | `live` | `test` labels every alert TEST |
| `CLOUD_MAX` | `50` | alert only when cloud cover is under this percent |
| `KP_MIN` | `6` | minimum forecast Kp for a northern lights alert |

## Manual runs
Actions > Sky check > Run workflow:
- `test-alerts`: one labelled sample of each kind of event.
- `dry-run`: tonight's real check, labelled TEST, plus a summary, ignoring what was already sent.
- `check`: the scheduled check.

Locally: `npm ci && NTFY_TOPIC=... node src/check.mjs dry-run`.
