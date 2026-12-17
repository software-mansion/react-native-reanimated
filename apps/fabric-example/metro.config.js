const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
const {
  wrapWithReanimatedMetroConfig,
} = require('react-native-reanimated/metro-config');
const { getMonorepoMetroOptions } = require('../../scripts/metro');
const path = require('path');

const defaultConfig = getDefaultConfig(__dirname);
const { blockList, extraNodeModules } = getMonorepoMetroOptions(
  [],
  __dirname,
  defaultConfig
);

const monorepoRoot = path.resolve(__dirname, '../..');
/** Do not remove 'apps' from watchFolders, as it's required to resolve assets. */
const appsRoot = path.resolve(monorepoRoot, 'apps');

/**
 * Metro configuration https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
let config = {
  projectRoot: __dirname,
  watchFolders: [monorepoRoot, appsRoot],
  transformer: {
    getTransformOptions: async () => ({
      transform: {
        experimentalImportSupport: false,
        inlineRequires: true,
        nonInlinedRequires: [
          'React',
          'react',
          'react/jsx-dev-runtime',
          'react/jsx-runtime',
          'react-compiler-runtime',
          'react-native',
          '../../../apps/common-app/runtime-tests/worklets/tests/runtimes/reentrantModule',
        ],
      },
    }),
  },
  resolver: {
    blockList,
    extraNodeModules,
    resolveRequest(context, moduleName, platform) {
      if (context.originModulePath === __dirname + '/.') {
        if (moduleName.startsWith('./common-app/')) {
          moduleName = path.resolve(appsRoot, moduleName);
        } else if (moduleName.startsWith('./packages/')) {
          moduleName = path.resolve(monorepoRoot, moduleName);
        }
      }
      return context.resolveRequest(context, moduleName, platform);
    },
  },
};

config = mergeConfig(defaultConfig, config);

const {
  getBundleModeMetroConfig,
} = require('react-native-worklets/bundleMode');

/** @type {import('@react-native/metro-config').MetroConfig} */
module.exports = wrapWithReanimatedMetroConfig(
  getBundleModeMetroConfig(mergeConfig(defaultConfig, config), {
    devBytecode: process.env.WORKLETS_DEV_BYTECODE === '1',
  })
);
