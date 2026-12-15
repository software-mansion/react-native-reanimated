#!/usr/bin/env bash
# cgroup.sh init|exec|stat|sample|kill <name> ...
# Device processes (emulator, or the android CLI with apksim and its engines) run in their own cgroup v2
# leaf, $CG_ROOT/<name>, so their CPU time and memory can be read apart from the driver and adb.
#   init <name>                 create the leaf
#   exec <name> <command...>    move this shell into the leaf, then exec the command
#   stat <name> <label>         print "<label> t=<unix s> usage_usec=.. user_usec=.. system_usec=.. mem_current=.. mem_peak=.."
#   sample <name> <file>        append "<unix s> <memory.current>" to the file every second until killed
#   kill <name>                 kill every process in the leaf and wait until it is empty
set -euo pipefail
CG_ROOT=${CG_ROOT:-/sys/fs/cgroup/apksim-proto}
SUDO=${CG_SUDO-sudo}
cmd=$1 name=$2
shift 2
dir=$CG_ROOT/$name

write() {
  echo "$2" | $SUDO tee "$1" >/dev/null
}

case $cmd in
  init)
    $SUDO mkdir -p "$CG_ROOT"
    write "$CG_ROOT/cgroup.subtree_control" +memory
    $SUDO mkdir -p "$dir"
    ;;
  exec)
    write "$dir/cgroup.procs" $$
    exec "$@"
    ;;
  stat)
    peak=0
    [[ -r $dir/memory.peak ]] && peak=$(<"$dir/memory.peak")
    printf '%s t=%s %s mem_current=%s mem_peak=%s\n' "$1" "$(date +%s.%N)" \
      "$(awk '$1 ~ /^(usage|user|system)_usec$/ { printf "%s=%s ", $1, $2 }' "$dir/cpu.stat")" \
      "$(<"$dir/memory.current")" "$peak"
    ;;
  sample)
    while :; do
      printf '%s %s\n' "$(date +%s.%N)" "$(<"$dir/memory.current")" >>"$1"
      sleep 1
    done
    ;;
  kill)
    write "$dir/cgroup.kill" 1
    for _ in $(seq 1 100); do
      grep -q 'populated 0' "$dir/cgroup.events" && exit 0
      sleep 0.2
    done
    echo "cgroup $name still has processes" >&2
    exit 1
    ;;
  *)
    echo "unknown command $cmd" >&2
    exit 2
    ;;
esac
