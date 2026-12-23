import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Readable } from 'node:stream';
import { it } from 'node:test';

const require = createRequire(import.meta.url);
const {
  getBundleModeMetroConfig,
} = require('react-native-worklets/bundleMode');
const url = '/index.bundle?platform=android&dev=true';

it('keeps development bytecode opt-in', () => {
  const config = getBundleModeMetroConfig({ serializer: {}, resolver: {} });
  assert.equal(config.server.enhanceMiddleware, undefined);
});

it('preserves virtual module Fast Refresh when development bytecode is enabled', () => {
  const config = getBundleModeMetroConfig(
    { serializer: {}, resolver: {} },
    { devBytecode: true }
  );
  const frame =
    'http://localhost/App.inline-0123456789abcdef.tsx.bundle?virtual=true&modulesOnly=true';
  assert.equal(config.resolver.unstable_allowVirtualModules, true);
  assert.equal(typeof config.server.enhanceMiddleware, 'function');
  assert.equal(config.server.rewriteRequestUrl(frame), 'worklets-hmr:' + frame);
});

it('serves the compiler input and matching map to DevTools until eviction', async () => {
  const request = createClient({ maxCachedBundleRevisions: 1 });
  const first = await request(url + '&excludeSource=true', 'AAGA');
  const file = embeddedURL(first.data);
  const source = await request(file);
  assert.equal(source.status, 200);
  const mapUrl = file.replace('.bundle', '.map');
  assert.equal(new URL(file).searchParams.has('excludeSource'), false);
  assert.equal(
    source.data.toString(),
    [
      'globalThis.value = 42;',
      '',
      '//# sourceMappingURL=' + mapUrl,
      '//# sourceURL=' + file,
      '',
    ].join('\n')
  );
  const map = JSON.parse((await request(mapUrl)).data.toString());
  assert.equal(map.mappings, 'AAGA');
  assert.deepEqual(map.sourcesContent, ['globalThis.value = 42;']);
  const second = await request(url, 'AAMA');
  assert.notEqual(embeddedURL(second.data), file);
  assert.equal((await request(file)).status, 410);
  assert.equal((await request(mapUrl)).status, 410);
  assert.deepEqual((await request(url, 'AAMA')).data, second.data);
});

it('leaves revisioned Fast Refresh source requests to Metro', async () => {
  const request = createClient();
  const file = embeddedURL((await request(url, 'AAAA')).data);
  for (const flag of ['true', '1']) {
    assert.equal(
      (await request(file + '&modulesOnly=' + flag)).data.toString(),
      'source'
    );
  }
});

it('uses the custom Hermes compiler path only when compiling a new revision', async () => {
  const projectRoot = path.resolve(import.meta.dirname, '../..');
  const roots: string[] = [];
  const request = createClient({
    projectRoot,
    getHermesCompilerPath(root) {
      roots.push(root);
      const binaries: Record<string, string> = {
        darwin: 'osx-bin/hermesc',
        linux: 'linux64-bin/hermesc',
        win32: 'win64-bin/hermesc.exe',
      };
      return require.resolve(
        'hermes-compiler/hermesc/' + binaries[process.platform]
      );
    },
  });
  await request(url + '&modulesOnly=true');
  assert.deepEqual(roots, []);
  const first = await request(url, 'AAAA');
  assert.equal(first.status, 200);
  embeddedURL(first.data);
  assert.deepEqual((await request(url, 'AAAA')).data, first.data);
  assert.deepEqual(roots, [projectRoot]);
});

it('reports an invalid compiler override without falling back to React Native', async () => {
  for (const compiler of [
    'hermesc',
    path.resolve('missing compiler', 'hermesc'),
  ]) {
    const request = createClient({ getHermesCompilerPath: () => compiler });
    const { status, data } = await request(url, 'AAAA');
    assert.equal(status, 500);
    const { message } = JSON.parse(data.toString());
    if (path.isAbsolute(compiler)) {
      assert.ok(message.includes(compiler));
    } else {
      assert.match(message, /getHermesCompilerPath.*absolute/);
    }
  }
});

