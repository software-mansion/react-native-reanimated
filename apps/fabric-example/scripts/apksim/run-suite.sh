#!/usr/bin/env bash
# run-suite.sh <cgroup> <serial> <library> <out dir> [driver args...]
# Runs one ReJest library with the ReleaseRuntimeTests APK already built, from apps/fabric-example, with --full as
# the nightly does. The device cgroup is read when the run begins, when the driver logs "start sent" and
# "run finished", and when it ends: <out>/<library>.{log,marks,mem,status}.
set -uo pipefail
cg=$1 serial=$2 lib=$3 out=$4
shift 4
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"
log=$out/$lib.log marks=$out/$lib.marks
: >"$log"
"$here/cgroup.sh" stat "$cg" begin >>"$marks"
"$here/cgroup.sh" sample "$cg" "$out/$lib.mem" &
sampler=$!
node --experimental-strip-types scripts/runtime-tests-server.mts --launch --platform android \
  --configuration ReleaseRuntimeTests --skip-build --full --connect-timeout 900 --idle-timeout 900 \
  --serial "$serial" --library "$lib" "$@" 2>&1 |
  while IFS= read -r line; do
    printf '%s\n' "$line" | tee -a "$log"
    case $line in
      *'start sent'*) "$here/cgroup.sh" stat "$cg" test_start >>"$marks" ;;
      *'run finished in'*) "$here/cgroup.sh" stat "$cg" test_end >>"$marks" ;;
    esac
  done
status=${PIPESTATUS[0]}
"$here/cgroup.sh" stat "$cg" end >>"$marks"
kill "$sampler"
wait "$sampler"
echo "$status" >"$out/$lib.status"
exit "$status"
