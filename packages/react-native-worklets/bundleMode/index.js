const path = require('path');
const { TraceMap, originalPositionFor } = require('@jridgewell/trace-mapping');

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
  /^(?:virtual:)?(.+?)(?:\.inline-[0-9a-f]{16})+(\.[^./\\?]+)(?:\?virtual=true)?$/;
const refreshPrefix = 'worklets-hmr:';

function bundleModeCustomizeFrame(/** @type {any} */ frame) {
  if (
    !frame.file ||
    !(frame.file.startsWith('virtual:') || frame.file.endsWith('?virtual=true'))
  ) {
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
    unstable_allowVirtualModules: true,
  },
};

if (bundleModeMetroConfig.resolver.unstable_allowVirtualModules) {
  enableVirtualModuleSymbolication(bundleModeMetroConfig);
}

// eslint-disable-next-line jsdoc/require-param, jsdoc/require-returns
/** Apply to your Metro config, in React Native Community and Expo projects. */
function getBundleModeMetroConfig(/** @type {any} */ config) {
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
  enableVirtualModuleSymbolication(config);
  return config;
}


function enableVirtualModuleSymbolication(config) {
  const mapsByGraph = new WeakMap();
  const activeMaps = new Set();
  const root =
    config.server?.unstable_serverRoot ?? config.projectRoot ?? process.cwd();
  const hook = config.serializer.experimentalSerializerHook;
  config.serializer.experimentalSerializerHook = (graph, delta) => {
    hook?.(graph, delta);
    let maps = mapsByGraph.get(graph);
    if (delta.reset || !graph.transformOptions.dev) {
      maps?.clear();
      return;
    }
    if (!maps) {
      maps = new Map();
      mapsByGraph.set(graph, maps);
      activeMaps.add(new WeakRef(maps));
    }
    const platform = graph.transformOptions.platform ?? '';
    const refreshKey = (file) => {
      const relative = path.relative(root, file.slice('virtual:'.length));
      const pathname = relative
        .split(path.sep)
        .map(encodeURIComponent)
        .join('/');
      return platform + path.posix.resolve('/', pathname) + '.bundle';
    };
    for (const file of delta.deleted) {
      if (file.startsWith('virtual:')) {
        maps.delete(refreshKey(file));
      }
    }
    for (const changes of [delta.added, delta.modified]) {
      for (const [file, module] of changes) {
        if (
          !file.startsWith('virtual:') ||
          !inlineModuleFrameRegex.test(file)
        ) {
          continue;
        }
        const map = module.output.find((output) => output.type === 'js/module')
          ?.data.map;
        if (!map?.mappings) {
          maps.delete(refreshKey(file));
          continue;
        }
        const source = file.replace(inlineModuleFrameRegex, '$1$2');
        maps.set(refreshKey(file), {
          file: source,
          map: new TraceMap({ ...map, version: 3, sources: [source] }),
        });
      }
    }
  };
  const rewrite = config.server?.rewriteRequestUrl;
  config.server = {
    ...config.server,
    rewriteRequestUrl(request) {
      const rewritten = rewrite?.(request) ?? request;
      const url = rewritten.includes('.inline-') && URL.parse(rewritten);
      if (
        url &&
        url.pathname.endsWith('.bundle') &&
        url.searchParams.get('virtual') === 'true' &&
        ['true', '1'].includes(url.searchParams.get('modulesOnly'))
      ) {
        return refreshPrefix + rewritten;
      }
      return rewritten;
    },
  };
  const customizeFrame = config.symbolicator.customizeFrame;
  config.symbolicator.customizeFrame = async (frame) => {
    if (!frame.file?.startsWith(refreshPrefix)) {
      return customizeFrame?.(frame);
    }
    const file = frame.file.slice(refreshPrefix.length);
    const url = URL.parse(file);
    const entry =
      url &&
      findRefreshMap(
        activeMaps,
        (url.searchParams.get('platform') ?? '') + url.pathname
      );
    const mapped = mapRefreshFrame(entry, frame) ?? { file };
    return { ...mapped, ...(await customizeFrame?.({ ...frame, ...mapped })) };
  };
}

function findRefreshMap(activeMaps, key) {
  let entry;
  for (const ref of activeMaps) {
    const maps = ref.deref();
    if (maps) {
      entry = maps.get(key) ?? entry;
    } else {
      activeMaps.delete(ref);
    }
  }
  return entry;
}

function mapRefreshFrame(entry, { lineNumber, column }) {
  if (
    !entry ||
    !Number.isInteger(lineNumber) ||
    lineNumber < 1 ||
    !Number.isInteger(column) ||
    column < 0
  ) {
    return null;
  }
  const position = originalPositionFor(entry.map, { line: lineNumber, column });
  return position.line == null
    ? null
    : {
        file: entry.file,
        lineNumber: position.line,
        column: position.column,
      };
}

function bundleModeCreateModuleIdFactory() {
  let nextId = 1;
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