it('keeps simultaneous bundles with identical code and different maps separate', async () => {
  const request = createClient();
  const [a, b] = await Promise.all([
    request(url, 'AAGA'),
    request(url, 'AAMA'),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.data.subarray(0, 8).toString('hex'), 'c61fbc03c103191f');
  assert.equal(a.location, undefined);
  assert.equal(b.location, undefined);
  const first = embeddedURL(a.data);
  const second = embeddedURL(b.data);
  assert.notEqual(first, second);
  const repeat = await request(url, 'AAGA');
  assert.deepEqual(repeat.data, a.data);
  const stack = [];
  for (const [file, mappings] of [
    [first, 'AAGA'],
    [second, 'AAMA'],
  ]) {
    const response = await request(file.replace('.bundle', '.map'));
    assert.equal(JSON.parse(response.data.toString()).mappings, mappings);
    stack.push({ file, lineNumber: 1, column: 8 });
  }
  const hot = {
    file: 'http://localhost/probe.bundle?modulesOnly=true',
    lineNumber: 1,
    column: 8,
  };
  const result = await request('/symbolicate', '', [...stack, hot]);
  assert.deepEqual(JSON.parse(result.data.toString()).stack, [
    { file: 'probe.js', lineNumber: 4, column: 0 },
    { file: 'probe.js', lineNumber: 7, column: 0 },
    hot,
  ]);
});

it('serves the current revision when an evicted map has the same timestamp', async () => {
  const date = 'Mon, 14 Dec 2026 20:00:00 GMT';
  const request = createClient({
    maxCachedBundleRevisions: 1,
    lastModified: () => date,
  });
  const first = embeddedURL((await request(url, 'AAAA')).data);
  const second = await request(url, 'AACA');
  assert.equal(second.lastModified, undefined);
  assert.equal((await request(first.replace('.bundle', '.map'))).status, 410);
  const reloaded = await request(url, 'AACA', undefined, date);
  assert.equal(reloaded.status, 200);
  assert.deepEqual(reloaded.data, second.data);
  const current = embeddedURL(reloaded.data);
  const map = await request(current.replace('.bundle', '.map'));
  assert.equal(map.status, 200);
  assert.equal(JSON.parse(map.data.toString()).mappings, 'AACA');
});

it('reuses the original bytecode after an edit and revert', async () => {
  let date = 'first';
  const request = createClient({ lastModified: () => date });
  const first = await request(url, 'AAAA');
  date = 'second';
  await request(url, 'AACA');
  date = 'third';
  const reverted = await request(url, 'AAAA');
  assert.deepEqual(reverted.data, first.data);
  assert.deepEqual(
    (await request(url, 'AAAA', undefined, date)).data,
    first.data
  );
});

it('restores names from Metro metadata and replays previously read stacks', async () => {
  for (const rawBody of ['string', 'buffer', 'promised buffer'] as const) {
    const request = createClient({ rawBody, functionName: 'renderExample' });
    const file = embeddedURL((await request(url, 'AAAA')).data);
    const result = await request('/symbolicate', '', [
      { file, methodName: 'fallback', lineNumber: 1, column: 8 },
    ]);
    assert.deepEqual(JSON.parse(result.data.toString()).stack, [
      {
        file: 'probe.js',
        methodName: 'renderExample',
        lineNumber: 1,
        column: 0,
      },
    ]);
  }
});

it('passes through responses already streamed by another middleware', () => {
  const config = getBundleModeMetroConfig(
    { serializer: {}, resolver: {} },
    { devBytecode: true }
  );
  for (const chunk of [undefined, 'last chunk']) {
    const output: string[] = [];
    const response = {
      statusCode: 200,
      headersSent: false,
      getHeader: () => 'application/javascript',
      write(data: string) {
        this.headersSent = true;
        output.push(data);
      },
      end(data?: string) {
        if (data) output.push(data);
      },
    };
    const handler = config.server.enhanceMiddleware(() => {
      response.write('first chunk');
      response.end(chunk);
    });
    handler({ url, method: 'GET', headers: { host: 'localhost' } }, response);
    assert.deepEqual(output, chunk ? ['first chunk', chunk] : ['first chunk']);
  }
});

it('keeps four revisions by default and warns only on a missing map lookup', async () => {
  const warnings: Report[] = [];
  const request = createClient({ warnings });
  const revisions = [];
  for (const mappings of ['AAAA', 'AACA', 'AAEA', 'AAGA']) {
    revisions.push(embeddedURL((await request(url, mappings)).data));
  }
  const mapStatus = async (file: string) =>
    (await request(file.replace('.bundle', '.map'))).status;
  for (const file of revisions) {
    assert.equal(await mapStatus(file), 200);
  }
  assert.equal(embeddedURL((await request(url, 'AAAA')).data), revisions[0]);
  const fifth = embeddedURL((await request(url, 'AAIA')).data);
  for (const file of [revisions[0], revisions[2], revisions[3], fifth]) {
    assert.equal(await mapStatus(file), 200);
  }
  const expired = { file: revisions[1], lineNumber: 1, column: 8 };
  assert.equal(warnings.length, 0);
  assert.equal(await mapStatus(expired.file), 410);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].type, 'unstable_server_log');
  assert.equal(warnings[0].level, 'warn');
  assert.ok(
    warnings[0].data.includes(expired.file.split('hbcRevision=')[1].slice(0, 8))
  );
  assert.match(warnings[0].data, /Reload the app/);
  const stale = await request('/symbolicate', '', [expired]);
  assert.deepEqual(JSON.parse(stale.data.toString()).stack, [expired]);
  assert.equal(warnings.length, 1);
});

