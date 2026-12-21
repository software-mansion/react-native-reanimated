import type { ReactNode } from 'react';
import type { TextStyle } from 'react-native';
import { StyleSheet, Text, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import Animated, {
  makeMutable,
  useAnimatedProps,
} from 'react-native-reanimated';

import {
  describe,
  expect,
  getTestComponent,
  render,
  test,
  useTestRef,
  wait,
} from '../../../ReJest/RuntimeTestsApi';

type Run = string | { id: number; text: string };
type TextRuns = { current: Run[]; previous: Run[][] };

const CONTAINER = 'CONTAINER';
const WORLD: Run[] = ['Hello ', { id: 1, text: 'world' }, '!'];

function AnimatedText({
  runs,
  numberOfLines,
  width,
  height,
  style,
}: {
  runs: SharedValue<TextRuns>;
  numberOfLines?: number;
  width?: number;
  height?: number;
  style?: TextStyle;
}) {
  const animatedProps = useAnimatedProps(() => ({
    children: runs.value.current
      .map((run) => (typeof run === 'string' ? run : run.text))
      .join(''),
    reanimatedTextRuns: runs.value,
  }));
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[styles.text, { width, height }, style]}>
      <Animated.Text animatedProps={animatedProps} />
    </Text>
  );
}

function Container({ children }: { children: ReactNode }) {
  const ref = useTestRef(CONTAINER);
  return (
    <View ref={ref} collapsable={false} style={styles.container}>
      {children}
    </View>
  );
}

function makeRuns(...current: Run[]) {
  return makeMutable<TextRuns>({ current, previous: [] });
}

async function setRuns(runs: SharedValue<TextRuns>, current: Run[]) {
  runs.value = { current, previous: [] };
  await wait(200);
}

async function getMountedTexts() {
  return (await getTestComponent(CONTAINER).getMountedTexts()) ?? [];
}

async function getVisibleTexts() {
  return (await getMountedTexts()).map(({ text }) => text).join('|');
}

