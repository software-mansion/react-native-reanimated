import { FormData } from '../packages/react-native-worklets/src/networking/FormData';

let form = new FormData();
let expected: [string, string][] = [];
let rejectedInvalidValue = true;

export function reset() {
  form = new FormData();
  expected = [];
}

export function append(name: 'a' | 'b', value: '1' | '2') {
  if (expected.length >= 3) return;
  form.append(name, value);
  expected.push([name, value]);
}

export function set(name: 'a' | 'b', value: '1' | '2') {
  const index = expected.findIndex(([key]) => key === name);
  if (index === -1 && expected.length >= 3) return;
  form.set(name, value);
  expected = expected.filter(([key]) => key !== name);
  expected.splice(index === -1 ? expected.length : index, 0, [name, value]);
}

export function setInvalid(name: 'a' | 'b') {
  try {
    form.set(name, {});
    rejectedInvalidValue = false;
  } catch (error) {
    rejectedInvalidValue = error instanceof TypeError;
  }
}

export function remove(name: 'a' | 'b') {
  form.delete(name);
  expected = expected.filter(([key]) => key !== name);
}

export function entriesMatch() {
  const parts = form.getParts();
  return (
    rejectedInvalidValue &&
    parts.length === expected.length &&
    expected.every(
      ([name, value], i) =>
        parts[i].fieldName === name && parts[i].string === value
    )
  );
}