it('restores missing-map URLs after Metro filters and reorders frames', async () => {
  const request = createClient({
    customizeStack: ([, second, third, native]) => [
      { ...third },
      native,
      second,
      { ...second, file: 'custom.js' },
    ],
  });
  const frames = ['a', 'b', 'c'].map((id) => ({
    file: `http://localhost${url}&hbcRevision=${id.repeat(64)}`,
    methodName: id,
    lineNumber: 1,
    column: 8,
  }));
  const native = { file: null, methodName: 'native' };
  const result = await request('/symbolicate', '', [...frames, native]);
  assert.deepEqual(JSON.parse(result.data.toString()).stack, [
    frames[2],
    native,
    frames[1],
    { ...frames[1], file: 'custom.js' },
  ]);
});

it('rejects invalid limits when development bytecode is enabled', () => {
  for (const limit of [
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
    '4',
    null,
  ]) {
    assert.throws(
      () =>
        getBundleModeMetroConfig(
          { serializer: {}, resolver: {} },
          { devBytecode: true, maxCachedBundleRevisions: limit }
        ),
      /maxCachedBundleRevisions must be a positive safe integer/
    );
  }
});

it('keeps six distinct revisions when configured', async () => {
  const request = createClient({ maxCachedBundleRevisions: 6 });
  const files = await Promise.all(
    ['AAAA', 'AACA', 'AAEA', 'AAGA', 'AAIA', 'AAKA'].map(async (mappings) =>
      embeddedURL((await request(url, mappings)).data)
    )
  );
  for (const file of files) {
    assert.equal((await request(file.replace('.bundle', '.map'))).status, 200);
  }
});

it('refreshes recency on map reads, symbolication and conditional bundle hits', async () => {
  const request = createClient({ maxCachedBundleRevisions: 2 });
  const first = embeddedURL((await request(url, 'AAAA')).data);
  const mapStatus = async (file: string) =>
    (await request(file.replace('.bundle', '.map'))).status;
  const second = embeddedURL((await request(url, 'AACA')).data);
  assert.equal(await mapStatus(first), 200);
  const third = embeddedURL((await request(url, 'AAEA')).data);
  assert.equal(await mapStatus(second), 410);
  const frame = { file: first, lineNumber: 1, column: 8 };
  const result = await request('/symbolicate', '', [frame]);
  assert.equal(JSON.parse(result.data.toString()).stack[0].file, 'probe.js');
  const fourth = embeddedURL((await request(url, 'AAGA')).data);
  assert.equal(await mapStatus(third), 410);
  const hit = await request(url, 'AAAA', undefined, 'AAAA');
  assert.equal(hit.status, 200);
  assert.equal(embeddedURL(hit.data), first);
  await request(url, 'AAIA');
  assert.equal(await mapStatus(fourth), 410);
  assert.equal(await mapStatus(first), 200);
});

it('warns once per missing revision across stack frames and map requests', async () => {
  const warnings: Report[] = [];
  const request = createClient({ maxCachedBundleRevisions: 1, warnings });
  const file = embeddedURL((await request(url, 'AAAA')).data);
  const frame = { file, lineNumber: 1, column: 8 };
  await request('/symbolicate', '', [{ ...frame, lineNumber: 200 }]);
  const next = embeddedURL((await request(url, 'AACA')).data);
  await request('/symbolicate', '', [
    { ...frame, file: file + '&modulesOnly=true' },
  ]);
  await request(file.replace('.bundle', '.map') + '&modulesOnly=1');
  assert.equal(warnings.length, 0);
  await request('/symbolicate', '', [frame, frame]);
  assert.equal(warnings.length, 1);
  await request(file.replace('.bundle', '.map'));
  assert.equal(warnings.length, 1);
  await request(url, 'AAEA');
  await request('/symbolicate', '', [{ ...frame, file: next }]);
  assert.equal(warnings.length, 2);
});