describe('Text overlays', () => {
  test('draws a new word on top of the text until it is no longer marked', async () => {
    const runs = makeRuns('Hello');
    await render(
      <Container>
        <AnimatedText runs={runs} />
      </Container>
    );
    await setRuns(runs, WORLD);
    expect(await getVisibleTexts()).toBe('Hello _____!|world');

    await setRuns(runs, ['Hello world!']);
    expect(await getVisibleTexts()).toBe('Hello world!');
  });

  test('moves the overlay between words without changing the string', async () => {
    const runs = makeRuns(...WORLD);
    await render(
      <Container>
        <AnimatedText runs={runs} />
      </Container>
    );
    await wait(200);
    expect(await getVisibleTexts()).toBe('Hello _____!|world');

    await setRuns(runs, [{ id: 2, text: 'Hello' }, ' world!']);
    expect(await getVisibleTexts()).toBe('_____ world!|Hello');

    await setRuns(runs, WORLD);
    expect(await getVisibleTexts()).toBe('Hello _____!|world');
  });

  test('draws a word that is marked from the first render', async () => {
    const runs = makeRuns(...WORLD);
    await render(
      <Container>
        <AnimatedText runs={runs} />
      </Container>
    );
    await wait(200);
    expect(await getVisibleTexts()).toBe('Hello _____!|world');
  });

  test('draws words at the start, in the middle and at the end', async () => {
    const runs = makeRuns('Hello');
    await render(
      <Container>
        <AnimatedText runs={runs} />
      </Container>
    );
    await setRuns(runs, [
      { id: 1, text: 'one' },
      ' ',
      { id: 2, text: 'two' },
      ' ',
      { id: 3, text: 'three' },
    ]);
    expect(await getVisibleTexts()).toBe('___ ___ _____|one|two|three');
  });

  test('places the word where the text has it', async () => {
    const runs = makeRuns('Hello');
    await render(
      <Container>
        <AnimatedText runs={runs} />
        <Text style={styles.text}>Hello </Text>
      </Container>
    );
    await setRuns(runs, WORLD);
    const [text, prefix, word] = await getMountedTexts();
    expect(word.y).toBe(text.y);
    expect(Math.abs(word.x - text.x - prefix.width) <= 1).toBe(true);
  });

  test('moves the word together with the text', async () => {
    const runs = makeRuns('Hello');
    const tree = (top: number) => (
      <Container>
        <View style={{ height: top }} />
        <AnimatedText runs={runs} />
      </Container>
    );
    await render(tree(10));
    await setRuns(runs, WORLD);
    const [, before] = await getMountedTexts();

    await render(tree(50));
    await wait(200);
    const [text, after] = await getMountedTexts();
    expect(await getVisibleTexts()).toBe('Hello _____!|world');
    expect(after.y - before.y).toBe(40);
    expect(after.y).toBe(text.y);
  });

  test('keeps the word when React adds, moves and removes its siblings', async () => {
    const runs = makeRuns('Hello');
    const tree = (...keys: string[]) => (
      <Container>
        {keys.map((key) =>
          key === 'text' ? (
            <AnimatedText key={key} runs={runs} />
          ) : (
            <Text key={key}>{key}</Text>
          )
        )}
      </Container>
    );
    await render(tree('a', 'text'));
    await setRuns(runs, WORLD);

    await render(tree('a', 'text', 'b', 'c'));
    await wait(200);
    expect(await getVisibleTexts()).toBe('a|Hello _____!|b|c|world');

    await render(tree('c', 'b', 'text'));
    await wait(200);
    expect(await getVisibleTexts()).toBe('c|b|Hello _____!|world');

    await render(tree('c'));
    await wait(200);
    expect(await getVisibleTexts()).toBe('c');
  });

  test('lets two texts use the same word id', async () => {
    const first = makeRuns('Hello');
    const second = makeRuns('Bye');
    await render(
      <Container>
        <AnimatedText runs={first} />
        <AnimatedText runs={second} />
      </Container>
    );
    await setRuns(first, WORLD);
    await setRuns(second, ['Bye ', { id: 1, text: 'moon' }, '?']);
    expect(await getVisibleTexts()).toBe('Hello _____!|Bye ____?|world|moon');

    await setRuns(first, ['Hello']);
    expect(await getVisibleTexts()).toBe('Hello|Bye ____?|moon');
  });

  test('draws the word of a text that was empty', async () => {
    const runs = makeRuns('Hello');
    await render(
      <Container>
        <AnimatedText runs={runs} />
      </Container>
    );
    await setRuns(runs, []);
    await setRuns(runs, WORLD);
    expect(await getVisibleTexts()).toBe('Hello _____!|world');
  });

  test('draws the word while the text changes every frame', async () => {
    const runs = makeRuns('Hello');
    await render(
      <Container>
        <AnimatedText runs={runs} />
      </Container>
    );
    let isWordDrawn = false;
    for (let i = 10; i < 30; i++) {
      runs.value = { current: [...WORLD, `${i}`], previous: [] };
      await wait(16);
      const texts = await getVisibleTexts();
      const hasWord = /^Hello _____!\d\d\|world$/.test(texts);
      expect(hasWord || (!isWordDrawn && texts === 'Hello')).toBe(true);
      isWordDrawn ||= hasWord;
    }
    expect(isWordDrawn).toBe(true);
    await wait(200);
    expect(await getVisibleTexts()).toBe('Hello _____!29|world');
  });

  test('keeps the word after a render', async () => {
    const runs = makeRuns('Hello');
    await render(
      <Container>
        <AnimatedText runs={runs} />
      </Container>
    );
    await setRuns(runs, WORLD);
    await render(
      <Container>
        <AnimatedText runs={runs} width={290} />
      </Container>
    );
    await wait(200);
    expect(await getVisibleTexts()).toBe('Hello _____!|world');
  });

  test('does not hide a word that is cut off', async () => {
    const runs = makeRuns('Hello');
    await render(
      <Container>
        <AnimatedText runs={runs} numberOfLines={1} width={70} />
      </Container>
    );
    await setRuns(runs, WORLD);
    expect((await getVisibleTexts()).includes('_')).toBe(false);
    expect((await getMountedTexts()).length).toBe(1);
  });

  test('stops hiding a word once the number of lines cuts it off', async () => {
    const runs = makeRuns('Hello');
    const tree = (numberOfLines: number) => (
      <Container>
        <AnimatedText
          runs={runs}
          numberOfLines={numberOfLines}
          width={70}
          height={60}
        />
      </Container>
    );
    await render(tree(2));
    await setRuns(runs, WORLD);
    expect(await getVisibleTexts()).toBe('Hello _____!|world');

    await render(tree(1));
    await wait(200);
    expect((await getVisibleTexts()).includes('_')).toBe(false);
    expect((await getMountedTexts()).length).toBe(1);
  });

  test('does not hide a word of a transparent or transformed text', async () => {
    const runs = makeRuns('Hello');
    const tree = (style?: TextStyle) => (
      <Container>
        <AnimatedText runs={runs} style={style} />
      </Container>
    );
    await render(tree());
    await setRuns(runs, WORLD);
    expect(await getVisibleTexts()).toBe('Hello _____!|world');

    for (const style of [
      { opacity: 0.5 },
      { transform: [{ translateX: 20 }] },
    ]) {
      await render(tree(style));
      await wait(200);
      expect(await getVisibleTexts()).toBe('Hello world!');
    }

    await render(tree({ opacity: 1, transform: [{ translateX: 0 }] }));
    await wait(200);
    expect(await getVisibleTexts()).toBe('Hello _____!|world');
  });

  test('does not hide a word below a fixed height', async () => {
    const runs = makeRuns('Hello');
    await render(
      <Container>
        <AnimatedText runs={runs} width={70} height={26} />
      </Container>
    );
    await setRuns(runs, WORLD);
    expect(await getVisibleTexts()).toBe('Hello world!');
  });
});

const styles = StyleSheet.create({
  container: { alignItems: 'flex-start' },
  text: { fontSize: 20 },
});
