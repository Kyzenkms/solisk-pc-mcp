#!/bin/bash
set -eu
# Run via xvfb-run only. This private X server contains a single synthetic window.
export SOLISK_TEST_XVFB=1 XDG_SESSION_TYPE=x11
unset WAYLAND_DISPLAY
export MCP_CONFIG_PATH="$RUNNER_TEMP/demo-config.json"
openbox >/dev/null 2>&1 &
sleep 1
xsetroot -solid '#102b32'
xterm -T 'Solisk   /   Workspace' -fa 'DejaVu Sans Mono' -fs 16 -bg '#091619' -fg '#8debd7' -geometry 46x14+245+140 -e bash -c 'printf "\n   SOLISK   /   LINUX\n\n   Desktop layout demo\n\n   01    Left half\n   02    Right half\n   03    Center\n\n   Preview  >  Apply  >  Measure\n"; sleep 35' &
sleep 1
node test/desktop-demo.js