it('leaves revisioned Fast Refresh maps and frames to Metro', async () => {
  const request = createClient();
  const location = embeddedURL((await request(url, 'AAAA')).data);
  const mapUrl = location.replace('index.bundle', 'probe.js.map');
  const hotFrames = [
    {
      file: 'http://localhost/probe.inline-0123456789abcdef.js.bundle//&platform=android&dev=true&modulesOnly=true&virtual=true',
      lineNumber: 12,
      column: 20,
    },
  ];
  for (const flag of ['true', '1']) {
    const response = await request(mapUrl + '&modulesOnly=' + flag);
    assert.equal(response.data.toString(), 'source');
    hotFrames.push({
      file:
        location.replace('index.bundle', 'probe.js.bundle') +
        '&modulesOnly=' +
        flag,
      lineNumber: 1,
      column: 8,
    });
  }
  const result = await request('/symbolicate', '', hotFrames);
  assert.deepEqual(JSON.parse(result.data.toString()).stack, hotFrames);
});

it('applies excludeSource to each map request without changing the snapshot', async () => {
  const request = createClient();
  for (const initial of [url, url + '&excludeSource=true']) {
    const location = embeddedURL((await request(initial, 'AAAA')).data);
    const mapUrl = new URL(location.replace('.bundle', '.map'));
    for (const flag of ['true', '1', 'false', '0']) {
      mapUrl.searchParams.set('excludeSource', flag);
      const response = await request(mapUrl.href);
      const map = JSON.parse(response.data.toString());
      if (flag === 'true' || flag === '1') {
        assert.equal(map.sourcesContent, undefined);
      } else {
        assert.deepEqual(map.sourcesContent, ['globalThis.value = 42;']);
      }
    }
  }
});

it('uses the parent source and filters source text in indexed Metro maps', async () => {
  const request = createClient({ indexed: true });
  const { data } = await request(url.replace('android', 'ios'), 'AAGA');
  const file = embeddedURL(data);
  const mapUrl = file.replace('.bundle', '.map');
  const filtered = await request(mapUrl + '&excludeSource=1');
  assert.doesNotMatch(filtered.data.toString(), /sourcesContent/);
  const full = await request(mapUrl);
  const { sections } = JSON.parse(full.data.toString());
  assert.deepEqual(sections[1].map.sourcesContent, ['globalThis.value = 42;']);
  const result = await request('/symbolicate', '', [
    { file, lineNumber: 2, column: 8 },
  ]);
  const { stack, codeFrame } = JSON.parse(result.data.toString());
  assert.deepEqual(stack, [{ file: 'probe.js', lineNumber: 4, column: 0 }]);
  assert.match(codeFrame.content, /originalSource/);
});

it('infers native platforms from the bundle entry when the query omits them', async () => {
  const request = createClient();
  for (const path of [
    '/index.ios.bundle?dev=true',
    '/src/index.android.bundle',
    '/index.bundle?bundleEntry=src/index.ios.bundle',
    '/index.web.bundle?platform=ios',
  ]) {
    const { data } = await request(path, 'AAAA');
    assert.equal(data.subarray(0, 8).toString('hex'), 'c61fbc03c103191f');
  }
});

it('passes through web, production and partial bundles', async () => {
  const request = createClient();
  for (const path of [
    '/index.bundle',
    '/index.web.bundle',
    '/index.ios.bundle?platform=web',
    '/index.android.bundle?dev=false',
    '/index.ios.bundle?modulesOnly=true',
    '/index.ios.bundle?bundleEntry=src/index.web.bundle',
    url.replace('android', 'web'),
    url.replace('true', 'false'),
    url + '&modulesOnly=1',
  ]) {
    assert.equal((await request(path)).data.toString(), 'source');
  }
});

function embeddedURL(data: Buffer) {
  const match = data
    .toString('latin1')
    .match(
      /http:\/\/localhost\/index\.bundle\?platform=(?:android|ios)&dev=true&unstable_sourceMap=true&hbcRevision=[a-f0-9]{64}/
    );
  assert.ok(match, 'Expected a revisioned source URL in the bytecode');
  return match[0];
}

type Report = { type: string; level: string; data: string };

