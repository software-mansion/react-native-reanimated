import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { it } from 'node:test';

const require = createRequire(import.meta.url);
const {
  getBundleModeMetroConfig,
} = require('react-native-worklets/bundleMode');
const url = '/index.bundle?platform=android&dev=true';

it('keeps development bytecode opt-in', () => {
  const config = getBundleModeMetroConfig({ serializer: {}, resolver: {} });
  assert.equal(config.server, undefined);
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

it('evicts the least recently served bundle when a fifth revision arrives', async () => {
  const request = createClient();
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
  assert.equal(await mapStatus(expired.file), 410);
  const stale = await request('/symbolicate', '', [expired]);
  assert.deepEqual(JSON.parse(stale.data.toString()).stack, [expired]);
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
  const request = createClient(true);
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

it('passes through web, production and partial bundles', async () => {
  const request = createClient();
  for (const path of [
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
      /http:\/\/localhost\/index\.bundle\?platform=(?:android|ios)&dev=true(?:&excludeSource=true)?&hbcRevision=[a-f0-9]{64}/
    );
  assert.ok(match, 'Expected a revisioned source URL in the bytecode');
  return match[0];
}

function createClient(indexed = false) {
  const config = getBundleModeMetroConfig(
    { serializer: {}, resolver: {} },
    { devBytecode: true }
  );
  const handle = config.server.enhanceMiddleware(
    async (
      req: Readable & { url: string; headers: { mappings: string } },
      res: {
        setHeader: (key: string, value: string) => void;
        end: (data: string) => void;
      }
    ) => {
      if (req.url === '/symbolicate') {
        for await (const body of req) {
          const result = JSON.parse(body.toString());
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
      res.setHeader('Content-Location', 'http://localhost/index.bundle');
      const map = {
        version: 3,
        sources: ['probe.js'],
        sourcesContent: ['globalThis.value = 42;'],
        names: [],
        mappings: req.headers.mappings,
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

  return (path: string, mappings = '', stack?: unknown[]) =>
    new Promise<{ status: number; location: string | undefined; data: Buffer }>(
      (resolve, reject) => {
        const headers = new Map<string, string>();
        const req = Object.assign(
          Readable.from(stack ? [Buffer.from(JSON.stringify({ stack }))] : []),
          {
            headers: { host: 'localhost', mappings },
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
              data: Buffer.from(data),
            });
          },
        };
        handle(req, res, reject);
      }
    );
}
