#!/bin/zsh
# Runs the Stop lights listener (src/stop-listener.mjs) for launchd (com.chelsey.bright-planets.stop-listener).
# Settings come from ~/.config/bright-planets/listener.env (not in git, chmod 600):
#   NTFY_TOPIC=...      the alert topic (the GitHub secret of the same name)
#   GOVEE_API_KEY=...   the Govee key (the GitHub secret of the same name)
# The Cheesely gh token is used only to read state/sent.json; the Mac's active gh account isn't changed.
cfg="$HOME/.config/bright-planets/listener.env"
if [[ -r "$cfg" ]]; then set -a; source "$cfg"; set +a; fi
if [[ -z "$NTFY_TOPIC$NTFY_STOP_TOPIC" || -z "$GOVEE_API_KEY" ]]; then
  echo "$(date -u +%FT%TZ) waiting for NTFY_TOPIC and GOVEE_API_KEY in $cfg"
  sleep 300; exit 1   # launchd starts it again, so filling in the file is enough
fi
export GH_TOKEN="$(/opt/homebrew/bin/gh auth token -u Cheesely 2>/dev/null)"
cd "${0:A:h}/.." && exec /opt/homebrew/bin/node src/stop-listener.mjs