function createClient({
  indexed = false,
  projectRoot,
  getHermesCompilerPath,
  maxCachedBundleRevisions,
  warnings = [],
  rawBody,
  functionName,
  lastModified,
  customizeStack,
}: {
  indexed?: boolean;
  projectRoot?: string;
  getHermesCompilerPath?: (projectRoot: string) => string;
  maxCachedBundleRevisions?: number;
  warnings?: Report[];
  rawBody?: 'string' | 'buffer' | 'promised buffer';
  functionName?: string;
  lastModified?: () => string;
  customizeStack?: (
    stack: Record<string, unknown>[]
  ) => Record<string, unknown>[];
} = {}) {
  const config = getBundleModeMetroConfig(
    {
      serializer: {},
      resolver: {},
      symbolicator: { customizeStack },
      projectRoot,
      reporter: { update: (event: Report) => warnings.push(event) },
    },
    { devBytecode: true, maxCachedBundleRevisions, getHermesCompilerPath }
  );
  const handle = config.server.enhanceMiddleware(
    async (
      req: Readable & {
        url: string;
        rawBody?: Buffer | string;
        headers: { mappings: string; 'if-modified-since'?: string };
      },
      res: {
        statusCode: number;
        setHeader: (key: string, value: string) => void;
        end: (data: string) => void;
      }
    ) => {
      if (req.url === '/symbolicate') {
        for await (const body of req) {
          if (rawBody) {
            assert.equal(req.rawBody?.toString(), body.toString());
            assert.equal(Buffer.isBuffer(req.rawBody), rawBody !== 'string');
          }
          const result = JSON.parse(body.toString());
          if (customizeStack) {
            const symbolicate =
              require('metro/private/Server/symbolicate').default;
            result.stack = await symbolicate(result.stack, [], config, {});
          }
          if (indexed) {
            const frame = result.stack[0];
            result.codeFrame = {
              fileName: frame.file,
              location: { row: frame.lineNumber, column: frame.column },
              content: 'newerSource',
            };
          }
          res.end(JSON.stringify(result));
        }
        return;
      }
      res.setHeader('Content-Type', 'application/javascript');
      if (!req.url.includes('inlineSourceMap=true')) return res.end('source');
      const date = lastModified?.() ?? req.headers.mappings;
      if (req.headers['if-modified-since'] === date) {
        res.statusCode = 304;
        return res.end('');
      }
      res.setHeader('Last-Modified', date);
      res.setHeader('Content-Location', 'http://localhost/index.bundle');
      const map = {
        version: 3,
        sources: ['probe.js'],
        sourcesContent: ['globalThis.value = 42;'],
        names: [],
        mappings: req.headers.mappings,
        ...(functionName && {
          x_facebook_sources: [[{ names: [functionName], mappings: 'AA' }]],
        }),
      };
      const sourceMap = indexed
        ? {
            version: 3,
            sections: [
              {
                offset: { line: 0, column: 0 },
                map: { ...map, sourcesContent: ['\n\n\noriginalSource();'] },
              },
              {
                offset: { line: 1, column: 0 },
                map: {
                  ...map,
                  sources: ['probe.inline-0123456789abcdef.js?virtual=true'],
                },
              },
            ],
          }
        : map;
      const code = indexed
        ? '\nglobalThis.value = 42;'
        : 'globalThis.value = 42;';
      res.end(
        code +
          '\n//# sourceMappingURL=data:application/json;charset=utf-8;base64,' +
          Buffer.from(JSON.stringify(sourceMap)).toString('base64') +
          '\n//# sourceURL=http://localhost/index.bundle'
      );
    }
  );

  return (path: string, mappings = '', stack?: unknown[], modified?: string) =>
    new Promise<{
      status: number;
      location: string | undefined;
      lastModified: string | undefined;
      data: Buffer;
    }>((resolve, reject) => {
      const headers = new Map<string, string>();
      const body = stack && JSON.stringify({ stack });
      const bytes = body && (rawBody === 'string' ? body : Buffer.from(body));
      const req = Object.assign(
        Readable.from(body && !rawBody ? [Buffer.from(body)] : []),
        {
          ...(body &&
            rawBody && {
              rawBody:
                rawBody === 'promised buffer' ? Promise.resolve(bytes) : bytes,
            }),
          headers: {
            host: 'localhost',
            mappings,
            'if-modified-since': modified,
          },
          method: stack ? 'POST' : 'GET',
          url: path,
        }
      );
      const res = {
        statusCode: 200,
        setHeader: headers.set.bind(headers),
        getHeader: headers.get.bind(headers),
        removeHeader: headers.delete.bind(headers),
        end(data: Buffer | string) {
          resolve({
            status: res.statusCode,
            location: headers.get('Content-Location'),
            lastModified: headers.get('Last-Modified'),
            data: Buffer.from(data),
          });
        },
      };
      handle(req, res, reject);
    });
}
