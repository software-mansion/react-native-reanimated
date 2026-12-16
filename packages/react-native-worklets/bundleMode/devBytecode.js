const { execFile } = require('node:child_process');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { Readable } = require('node:stream');
const { promisify } = require('node:util');
const { createRequire } = require('node:module');
const { gzip, gunzip } = require('node:zlib');

const maxRememberedWarnings = 64;

module.exports = function enableDevBytecode(
  config,
  { maxCachedBundleRevisions = 4, getHermesCompilerPath }
) {
  if (
    getHermesCompilerPath !== undefined &&
    typeof getHermesCompilerPath !== 'function'
  ) {
    throw new TypeError('[Worklets] getHermesCompilerPath must be a function.');
  }
  if (
    !Number.isSafeInteger(maxCachedBundleRevisions) ||
    maxCachedBundleRevisions < 1
  ) {
    throw new RangeError(
      '[Worklets] maxCachedBundleRevisions must be a positive safe integer.'
    );
  }
  const enhance = config.server?.enhanceMiddleware;
  config.server = {
    ...config.server,
    enhanceMiddleware(middleware, server) {
      const handle = enhance?.(middleware, server) ?? middleware;
      const projectRoot =
        server?._config?.projectRoot ?? config.projectRoot ?? __dirname;
      let tools;
      try {
        tools = getProjectTools(projectRoot, getHermesCompilerPath);
      } catch (cause) {
        throw new Error(
          `[Worklets] Cannot load Metro’s symbolication tools from ${projectRoot}. Check the project’s Metro installation or disable devBytecode.`,
          { cause }
        );
      }
      const cache = createRevisionCache(
        maxCachedBundleRevisions,
        server?._config?.reporter ?? config.reporter
      );
      const pending = new Map();
      const platforms =
        server?._config?.resolver?.platforms ?? config.resolver?.platforms;

      return (req, res, next) => {
        const protocol = req.socket?.encrypted ? 'https:' : 'http:';
        const url = URL.parse(req.url, protocol + '//' + req.headers.host);
        if (!url) return handle(req, res, next);
        if (url.pathname === '/symbolicate' && req.method === 'POST') {
          return remapRequest(req, res, cache, tools.codeFrameColumns)
            .then((body) => handle(body, res, next))
            .catch(next);
        }
        if (req.method !== 'GET') return handle(req, res, next);
        const query = url.searchParams;
        if (isModulesOnly(query)) return handle(req, res, next);
        if (
          query.has('hbcRevision') &&
          (url.pathname.endsWith('.map') || url.pathname.endsWith('.bundle'))
        ) {
          const snapshot = cache.getOrWarn(query.get('hbcRevision'));
          res.setHeader('Cache-Control', 'no-store');
          if (!snapshot) {
            res.statusCode = 410;
            return res.end('Bytecode revision expired. Reload the app.');
          }
          res.setHeader('Access-Control-Allow-Origin', 'devtools://devtools');
          if (url.pathname.endsWith('.bundle')) {
            res.setHeader(
              'Content-Type',
              'application/javascript; charset=utf-8'
            );
            return gunzip(snapshot.compressedSource, (error, source) => {
              if (error) return next(error);
              res.end(source);
            });
          }
          res.setHeader('Content-Type', 'application/json');
          const excludeSource = ['1', 'true'].includes(
            query.get('excludeSource')
          );
          return res.end(
            JSON.stringify(
              snapshot.map,
              excludeSource
                ? (key, value) => (key === 'sourcesContent' ? undefined : value)
                : undefined
            )
          );
        }
        if (
          url.pathname.endsWith('.bundle') &&
          isNativeBundle(url, platforms) &&
          ['1', 'true'].includes(query.get('dev') ?? 'true')
        ) {
          interceptBundle(req, res, url, cache, pending, tools);
        }
        return handle(req, res, next);
      };
    },
  };
};

function getProjectTools(projectRoot, getHermesCompilerPath) {
  const fromApp = createRequire(path.resolve(projectRoot, 'package.json'));
  let metro;
  try {
    metro = fromApp.resolve('metro/package.json');
  } catch {
    const fromReactNative = createRequire(
      fromApp.resolve('react-native/package.json')
    );
    const fromCLI = createRequire(
      fromReactNative.resolve('@react-native/community-cli-plugin/package.json')
    );
    metro = fromCLI.resolve('metro/package.json');
  }
  const fromMetro = createRequire(metro);
  const tools = {
    codeFrameColumns: fromMetro('@babel/code-frame').codeFrameColumns,
    Consumer: fromMetro('metro-source-map').Consumer,
    SourceMetadataMapConsumer: fromMetro(
      'metro-symbolicate/private/Symbolication'
    ).SourceMetadataMapConsumer,
  };
  for (const [name, tool] of Object.entries(tools)) {
    if (typeof tool !== 'function') {
      throw new Error(`[Worklets] Metro does not provide ${name}.`);
    }
  }
  return {
    ...tools,
    getCompilerPath: getHermesCompilerPath
      ? () => getHermesCompilerPath(projectRoot)
      : () => resolveDefaultHermesCompilerPath(fromApp),
  };
}

