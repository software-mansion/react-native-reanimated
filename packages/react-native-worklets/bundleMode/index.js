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
const workletsNetworkingRegex =
  /\/react-native-worklets\/(src|lib\/module)\/networking\/install\.(ts|js)$/;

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
const bundleModeMetroConfig = Object.assign(
  createLegacyConfig,
  createLegacyConfig()
);

function createLegacyConfig(base = {}) {
  const config = {
    serializer: {
      createModuleIdFactory: bundleModeCreateModuleIdFactory,
      polyfillModuleNames: [prepareBundleModePolyfillPath],
    },
    symbolicator: {
      customizeStack: async (stack, extraData) => {
        const mapped = stack.map((frame) => ({
          ...frame,
          ...(refreshFrame(frame) ?? bundleModeCustomizeFrame(frame)),
        }));
        return base.symbolicator?.customizeStack?.(mapped, extraData) ?? mapped;
      },
    },
    resolver: {
      unstable_allowVirtualModules: true,
    },
  };
  const refreshFrame = enableVirtualModuleSymbolication(config, base);
  return config;
}

// eslint-disable-next-line jsdoc/require-param, jsdoc/require-returns
/** Apply to your Metro config, in React Native Community and Expo projects. */
function getBundleModeMetroConfig(
  /** @type {any} */ config,
  { devBytecode = false, disableNetworking = false, ...bytecodeOptions } = {}
) {
  config.serializer.createModuleIdFactory = bundleModeCreateModuleIdFactory;
  config.serializer.polyfillModuleNames = [
    ...(config.serializer.polyfillModuleNames ?? []),
    prepareBundleModePolyfillPath,
  ];

  const refreshFrame = enableVirtualModuleSymbolication(config);
  const currentCustomizeFrame = config.symbolicator?.customizeFrame;
  config.symbolicator = {
    ...config.symbolicator,
    customizeFrame: async (frame) => {
      const mapped = refreshFrame(frame) ?? bundleModeCustomizeFrame(frame);
      const original = mapped ? { ...frame, ...mapped } : frame;
      return {
        ...mapped,
        ...(await currentCustomizeFrame?.(original)),
      };
    },
  };

  config.resolver ??= {};
  config.resolver.unstable_allowVirtualModules = true;

  if (disableNetworking) {
    const currentResolveRequest = config.resolver.resolveRequest;
    config.resolver.resolveRequest = (context, moduleName, platform) => {
      const resolution = (currentResolveRequest ?? context.resolveRequest)(
        context,
        moduleName,
        platform
      );
      // Dev bundles keep networking, because `import()` of a lazy chunk on a
      // Worklet Runtime needs `fetch`.
      return !context.dev &&
        resolution.type === 'sourceFile' &&
        workletsNetworkingRegex.test(resolution.filePath.replace(/\\/g, '/'))
        ? { type: 'empty' }
        : resolution;
    };
  }

  if (devBytecode) {
    require('./devBytecode')(config, bytecodeOptions);
  }

  return config;
}

function enableVirtualModuleSymbolication(config, base = config) {
  const mapsByGraph = new WeakMap();
  const activeMaps = new Set();
  const root =
    base.server?.unstable_serverRoot ?? base.projectRoot ?? process.cwd();
  const hook = base.serializer?.experimentalSerializerHook;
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
    const { platform, minify } = graph.transformOptions;
    const refreshKey = (file) => {
      const relative = path.relative(root, file.slice('virtual:'.length));
      return refreshMapKey(
        platform,
        minify,
        path.posix.resolve('/', toBundlePathname(relative))
      );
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
          absoluteKey: refreshMapKey(
            platform,
            minify,
            toBundlePathname(file.slice('virtual:'.length))
          ),
          map: new TraceMap({ ...map, version: 3, sources: [source] }),
        });
      }
    }
  };
  const rewrite = base.server?.rewriteRequestUrl;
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
  return (frame) => {
    if (!frame.file?.startsWith(refreshPrefix)) {
      return undefined;
    }
    const file = frame.file.slice(refreshPrefix.length);
    const url = URL.parse(file);
    const entry =
      url &&
      findRefreshMap(
        activeMaps,
        url.searchParams.get('platform'),
        ['true', '1'].includes(url.searchParams.get('minify')),
        url.pathname
      );
    return mapRefreshFrame(entry, frame) ?? { file };
  };
}

function toBundlePathname(file) {
  return file.split(path.sep).map(encodeURIComponent).join('/') + '.bundle';
}

function refreshMapKey(platform, minify, pathname) {
  return [platform ?? '', Boolean(minify), pathname].join(':');
}

function findRefreshMap(activeMaps, platform, minify, pathname) {
  const key = refreshMapKey(platform, minify, pathname);
  const prefix = refreshMapKey(platform, minify, '');
  let exact;
  const sameEnding = new Map();
  for (const ref of activeMaps) {
    const maps = ref.deref();
    if (!maps) {
      activeMaps.delete(ref);
      continue;
    }
    exact = maps.get(key) ?? exact;
    for (const entry of maps.values()) {
      if (
        entry.absoluteKey.startsWith(prefix) &&
        entry.absoluteKey.endsWith(pathname)
      ) {
        sameEnding.set(entry.file, entry);
      }
    }
  }
  if (exact) {
    return exact;
  }
  return sameEnding.size === 1 ? [...sameEnding.values()][0] : undefined;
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
