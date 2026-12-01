const path = require('path');

const prepareBundleModePolyfillPath = path.join(
  __dirname,
  'polyfills',
  'prepareBundleMode.js'
);

const workletsPackageName = 'react-native-worklets';
const workletsSrcEntryPath = path.posix.join(
  workletsPackageName,
  'src',
  'index.ts'
);
const workletsLibEntryPath = path.posix.join(
  workletsPackageName,
  'lib',
  'module',
  'index.js'
);

const inlineModuleFrameRegex =
  /^(?:virtual:)?(.+?)(?:\.inline-[0-9a-f]{16})+(\.[^./\\]+)$/;

function bundleModeCustomizeFrame(/** @type {any} */ frame) {
  if (!frame.file || !inlineModuleFrameRegex.test(frame.file)) {
    return undefined;
  }
  return { file: frame.file.replace(inlineModuleFrameRegex, '$1$2') };
}

/** @deprecated Use `getBundleModeMetroConfig` instead. */
const bundleModeMetroConfig = {
  serializer: {
    createModuleIdFactory: bundleModeCreateModuleIdFactory,
    polyfillModuleNames: [prepareBundleModePolyfillPath],
  },
  symbolicator: {
    customizeStack: async (/** @type {any[]} */ stack) =>
      stack.map((frame) => ({ ...frame, ...bundleModeCustomizeFrame(frame) })),
  },
  resolver: {
    unstable_allowVirtualModules: true,
  },
};

// eslint-disable-next-line jsdoc/require-param, jsdoc/require-returns
/** Apply to your Metro config, in React Native Community and Expo projects. */
function getBundleModeMetroConfig(/** @type {any} */ config) {
  config.serializer.createModuleIdFactory = bundleModeCreateModuleIdFactory;
  config.serializer.polyfillModuleNames = [
    ...(config.serializer.polyfillModuleNames ?? []),
    prepareBundleModePolyfillPath,
  ];
  config.resolver.unstable_allowVirtualModules = true;

  const currentSymbolicator = config.symbolicator;
  config.symbolicator = {
    ...config.symbolicator,
    customizeFrame: async (/** @type {any} */ frame) => {
      const bundleModeFrame = { ...frame, ...bundleModeCustomizeFrame(frame) };
      return {
        ...bundleModeFrame,
        ...(await currentSymbolicator?.customizeFrame?.(bundleModeFrame)),
      };
    },
  };

  return config;
}

function bundleModeCreateModuleIdFactory() {
  let nextId = 0;
  const idFileMap = new Map();
  return (/** @type {string} */ moduleNameRaw) => {
    const moduleName = moduleNameRaw.replace(/\\/g, '/');
    if (idFileMap.has(moduleName)) {
      return idFileMap.get(moduleName);
    }
    if (
      moduleName.endsWith(workletsSrcEntryPath) ||
      moduleName.endsWith(workletsLibEntryPath)
    ) {
      const entryPointId = -2;
      idFileMap.set(moduleName, entryPointId);
      return entryPointId;
    }
    idFileMap.set(moduleName, nextId++);
    return idFileMap.get(moduleName);
  };
}

module.exports = {
  getBundleModeMetroConfig,
  bundleModeMetroConfig,
};
