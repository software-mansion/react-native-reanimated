#!/usr/bin/env bash
# build-fast.sh <out dir>
# Builds the virtual clock (vclock.so, max and skip modes) and the no-draw canvas (nodraw-inject.so + nodraw.jar) from
# fast/. vclock.c needs clang for __attribute__((musttail)).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$1
rm -rf "$out"
mkdir -p "$out/classes"
clang -shared -fPIC -O2 -g -Wall -Wno-pointer-bool-conversion -fno-delete-null-pointer-checks \
  -o "$out/vclock.so" "$here/fast/vclock.c" -ldl -lpthread
clang -shared -fPIC -O2 -Wall -o "$out/nodraw-inject.so" "$here/fast/nodraw-inject.c"

platform=$(find "$ANDROID_HOME/platforms" -maxdepth 2 -name android.jar | sort -V | tail -n 1)
build_tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 | sort -V | tail -n 1)
echo "android.jar: $platform, build tools: $build_tools"
mapfile -t sources < <(find "$here/fast/nodraw" -name '*.java')
javac -source 17 -target 17 -nowarn -cp "$platform" -d "$out/classes" "${sources[@]}"
mapfile -t classes < <(find "$out/classes" -name '*.class')
bash "$build_tools/d8" --min-api 34 --lib "$platform" --output "$out" "${classes[@]}"
python3 -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1], "w").write(sys.argv[2], "classes.dex")' "$out/nodraw.jar" "$out/classes.dex"
ls -l "$out"
