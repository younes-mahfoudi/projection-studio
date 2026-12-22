#!/bin/sh
# Runs the tests in headless Chrome and prints the results.
# Optional: CHROME=/path/to/chrome PORT=8123
set -eu
cd "$(dirname "$0")/.."

port=${PORT:-8123}
chrome=${CHROME:-$(command -v google-chrome || command -v chromium || command -v chromium-browser)}

python3 -m http.server "$port" >/dev/null 2>&1 &
server=$!
trap 'kill $server' EXIT
sleep 1

# The sandbox of Chrome does not work on every CI machine.
sandbox=
if [ -n "${CI:-}" ]; then sandbox=--no-sandbox; fi

report=$(timeout 120 "$chrome" --headless=new $sandbox --enable-unsafe-swiftshader \
  --dump-dom "http://localhost:$port/tests/" 2>/dev/null)

printf '%s\n' "$report" | sed -n '/<pre id="report"/,/<\/pre>/p' | sed -e 's/.*<pre id="report"[^>]*>//' -e 's/<[^>]*>//g'
case $report in
  *'data-status="passed"'*) ;;
  *) echo "The tests failed or did not finish." >&2; exit 1 ;;
esac
