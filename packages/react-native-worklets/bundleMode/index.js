const fs = require('fs');
const path = require('path');
const { TraceMap, originalPositionFor } = require('@jridgewell/trace-mapping');

const workletsPackageParentDir = path.resolve(__dirname, '../..');
const prepareBundleModePolyfillPath = path.join(
  __dirname,
  'polyfills',
  'prepareBundleMode.js'
);

const workletsPackageName = 'react-native-worklets';
const workletsDirPath = path.posix.join(workletsPackageName, '.worklets');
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

function bundleModeResolveRequest(
  /** @type {any} */ context,
  /** @type {string} */ moduleName,
  /** @type {any} */ platform,
  /** @type {any} */ userConfigResolveRequest
) {
  if (moduleName.startsWith(workletsDirPath)) {
    const fullModuleName = path.join(workletsPackageParentDir, moduleName);
    return { type: 'sourceFile', filePath: fullModuleName };
  }
  return (userConfigResolveRequest || context.resolveRequest)(
    context,
    moduleName,
    platform
  );
}

const workletSourceMapCommentRegex = /^\/\/# workletSourceMap=(\S+)$/m;
const generatedWorkletsDir = path.resolve(__dirname, '..', '.worklets');

const inlineModuleFrameRegex =
  /^(?:virtual:)?(.+?)(?:\.inline-[0-9a-f]{16})+(\.[^./\\?]+)(?:\?virtual=true)?$/;
const refreshPrefix = 'worklets-hmr:';

function bundleModeCustomizeFrame(/** @type {any} */ frame) {
  if (!frame.file) {
    return undefined;
  }
  if (inlineModuleFrameRegex.test(frame.file)) {
    return { file: frame.file.replace(inlineModuleFrameRegex, '$1$2') };
  }
  const file = path.resolve(frame.file);
  // `frame.file` comes from the /symbolicate request, so without this check it could read an arbitrary file.
  if (path.dirname(file) !== generatedWorkletsDir || !file.endsWith('.js')) {
    return undefined;
  }
  try {
    const match = fs
      .readFileSync(file, 'utf8')
      .match(workletSourceMapCommentRegex);
    if (!match) {
      return undefined;
    }
    const map = JSON.parse(Buffer.from(match[1], 'base64').toString('utf8'));
    return map.sources?.[0] ? { file: map.sources[0] } : undefined;
  } catch {
    return undefined;
  }
}

function metroSupportsVirtualModules() {
  try {
    require.resolve('metro/private/lib/resolveInlineModule');
    return true;
  } catch {
    return false;
  }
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
    ...(metroSupportsVirtualModules()
      ? { unstable_allowVirtualModules: true }
      : {}),
    resolveRequest: (
      /** @type {any} */ context,
      /** @type {string} */ moduleName,
      /** @type {any} */ platform
    ) => {
      if (moduleName.startsWith(workletsDirPath)) {
        const fullModuleName = path.join(workletsPackageParentDir, moduleName);
        return { type: 'sourceFile', filePath: fullModuleName };
      }
      return context.resolveRequest(context, moduleName, platform);
    },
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

  const currentCustomizeFrame = config.symbolicator?.customizeFrame;
  config.symbolicator = {
    ...config.symbolicator,
    customizeFrame: async (/** @type {any} */ frame) => ({
      ...(await currentCustomizeFrame?.(frame)),
      ...bundleModeCustomizeFrame(frame),
    }),
  };

  if (metroSupportsVirtualModules()) {
    config.resolver.unstable_allowVirtualModules = true;
    enableVirtualModuleSymbolication(config);
  }
  const currentResolveRequest = config?.resolver?.resolveRequest;
  config.resolver.resolveRequest = (
    /** @type {any} */ context,
    /** @type {string} */ moduleName,
    /** @type {any} */ platform
  ) =>
    bundleModeResolveRequest(
      context,
      moduleName,
      platform,
      currentResolveRequest
    );

  return config;
}

function enableVirtualModuleSymbolication(config) {
  const maps = new Map();
  const root = config.server?.unstable_serverRoot ?? config.projectRoot;
  const hook = config.serializer.experimentalSerializerHook;
  config.serializer.experimentalSerializerHook = (graph, delta) => {
    hook?.(graph, delta);
    if (delta.reset || !graph.transformOptions.dev) {
      return;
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
      return customizeFrame(frame);
    }
    const file = frame.file.slice(refreshPrefix.length);
    const url = URL.parse(file);
    const entry =
      url && maps.get((url.searchParams.get('platform') ?? '') + url.pathname);
    const mapped = mapRefreshFrame(entry, frame) ?? { file };
    return { ...mapped, ...(await customizeFrame({ ...frame, ...mapped })) };
  };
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
  let nextId = 0;
  const idFileMap = new Map();
  return (/** @type {string} */ moduleNameRaw) => {
    const moduleName = moduleNameRaw.replace(/\\/g, '/');
    if (idFileMap.has(moduleName)) {
      return idFileMap.get(moduleName);
    }
    if (moduleName.includes(workletsPackageName)) {
      if (
        moduleName.endsWith(workletsSrcEntryPath) ||
        moduleName.endsWith(workletsLibEntryPath)
      ) {
        const entryPointId = -2;
        idFileMap.set(moduleName, entryPointId);
        return entryPointId;
      } else if (moduleName.includes(workletsDirPath)) {
        const base = path.basename(moduleName, '.js');
        const id = Number(base);
        idFileMap.set(moduleName, id);
        return id;
      }
    }
    idFileMap.set(moduleName, nextId++);
    return idFileMap.get(moduleName);
  };
}

module.exports = {
  getBundleModeMetroConfig,
  bundleModeMetroConfig,
};
