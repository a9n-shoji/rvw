#!/usr/bin/env bash
# usage: publish.sh <html> <refs.json> [rvw://walkthrough/<id> to update in place]
# Works from any cwd: relative paths are taken from where you are (this script never cd's).
# The PR, its local clone and the database come from rvw itself, not from cwd.
# RVW = how to call the CLI (default: rvw), e.g. RVW="node /path/to/rvw/dist/cli.mjs".
set -euo pipefail
[ $# -ge 2 ] || { echo "usage: publish.sh <html> <refs.json> [rvw://walkthrough/<id>]" >&2; exit 2; }
html=$1 refs=$2 uri=${3:-}
for f in "$html" "$refs"; do [ -f "$f" ] || { echo "publish.sh: no such file: $f" >&2; exit 2; }; done
RVW=${RVW:-rvw}
if [ -n "$uri" ]; then
  # update takes the same JSON without the pullRequest key
  node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));delete j.pullRequest;process.stdout.write(JSON.stringify(j))' < "$refs" |
    $RVW walkthrough update "$uri" --html "$html" --stdin --json
else
  $RVW walkthrough publish --html "$html" --stdin --json < "$refs"
fi
