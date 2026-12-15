#!/usr/bin/env bash
# emulator-suites.sh <avd> <out dir> <library...>
# Cold-boots the AVD in its own cgroup (emulator) with the flags of runtime-tests-android.yml, reads the cgroup at
# boot_completed (<out>/boot.marks), then runs each library with run-suite.sh on the same emulator.
set -uo pipefail
avd=$1 out=$2
shift 2
here=$(cd "$(dirname "$0")" && pwd)
serial='emulator-5554'
cg=emulator
mkdir -p "$out"
adb start-server >/dev/null
marks=$out/boot.marks

"$here/cgroup.sh" init "$cg"
"$here/cgroup.sh" stat "$cg" start >"$marks"
"$here/cgroup.sh" exec "$cg" "$ANDROID_HOME/emulator/emulator" -avd "$avd" -port 5554 -no-snapshot -no-window \
  -gpu swiftshader_indirect -noaudio -no-boot-anim -camera-back none >"$out/emulator.log" 2>&1 &
emulator=$!
booted=0
for _ in $(seq 1 1200); do
  if [[ "$(adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; then
    booted=1
    break
  fi
  sleep 0.5
done
"$here/cgroup.sh" stat "$cg" booted >>"$marks"
if [[ $booted != 1 ]]; then
  echo "the emulator did not boot" >&2
  tail -n 50 "$out/emulator.log" >&2
  "$here/cgroup.sh" kill "$cg"
  wait "$emulator"
  exit 1
fi
adb -s "$serial" shell input keyevent 82

status=0
for lib in "$@"; do
  echo "::group::$lib on the emulator"
  "$here/run-suite.sh" "$cg" "$serial" "$lib" "$out" || status=1
  echo "::endgroup::"
done
"$here/cgroup.sh" stat "$cg" finish >>"$marks"
adb -s "$serial" emu kill >/dev/null 2>&1
sleep 5
"$here/cgroup.sh" kill "$cg"
wait "$emulator"
exit "$status"
