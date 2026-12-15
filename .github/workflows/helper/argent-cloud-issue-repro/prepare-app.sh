#!/usr/bin/env bash
set -euo pipefail

main() {
  PLAN_FILE="${1:?usage: prepare-app.sh <plan.json> <overlay-dir> <app-dir> [<library-packages-dir>]}"
  OVERLAY_DIR="${2:?usage: prepare-app.sh <plan.json> <overlay-dir> <app-dir> [<library-packages-dir>]}"
  APP_DIR="${3:?usage: prepare-app.sh <plan.json> <overlay-dir> <app-dir> [<library-packages-dir>]}"
  LIBRARY_PACKAGES_DIR="${4:-}"
  ALLOWLIST_FILE="$(dirname "${BASH_SOURCE[0]}")/allowed-dependencies.json"
  REPOSITORY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"

  read_plan
  read_library_packages
  validate_overlay
  validate_extra_dependencies
  export RCT_NEW_ARCH_ENABLED
  if [ "$ARCHITECTURE" = "paper" ]; then RCT_NEW_ARCH_ENABLED=0; else RCT_NEW_ARCH_ENABLED=1; fi

  case "$APP_KIND" in
    rn-cli) scaffold_rn_cli ;;
    expo) scaffold_expo ;;
    *) fail "unknown appKind '$APP_KIND'" ;;
  esac

  write_static_feature_flags
  install_pods
  print_app_dir
}

read_plan() {
  plan() { jq -r "$1" "$PLAN_FILE"; }
  APP_KIND=$(plan '.appKind')
  ARCHITECTURE=$(plan '.architecture')
  RN_VERSION=$(plan '.reactNativeVersion')
  REANIMATED_VERSION=$(plan '.reanimatedVersion // empty')
  WORKLETS_VERSION=$(plan '.workletsVersion // empty')
  EXPO_SDK_VERSION=$(plan '.expoSdkVersion // empty')
  EXTRA_DEPENDENCIES=$(plan '.extraDependencies[] | "\(.name)@\(.version)"')
}

read_library_packages() {
  if [ -z "$LIBRARY_PACKAGES_DIR" ]; then
    LIBRARY_PACKAGES=("react-native-reanimated@$REANIMATED_VERSION")
    if [ -n "$WORKLETS_VERSION" ]; then
      LIBRARY_PACKAGES+=("react-native-worklets@$WORKLETS_VERSION")
    fi
    return
  fi
  LIBRARY_PACKAGES=()
  while IFS= read -r tarball; do
    LIBRARY_PACKAGES+=("$tarball")
  done < <(find "$(cd "$LIBRARY_PACKAGES_DIR" && pwd)" -maxdepth 1 -name 'react-native-*.tgz' | sort)
  [ "${#LIBRARY_PACKAGES[@]}" -gt 0 ] || fail "no library tarballs in $LIBRARY_PACKAGES_DIR"
}

uses_worklets_package() {
  [[ " ${LIBRARY_PACKAGES[*]} " == *react-native-worklets* ]]
}

validate_overlay() {
  [ -d "$OVERLAY_DIR" ] || return 0
  local rejected=0
  while IFS= read -r file; do
    case "$file" in
      App.tsx) ;;
      src/*.ts | src/*.tsx | src/*.js | src/*.jsx | src/*.json) ;;
      *)
        echo "::error::overlay file '$file' is not allowed; only App.tsx and src/**/*.{ts,tsx,js,jsx,json} are copied"
        rejected=1
        ;;
    esac
  done < <(cd "$OVERLAY_DIR" && find . -mindepth 1 \( -type f -o -type l \) | sed 's|^\./||')
  if [ -n "$(find "$OVERLAY_DIR" -type l)" ]; then
    echo "::error::the overlay contains symbolic links"
    rejected=1
  fi
  [ "$rejected" -eq 0 ] || fail "the overlay in $OVERLAY_DIR was rejected"
}

validate_extra_dependencies() {
  local rejected=0
  while IFS= read -r dependency; do
    [ -n "$dependency" ] || continue
    local name="${dependency%@*}"
    local version="${dependency##*@}"
    if ! jq -e --arg name "$name" 'index($name) != null' "$ALLOWLIST_FILE" > /dev/null; then
      echo "::error::dependency '$name' is not in $ALLOWLIST_FILE"
      rejected=1
    fi
    if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([-.+][0-9A-Za-z.-]+)?$ ]]; then
      echo "::error::dependency '$name' must have an exact version, got '$version'"
      rejected=1
    fi
  done <<< "$EXTRA_DEPENDENCIES"
  [ "$rejected" -eq 0 ] || fail "extraDependencies were rejected"
}

scaffold_rn_cli() {
  echo "Scaffolding React Native CLI app with react-native@$RN_VERSION"
  npx @react-native-community/cli init ReproApp \
    --directory "$APP_DIR" \
    --version "$RN_VERSION" \
    --skip-install \
    --install-pods 0 \
    --skip-git-init
  (
    cd "$APP_DIR"
    npm install
    install_library_packages
  )
  write_babel_config
  copy_overlay
}

