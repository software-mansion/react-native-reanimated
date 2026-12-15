#!/usr/bin/env bash
# apksim-suite.sh <library> <out dir>
# Starts a fresh apksim adbd instance in its own cgroup (apksim-<library>), runs the library with run-suite.sh,
# then kills the instance. A fresh instance per library keeps the next suite from reaching the previous app,
# which survives `adb install -r` under apksim. APKSIM_PRELOAD becomes LD_PRELOAD of adbd and every engine it
# starts; VCLOCK_* and NODRAW_* settings reach them from the environment.
set -uo pipefail
lib=$1 out=$2
here=$(cd "$(dirname "$0")" && pwd)
port=${APKSIM_PORT:-5585}
serial=127.0.0.1:$port
cg=apksim-$lib
mkdir -p "$out"
adb start-server >/dev/null
marks=$out/$lib.marks

"$here/cgroup.sh" init "$cg"
"$here/cgroup.sh" stat "$cg" start >"$marks"
ANDROID_CLI_APKSIM=1 "$here/cgroup.sh" exec "$cg" env ${APKSIM_PRELOAD:+"LD_PRELOAD=$APKSIM_PRELOAD"} \
  android --no-metrics apksim -- adbd --port "$port" --headless --instance ci >"$out/$lib.adbd.log" 2>&1 &
adbd=$!
ready=0
for _ in $(seq 1 300); do
  adb connect "$serial" >/dev/null 2>&1
  if [[ "$(adb -s "$serial" shell getprop ro.droidsim 2>/dev/null | tr -d '\r')" == 1 ]]; then
    ready=1
    break
  fi
  sleep 0.2
done
"$here/cgroup.sh" stat "$cg" ready >>"$marks"
if [[ $ready != 1 ]]; then
  echo "apksim adbd did not become ready" >&2
  cat "$out/$lib.adbd.log" >&2
  echo 1 >"$out/$lib.status"
  "$here/cgroup.sh" kill "$cg"
  wait "$adbd"
  exit 1
fi

"$here/run-suite.sh" "$cg" "$serial" "$lib" "$out" --host 127.0.0.1
status=$?
adb disconnect "$serial" >/dev/null 2>&1
"$here/cgroup.sh" kill "$cg"
wait "$adbd"
exit "$status"
