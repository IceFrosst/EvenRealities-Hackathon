#!/usr/bin/env bash
# Installs (or removes) the daily systemd user timer for the field watch.
# Install it on ONE machine only: two machines would both commit the same files.
#
#   tools/field-watch/install.sh            install and enable, daily at 09:00 local time
#   tools/field-watch/install.sh --remove   disable and delete the timer
set -euo pipefail

name=er-field-watch
unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

if [[ "${1:-}" == "--remove" ]]; then
	systemctl --user disable --now "$name.timer" 2>/dev/null || true
	rm -f "$unit_dir/$name.timer" "$unit_dir/$name.service"
	systemctl --user daemon-reload
	echo "removed $name timer"
	exit 0
fi

node_bin="$(command -v node)"
for tool in git pi-browser-start pi-browser-stop; do
	command -v "$tool" >/dev/null || { echo "missing required command: $tool" >&2; exit 1; }
done
mkdir -p "$unit_dir"

cat >"$unit_dir/$name.service" <<EOF
[Unit]
Description=Even Realities hackathon field watch (builds submitted by other teams)

[Service]
Type=oneshot
WorkingDirectory=$repo
Environment=PATH=$(dirname "$node_bin"):$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=DISPLAY=${DISPLAY:-:0}
Environment=WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-wayland-0}
ExecStart=$node_bin $repo/tools/field-watch/field-watch.mjs
TimeoutStartSec=15min
EOF

cat >"$unit_dir/$name.timer" <<EOF
[Unit]
Description=Daily Even Realities hackathon field watch

[Timer]
OnCalendar=*-*-* 09:00:00
Persistent=true

[Install]
WantedBy=timers.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now "$name.timer"
systemctl --user list-timers "$name.timer" --no-pager
echo "run now:  systemctl --user start $name.service"
echo "logs:     journalctl --user -u $name.service"