scaffold_expo() {
  [ -n "$EXPO_SDK_VERSION" ] || fail "expoSdkVersion is required for appKind 'expo'"
  echo "Scaffolding Expo app with SDK $EXPO_SDK_VERSION"
  npx create-expo-app@latest "$APP_DIR" --template "blank-typescript@sdk-$EXPO_SDK_VERSION" --no-install
  (
    cd "$APP_DIR"
    npm install
    npx expo install babel-preset-expo
    install_library_packages
    node -e '
      const fs = require("fs");
      const config = JSON.parse(fs.readFileSync("app.json", "utf8"));
      config.expo.newArchEnabled = process.env.RCT_NEW_ARCH_ENABLED === "1";
      config.expo.ios = { ...(config.expo.ios ?? {}), bundleIdentifier: "com.swmansion.reproapp" };
      fs.writeFileSync("app.json", JSON.stringify(config, null, 2) + "\n");
    '
  )
  write_babel_config
  copy_overlay
  (cd "$APP_DIR" && npx expo prebuild --platform ios --no-install)
}

install_library_packages() {
  local packages=("${LIBRARY_PACKAGES[@]}")
  while IFS= read -r dependency; do
    [ -n "$dependency" ] && packages+=("$dependency")
  done <<< "$EXTRA_DEPENDENCIES"
  echo "Installing ${packages[*]} with lifecycle scripts disabled"
  npm install --ignore-scripts --save-exact "${packages[@]}"
}

write_babel_config() {
  local preset="module:@react-native/babel-preset"
  if [ "$APP_KIND" = "expo" ]; then
    preset="babel-preset-expo"
  fi
  local plugin="react-native-reanimated/plugin"
  if uses_worklets_package; then
    plugin="react-native-worklets/plugin"
  fi
  local plugin_entry="'$plugin'"
  if has_autoworkletization_config react-native-reanimated; then
    local configs="require('react-native-reanimated/autoworkletization')"
    add_gesture_handler_autoworkletization_config
    if has_autoworkletization_config react-native-gesture-handler; then
      configs+=", require('react-native-gesture-handler/autoworkletization')"
    fi
    plugin_entry="['$plugin', { autoworkletization: [$configs] }]"
  fi
  cat > "$APP_DIR/babel.config.js" <<BABEL
module.exports = {
  presets: ['$preset'],
  plugins: [$plugin_entry],
};
BABEL
}

add_gesture_handler_autoworkletization_config() {
  local package_dir="$APP_DIR/node_modules/react-native-gesture-handler"
  if [ ! -d "$package_dir" ] || has_autoworkletization_config react-native-gesture-handler; then
    return 0
  fi
  local patch
  patch=$(find "$REPOSITORY_DIR/.yarn/patches" -name 'react-native-gesture-handler-*-autoworkletization.patch' | head -n 1)
  [ -n "$patch" ] || return 0
  (
    cd "$package_dir"
    GIT_CEILING_DIRECTORIES="$(dirname "$PWD")" git apply --include='autoworkletization/*' "$patch"
  )
}

has_autoworkletization_config() {
  [ -f "$APP_DIR/node_modules/$1/autoworkletization/index.js" ]
}

copy_overlay() {
  if [ -d "$OVERLAY_DIR" ] && [ -n "$(ls -A "$OVERLAY_DIR")" ]; then
    echo "Copying overlay files from $OVERLAY_DIR:"
    (cd "$OVERLAY_DIR" && find . -type f)
    cp -R "$OVERLAY_DIR"/. "$APP_DIR"/
  fi
}

write_static_feature_flags() {
  PLAN_FILE="$PLAN_FILE" APP_DIR="$APP_DIR" node -e '
    const fs = require("fs");
    const path = require("path");
    const appDir = process.env.APP_DIR;
    const plan = JSON.parse(fs.readFileSync(process.env.PLAN_FILE, "utf8"));
    const appPackagePath = path.join(appDir, "package.json");
    const appPackage = JSON.parse(fs.readFileSync(appPackagePath, "utf8"));
    const packages = { reanimated: "react-native-reanimated", worklets: "react-native-worklets" };
    for (const [owner, flags] of Object.entries(plan.staticFeatureFlags ?? {})) {
      if (flags.length === 0) continue;
      const known = JSON.parse(
        fs.readFileSync(
          path.join(appDir, "node_modules", packages[owner], "src/featureFlags/staticFlags.json"),
          "utf8"
        )
      );
      const names = new Set();
      for (const { name, value } of flags) {
        if (names.has(name)) {
          throw new Error(`the static feature flag ${name} is listed two times for ${packages[owner]}`);
        }
        names.add(name);
        if (!(name in known)) {
          throw new Error(`${packages[owner]} has no static feature flag ${name} in this version`);
        }
        if (typeof value !== "boolean") {
          throw new Error(`the static feature flag ${name} must be true or false`);
        }
      }
      appPackage[owner] = {
        ...appPackage[owner],
        staticFeatureFlags: Object.fromEntries(flags.map(({ name, value }) => [name, value])),
      };
      console.log(`${owner}.staticFeatureFlags:`, appPackage[owner].staticFeatureFlags);
    }
    fs.writeFileSync(appPackagePath, JSON.stringify(appPackage, null, 2) + "\n");
  ' || fail "the static feature flags of the plan were rejected"
}

install_pods() {
  cd "$APP_DIR/ios"
  if [ -f ../Gemfile ]; then
    grep -q "^gem 'json'" ../Gemfile || echo "gem 'json', '< 3.0'" >> ../Gemfile
    (cd .. && bundle install)
    bundle exec pod install
  else
    pod install
  fi
  cd - > /dev/null
}

print_app_dir() {
  echo "app-root=$APP_DIR"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "app-root=$APP_DIR" >> "$GITHUB_OUTPUT"
  fi
}

fail() {
  echo "::error::$1"
  exit 1
}

main "$@"
