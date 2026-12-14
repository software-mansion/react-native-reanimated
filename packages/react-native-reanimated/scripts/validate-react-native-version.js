'use strict';

const semverSatisfies = require('semver/functions/satisfies');
const semverPrerelease = require('semver/functions/prerelease');

const {
  version: reanimatedVersion,
  peerDependencies,
} = require('../package.json');
const reactNativeVersion = process.argv[2];

if (
  semverPrerelease(reactNativeVersion) ||
  semverSatisfies(reactNativeVersion, peerDependencies['react-native'])
) {
  process.exit(0);
}

// eslint-disable-next-line reanimated/use-logger
console.error(
  `[Reanimated] Your installed version of React Native (${reactNativeVersion}) is not compatible with installed version of Reanimated (${reanimatedVersion}). See the documentation for the list of supported versions: https://docs.swmansion.com/react-native-reanimated/docs/guides/compatibility/`
);
process.exit(1);
