const { codeFrameColumns } = require('@babel/code-frame');
const { execFile } = require('node:child_process');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { Readable } = require('node:stream');
const { promisify } = require('node:util');
const { Consumer } = require('metro-source-map');

const maxRememberedWarnings = 64;

module.exports = function enableDevBytecode(config, maxCachedBundleRevisions) {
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
      const cache = createRevisionCache(
        maxCachedBundleRevisions,
        config.reporter
      );
      const pending = new Map();

      return (req, res, next) => {
        const protocol = req.socket?.encrypted ? 'https:' : 'http:';
        const url = URL.parse(req.url, protocol + '//' + req.headers.host);
        if (!url) return handle(req, res, next);
        if (url.pathname === '/symbolicate' && req.method === 'POST') {
          return remapRequest(req, res, cache)
            .then((body) => handle(body, res, next))
            .catch(next);
        }
        if (req.method !== 'GET') return handle(req, res, next);
        const query = url.searchParams;
        if (isModulesOnly(query)) return handle(req, res, next);
        if (url.pathname.endsWith('.map') && query.has('hbcRevision')) {
          const snapshot = cache.getForSourceMap(query.get('hbcRevision'));
          if (!snapshot) {
            res.statusCode = 410;
            return res.end('Bytecode source map expired. Reload the app.');
          }
          res.setHeader('Access-Control-Allow-Origin', 'devtools://devtools');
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
          ['android', 'ios'].includes(query.get('platform')) &&
          ['1', 'true'].includes(query.get('dev') ?? 'true')
        ) {
          interceptBundle(req, res, url, cache, pending);
        }
        return handle(req, res, next);
      };
    },
  };
};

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
    getForSourceMap(revision) {
      const snapshot = get(revision);
      if (!snapshot) warnMissingRevision(revision, warned, reporter);
      return snapshot;
    },
    findRevision(url, modified) {
      let match;
      for (const [revision, entry] of entries) {
        if (entry.url === url && entry.modified === modified) {
          if (match) return undefined;
          match = revision;
        }
      }
      return match;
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

function interceptBundle(req, res, url, cache, pending) {
  url.searchParams.delete('hbcRevision');
  const query = new URLSearchParams(url.search);
  query.set('inlineSourceMap', 'true');
  query.set('excludeSource', 'false');
  req.url = url.pathname + '?' + query;
  req.headers.accept = 'application/javascript';
  const modified = req.headers['if-modified-since'];
  const cachedRevision = modified && cache.findRevision(url.href, modified);
  if (modified && !cachedRevision) {
    delete req.headers['if-modified-since'];
  }
  const end = res.end.bind(res);
  res.end = function (code, ...args) {
    res.end = end;
    if (res.statusCode === 304 && cachedRevision) {
      cache.get(cachedRevision);
    }
    if (
      res.statusCode !== 200 ||
      !String(res.getHeader('Content-Type')).startsWith(
        'application/javascript'
      )
    ) {
      return end(code, ...args);
    }
    res.removeHeader('Content-Length');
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
      sourceURL.searchParams.set('hbcRevision', revision);
      pending.set(
        revision,
        compile(String(code), sourceURL.href).finally(() =>
          pending.delete(revision)
        )
      );
    }
    pending
      .get(revision)
      .then(({ bytecode, map }) => {
        const snapshot = {
          url: url.href,
          modified: res.getHeader('Last-Modified'),
          bytecode,
          map,
          consumer: new Consumer(map),
        };
        cache.set(revision, snapshot);
        return send(snapshot);
      })
      .catch((error) => {
        res.statusCode = 500;
        res.removeHeader('Content-Location');
        res.setHeader('Content-Type', 'application/json');
        end(JSON.stringify({ message: error.message }));
      });
    return res;
  };
}

async function remapRequest(req, res, cache) {
  const snapshots = [];
  const unmapped = new Map();
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 100 * 1024 * 1024)
      throw new Error('[Worklets] Stack too large');
    chunks.push(chunk);
  }
  let bytes = Buffer.concat(chunks);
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
      const consumer = cache.getForSourceMap(revision)?.consumer;
      const position = consumer?.originalPositionFor({
        line: frame.lineNumber,
        column: frame.column,
      });
      if (position?.source != null) {
        const source = position.source.replace(
          /(?:\.inline-[0-9a-f]{16})+(\.[^./\\?]+)\?virtual=true$/,
          '$1'
        );
        snapshots.push({ position: { ...position, source }, consumer });
        frame.file = source;
        frame.lineNumber = position.line;
        frame.column = position.column;
      } else {
        unmapped.set(index, frame.file);
        frame.file = null;
      }
    }
    bytes = Buffer.from(JSON.stringify(body));
  }
  if (snapshots.length || unmapped.size) {
    const end = res.end.bind(res);
    res.end = function (data, ...args) {
      res.end = end;
      if (res.statusCode !== 200) return end(data, ...args);
      const result = JSON.parse(data);
      for (const [index, file] of unmapped) {
        if (result.stack?.[index]?.file === null)
          result.stack[index].file = file;
      }
      const frame = result.codeFrame;
      const snapshot = snapshots.find(
        ({ position }) =>
          position.source === frame?.fileName &&
          position.line === frame.location.row &&
          position.column === frame.location.column
      );
      const source = snapshot?.consumer.sourceContentFor(frame.fileName, true);
      if (source != null) {
        frame.content = codeFrameColumns(
          source,
          {
            start: {
              line: frame.location.row,
              column: frame.location.column + 1,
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
    headers: { ...req.headers, 'content-length': String(bytes.length) },
  });
}

async function compile(bundle, sourceURL) {
  const marker =
    '//# sourceMappingURL=data:application/json;charset=utf-8;base64,';
  const start = bundle.lastIndexOf(marker);
  if (start < 0)
    throw new Error('[Worklets] Metro did not provide an inline map');
  const data = bundle.slice(start + marker.length).split('\n', 1)[0];
  const metroMap = JSON.parse(Buffer.from(data, 'base64').toString());
  const binary = {
    darwin: 'osx-bin/hermesc',
    linux: 'linux64-bin/hermesc',
    win32: 'win64-bin/hermesc.exe',
  }[process.platform];
  const compiler = require.resolve('hermes-compiler/hermesc/' + binary, {
    paths: [path.dirname(require.resolve('react-native/package.json'))],
  });
  const dir = await mkdtemp(path.join(tmpdir(), 'worklets-hbc-'));
  const input = path.join(dir, 'app.js');
  const output = path.join(dir, 'app.hbc');
  try {
    await writeFile(
      input,
      bundle.slice(0, start) + '\n//# sourceURL=' + sourceURL + '\n'
    );
    await promisify(execFile)(compiler, [
      '-emit-binary',
      '-O0',
      '-w',
      '-g1',
      '-out',
      output,
      input,
    ]);
    return {
      bytecode: await readFile(output),
      map: metroMap,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
