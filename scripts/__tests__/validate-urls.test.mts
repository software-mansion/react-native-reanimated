import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const { groupFilesByUrl, isValidStatus } = createRequire(import.meta.url)(
  '../validate-urls.js'
);

describe('URL validation', () => {
  it('groups files once per page and keeps distinct queries', () => {
    const page = 'https://docs.invalid/guide';
    const files = groupFilesByUrl([
      { file: 'a', url: page + '#localhost' },
      { file: 'a', url: page + '#usage' },
      { file: 'b', url: page },
      { file: 'c', url: page + '?page=2' },
    ]);
    assert.deepEqual(
      files,
      new Map([
        [page, new Set(['a', 'b'])],
        [page + '?page=2', new Set(['c'])],
      ])
    );
  });

  it('checks exact exclusions before it removes fragments', () => {
    const page = 'https://docs.swmansion.com/react-native-worklets/docs';
    const files = groupFilesByUrl([
      { file: 'a', url: page },
      { file: 'b', url: page + '#setup' },
    ]);
    assert.deepEqual(files, new Map([[page, new Set(['b'])]]));
  });

  it('checks host rules only against the host', () => {
    const pages = [
      'https://docs.invalid/guides//youtu.be/123',
      'https://docs.invalid/?next=https://x.com/123',
      'https://notyoutube.com/123',
      'https://x.com.invalid/123',
      'https://github.com.invalid/user-attachments/assets/123',
      'https://docs.invalid/localhost',
      'https://[bad-url',
    ];
    const files = groupFilesByUrl(pages.map((url) => ({ file: 'a', url })));
    assert.deepEqual([...files.keys()], pages);
  });

  it('skips the selected hosts, subdomains and paths', () => {
    const pages = [
      'https://YOUTU.BE/123',
      'https://www.youtube.com/watch?v=123',
      'http://localhost:8081/test',
      'https://github.com/user-attachments/assets/123',
      'https://github.com/org/repo/pulls?q=good+first+issue',
    ];
    const files = groupFilesByUrl(pages.map((url) => ({ file: 'a', url })));
    assert.equal(files.size, 0);
  });

  it('applies extra status codes only to the selected host', () => {
    assert.ok(isValidStatus('https://swm-delivery.com/banner', 204));
    assert.ok(!isValidStatus('https://docs.invalid/swm-delivery.com', 204));
    assert.ok(!isValidStatus('https://swm-delivery.com.invalid/', 204));
  });
});
