function makeWorklet(offset) {
  return () => {
    'worklet';
    return require('./__fixtures__/value').value + offset;
  };
}

test('loads inline worklets and resolves dependencies relative to the importer', () => {
  const first = makeWorklet(2);
  const second = makeWorklet(3);
  expect(first.__workletHash).toBeTruthy();
  expect(second.__workletHash).toBe(first.__workletHash);
  expect(first()).toBe(42);
  expect(second()).toBe(43);
});