function createRevisionCache(limit, reporter) {
  const entries = new Map();
  const warned = new Set();

  function set(revision, snapshot) {
    entries.delete(revision);
    entries.set(revision, snapshot);
    if (entries.size > limit) {
      entries.delete(entries.keys().next().value);
    }
  }

  function get(revision) {
    const snapshot = entries.get(revision);
    if (snapshot) set(revision, snapshot);
    return snapshot;
  }

  return {
    set,
    get,
    getOrWarn(revision) {
      const snapshot = get(revision);
      if (!snapshot) warnMissingRevision(revision, warned, reporter);
      return snapshot;
    },
  };
}

function warnMissingRevision(revision, warned, reporter) {
  if (!/^[a-f0-9]{64}$/.test(revision) || warned.has(revision)) return;
  warned.add(revision);
  if (warned.size > maxRememberedWarnings) {
    warned.delete(warned.values().next().value);
  }
  const message = `[Worklets] Source map for bundle revision ${revision.slice(0, 8)} is unavailable. Reload the app to restore stack trace symbolication.`;
  if (reporter?.update) {
    reporter.update({
      type: 'unstable_server_log',
      level: 'warn',
      data: message,
    });
  } else {
    console.warn(message);
  }
}

function isModulesOnly(query) {
  return ['1', 'true'].includes(query.get('modulesOnly'));
}

function isNativeBundle(url, platforms) {
  const platform = url.searchParams.get('platform');
  if (platform) return platform === 'android' || platform === 'ios';
  const entry = url.searchParams.get('bundleEntry') || url.pathname;
  const inferred = path.posix
    .basename(entry)
    .match(/^.+\.(android|ios)\.[^.]+$/)?.[1];
  return (
    inferred != null && (platforms == null || platforms.includes(inferred))
  );
}

function interceptBundle(req, res, url, cache, pending, tools) {
  const query = new URLSearchParams(url.search);
  query.set('inlineSourceMap', 'true');
  query.set('excludeSource', 'false');
  req.url = url.pathname + '?' + query;
  req.headers.accept = 'application/javascript';
  delete req.headers['if-modified-since'];
  delete req.headers['if-none-match'];
  const end = res.end.bind(res);
  res.end = function (code, ...args) {
    res.end = end;
    if (
      res.statusCode !== 200 ||
      res.headersSent ||
      (typeof code !== 'string' && !Buffer.isBuffer(code)) ||
      !String(res.getHeader('Content-Type')).startsWith(
        'application/javascript'
      )
    ) {
      return end(code, ...args);
    }
    res.removeHeader('Content-Length');
    res.removeHeader('Last-Modified');
    res.removeHeader('ETag');
    const revision = createHash('sha256')
      .update(url.href)
      .update('\0')
      .update(code)
      .digest('hex');
    const send = (snapshot) => {
      res.removeHeader('Content-Location');
      res.setHeader('Content-Length', snapshot.bytecode.length);
      return end(snapshot.bytecode, ...args);
    };
    const previous = cache.get(revision);
    if (previous) return send(previous);
    if (!pending.has(revision)) {
      const sourceURL = new URL(url);
      sourceURL.searchParams.delete('excludeSource');
      sourceURL.searchParams.set('unstable_sourceMap', 'true');
      sourceURL.searchParams.set('hbcRevision', revision);
      const compilation = compile(String(code), sourceURL.href, tools)
        .then((snapshot) => {
          cache.set(revision, snapshot);
          return snapshot;
        })
        .finally(() => pending.delete(revision));
      pending.set(revision, compilation);
    }
    pending
      .get(revision)
      .then(send)
      .catch((error) => {
        res.statusCode = 500;
        res.removeHeader('Content-Location');
        res.setHeader('Content-Type', 'application/json');
        end(JSON.stringify({ message: error.message }));
      });
    return res;
  };
}

