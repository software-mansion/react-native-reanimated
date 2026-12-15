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
  if (!frame.file) {
    return undefined;
  }
  if (inlineModuleFrameRegex.test(frame.file)) {
    return { file: frame.file.replace(inlineModuleFrameRegex, '$1$2') };
  }
  return undefined;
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
    get unstable_allowVirtualModules() {
      assertVirtualModuleSupport();
      return true;
    },
  },
};

// eslint-disable-next-line jsdoc/require-param, jsdoc/require-returns
/** Apply to your Metro config, in React Native Community and Expo projects. */
function getBundleModeMetroConfig(/** @type {any} */ config) {
  if (typeof config.resolver?.unstable_allowVirtualModules !== 'boolean') {
    assertVirtualModuleSupport(config.projectRoot);
  }
  config.serializer.createModuleIdFactory = bundleModeCreateModuleIdFactory;
  config.serializer.polyfillModuleNames = [
    ...(config.serializer.polyfillModuleNames ?? []),
    prepareBundleModePolyfillPath,
  ];

  const currentCustomizeFrame = config.symbolicator?.customizeFrame;
  config.symbolicator = {
    ...config.symbolicator,
    customizeFrame: async (/** @type {any} */ frame) => ({
      ...(await currentCustomizeFrame?.(frame)),
      ...bundleModeCustomizeFrame(frame),
    }),
  };

  config.resolver ??= {};
  config.resolver.unstable_allowVirtualModules = true;
  return config;
}

function assertVirtualModuleSupport(projectRoot = process.cwd()) {
  let cause;
  try {
    const metro = require(require.resolve('metro', { paths: [projectRoot] }));
    const resolve = metro.getSchemeResolvers?.().metro;
    if (
      resolve?.({ originModulePath: __filename }, 'metro:inline,')?.type ===
      'virtualModule'
    ) {
      return;
    }
  } catch (error) {
    cause = error;
  }
  throw new Error(
    '[Worklets] Bundle Mode requires resolver.unstable_allowVirtualModules. Use Metro 0.88 with React Native 0.89 or disable Bundle Mode.',
    { cause }
  );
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
      return -2;
    }
    idFileMap.set(moduleName, nextId++);
    return idFileMap.get(moduleName);
  };
}

module.exports = {
  getBundleModeMetroConfig,
  bundleModeMetroConfig,
};
