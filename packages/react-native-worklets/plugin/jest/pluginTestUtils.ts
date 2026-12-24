export function countOccurrences(haystack: string, needle: string): number {
  if (!needle) {
    return 0;
  }
  let count = 0;
  let from = 0;
  while (true) {
    const idx = haystack.indexOf(needle, from);
    if (idx === -1) {
      break;
    }
    count++;
    from = idx + needle.length;
  }
  return count;
}

export function decodeWorkletModules(code: string): string[] {
  return Array.from(
    code.matchAll(/metro:inline;base64,([A-Za-z0-9+/=]+)/g)
  ).flatMap(([, encoded]) => {
    const source = Buffer.from(encoded, 'base64').toString('utf8');
    return [source, ...decodeWorkletModules(source)];
  });
}