async function remapRequest(req, res, cache, codeFrameColumns) {
  const snapshots = [];
  const unmapped = new Map();
  const frameIdKey = `__workletsFrameId_${randomUUID()}`;
  const chunks = [];
  let length = 0;
  const raw = await req.rawBody;
  const hasRawBody = typeof raw === 'string' || Buffer.isBuffer(raw);
  for await (const chunk of hasRawBody ? [raw] : req) {
    length += Buffer.byteLength(chunk);
    if (length > 100 * 1024 * 1024)
      throw new Error('[Worklets] Stack too large');
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  let bytes = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
  let body;
  try {
    body = JSON.parse(bytes.toString());
  } catch {
    body = null;
  }
  if (Array.isArray(body?.stack)) {
    for (const [index, frame] of body.stack.entries()) {
      if (
        typeof frame?.file !== 'string' ||
        !/^https?:\/\//.test(frame.file) ||
        !Number.isInteger(frame.lineNumber) ||
        !Number.isInteger(frame.column)
      )
        continue;
      const url = URL.parse(frame.file);
      const revision = url?.searchParams.get('hbcRevision');
      if (
        !revision ||
        !url.pathname.endsWith('.bundle') ||
        isModulesOnly(url.searchParams)
      )
        continue;
      const snapshot = cache.getOrWarn(revision);
      const position = snapshot?.consumer.originalPositionFor({
        line: frame.lineNumber,
        column: frame.column,
      });
      if (position?.source != null) {
        const source = position.source.replace(
          /(?:\.inline-[0-9a-f]{16})+(\.[^./\\?]+)\?virtual=true$/,
          '$1'
        );
        snapshots.push({
          position: { ...position, source },
          consumer: snapshot.consumer,
        });
        frame.methodName =
          snapshot.metadata.functionNameFor(position) ?? frame.methodName;
        frame.file = source;
        frame.lineNumber = position.line;
        frame.column = position.column;
      } else {
        unmapped.set(index, frame.file);
        frame[frameIdKey] = index;
        frame.file = null;
      }
    }
    bytes = Buffer.from(JSON.stringify(body));
  }
  if (snapshots.length || unmapped.size) {
    const end = res.end.bind(res);
    res.end = function (data, ...args) {
      res.end = end;
      if (res.statusCode !== 200 || res.headersSent) return end(data, ...args);
      let result;
      try {
        result = JSON.parse(data);
      } catch {
        return end(data, ...args);
      }
      if (!Array.isArray(result?.stack)) return end(data, ...args);
      for (const frame of result.stack) {
        const file = unmapped.get(frame?.[frameIdKey]);
        if (file === undefined) continue;
        delete frame[frameIdKey];
        if (frame.file === null) frame.file = file;
      }
      const frame = result.codeFrame;
      const snapshot = snapshots.find(
        ({ position }) =>
          position.source === frame?.fileName &&
          position.line === frame.location?.row &&
          position.column === frame.location?.column
      );
      const source = snapshot?.consumer.sourceContentFor(frame.fileName, true);
      if (source != null) {
        frame.content = codeFrameColumns(
          source,
          {
            start: {
              line: frame.location?.row,
              column: frame.location?.column + 1,
            },
          },
          { forceColor: true }
        );
      }
      res.removeHeader('Content-Length');
      return end(JSON.stringify(result), ...args);
    };
  }
  return Object.assign(Readable.from([bytes]), {
    url: req.url,
    method: req.method,
    socket: req.socket,
    ...(hasRawBody && {
      rawBody: typeof raw === 'string' ? bytes.toString() : bytes,
    }),
    headers: { ...req.headers, 'content-length': String(bytes.length) },
  });
}

async function compile(bundle, sourceURL, tools) {
  const marker =
    '//# sourceMappingURL=data:application/json;charset=utf-8;base64,';
  const start = bundle.lastIndexOf(marker);
  if (start < 0)
    throw new Error('[Worklets] Metro did not provide an inline map');
  const data = bundle.slice(start + marker.length).split('\n', 1)[0];
  const metroMap = JSON.parse(Buffer.from(data, 'base64').toString());
  const compiler = tools.getCompilerPath();
  if (typeof compiler !== 'string' || !path.isAbsolute(compiler)) {
    throw new Error(
      '[Worklets] getHermesCompilerPath must return an absolute path to hermesc.'
    );
  }
  const dir = await mkdtemp(path.join(tmpdir(), 'worklets-hbc-'));
  const input = path.join(dir, 'app.js');
  const output = path.join(dir, 'app.hbc');
  try {
    const source = Buffer.from(
      bundle.slice(0, start) +
        '\n//# sourceMappingURL=' +
        sourceMapURL(sourceURL) +
        '\n//# sourceURL=' +
        sourceURL +
        '\n'
    );
    await writeFile(input, source);
    const [compressedSource] = await Promise.all([
      promisify(gzip)(source, { level: 1 }),
      promisify(execFile)(compiler, [
        '-emit-binary',
        '-O0',
        '-w',
        '-g2',
        '-out',
        output,
        input,
      ]),
    ]);
    return {
      compressedSource,
      bytecode: await readFile(output),
      map: metroMap,
      consumer: new tools.Consumer(metroMap),
      metadata: new tools.SourceMetadataMapConsumer(metroMap),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function sourceMapURL(scriptURL) {
  const url = new URL(scriptURL);
  url.pathname = url.pathname.replace(/\.bundle$/, '.map');
  return url.href;
}

function resolveDefaultHermesCompilerPath(fromApp) {
  const binary = {
    darwin: 'osx-bin/hermesc',
    linux: 'linux64-bin/hermesc',
    win32: 'win64-bin/hermesc.exe',
  }[process.platform];
  if (!binary) {
    throw new Error(
      `[Worklets] Unsupported Hermes compiler platform: ${process.platform}`
    );
  }
  const fromReactNative = createRequire(
    fromApp.resolve('react-native/package.json')
  );
  return fromReactNative.resolve('hermes-compiler/hermesc/' + binary);
}
