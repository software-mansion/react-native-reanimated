#!/bin/bash

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

PATHS=()
TSC_ARGS=()
EXACT_OPTIONAL_PROPERTY_TYPES=true

while [ "$#" -gt 0 ]; do
  case "$1" in
    --customConditions)
      if [ "$#" -lt 2 ]; then
        echo "Missing value for --customConditions" >&2
        exit 1
      fi
      TSC_ARGS+=("--customConditions" "$2")
      shift 2
      ;;
    --exactOptionalPropertyTypes)
      if [ "$#" -lt 2 ] || { [ "$2" != true ] && [ "$2" != false ]; }; then
        echo "--exactOptionalPropertyTypes takes true or false" >&2
        exit 1
      fi
      EXACT_OPTIONAL_PROPERTY_TYPES="$2"
      shift 2
      ;;
    *)
      PATHS+=("$1")
      shift
      ;;
  esac
done

FILES=()
TSTYCHE_FILES=()
TSTYCHE_DIR=""

for path in "${PATHS[@]}"; do
  if [ -d "$path" ]; then
    for file in "$path"/*.ts "$path"/*.tsx "$path"/*.d.ts; do
      if [ -f "$file" ]; then
        case "$file" in
          *.tst.ts | *.tst.tsx)
            if [ -n "$TSTYCHE_DIR" ] && [ "$TSTYCHE_DIR" != "$path" ]; then
              echo "TSTyche tests must sit in one directory, found $TSTYCHE_DIR and $path" >&2
              exit 1
            fi
            TSTYCHE_DIR="$path"
            TSTYCHE_FILES+=("$file")
            ;;
          *) FILES+=("$file") ;;
        esac
      fi
    done
  else
    FILES+=("$path")
  fi
done

STATUS=0

check_types() {
  local suffixes="$1"
  yarn tsc --noEmit --target es6 --module ESNext --jsx react-native --skipLibCheck true --allowSyntheticDefaultImports true --moduleResolution bundler --esModuleInterop true --strict true --exactOptionalPropertyTypes "$EXACT_OPTIONAL_PROPERTY_TYPES" --forceConsistentCasingInFileNames true --moduleSuffixes "$suffixes" --resolveJsonModule "${TSC_ARGS[@]}" "${FILES[@]}" || STATUS=1
}

if [ ${#FILES[@]} -gt 0 ]; then
  check_types ".native,.ios,.android,"
  check_types ".web,"
fi

# TSTyche reads compiler options only from a tsconfig, so the flag reaches it through an inline one.
check_tstyche_types() {
  local tsconfig="{\"extends\":\"$1\",\"compilerOptions\":{\"exactOptionalPropertyTypes\":$EXACT_OPTIONAL_PROPERTY_TYPES}}"
  "$ROOT_DIR/node_modules/.bin/tstyche" --tsconfig "$tsconfig" "${TSTYCHE_FILES[@]}" || STATUS=1
}

# TSTyche resolves paths and its config file relative to the working
# directory, so invoke the binary directly with package-relative paths.
# The first run checks against the native type surface (the tsconfig.json
# beside the tests); a second run with tsconfig.web.json mirrors the web
# moduleSuffixes pass above.
if [ -n "$TSTYCHE_DIR" ]; then
  if [ ! -f "$TSTYCHE_DIR/tsconfig.json" ]; then
    echo "TSTyche tests need a tsconfig.json beside them in $TSTYCHE_DIR" >&2
    exit 1
  fi
  check_tstyche_types "./$TSTYCHE_DIR/tsconfig.json"
  if [ -f "$TSTYCHE_DIR/tsconfig.web.json" ]; then
    check_tstyche_types "./$TSTYCHE_DIR/tsconfig.web.json"
  fi
fi

exit $STATUS
