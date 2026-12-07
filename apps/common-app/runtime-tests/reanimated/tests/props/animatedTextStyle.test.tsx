import type { TextStyle } from 'react-native';
import { Platform } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';

import {
  describe,
  expectEventually,
  getTestComponent,
  render,
  test,
  useTestRef,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';

const TIMEOUT_MS = 500;

// Text draws each of these from the attributed string of its paragraph, so a
// change has to reach the committed shadow tree.
const STYLE_CHANGES: [name: string, from: TextStyle, to: TextStyle][] = [
  ['color', { color: 'black' }, { color: 'red' }],
  [
    'textDecorationColor',
    { textDecorationColor: 'black' },
    { textDecorationColor: 'red' },
  ],
  ['textShadowColor', { textShadowColor: 'black' }, { textShadowColor: 'red' }],
  [
    'fontFamily',
    {
      fontFamily: Platform.select({ ios: 'Helvetica', default: 'sans-serif' }),
    },
    { fontFamily: Platform.select({ ios: 'Courier', default: 'monospace' }) },
  ],
  ['fontSize', { fontSize: 14 }, { fontSize: 20 }],
  ['fontWeight', { fontWeight: '400' }, { fontWeight: '700' }],
  ['fontStyle', { fontStyle: 'normal' }, { fontStyle: 'italic' }],
  [
    'fontVariant',
    { fontVariant: ['lining-nums'] },
    { fontVariant: ['tabular-nums'] },
  ],
  ['letterSpacing', { letterSpacing: 0 }, { letterSpacing: 2 }],
  ['lineHeight', { lineHeight: 20 }, { lineHeight: 30 }],
  ['textAlign', { textAlign: 'left' }, { textAlign: 'right' }],
  [
    'writingDirection',
    { writingDirection: 'ltr' },
    { writingDirection: 'rtl' },
  ],
  [
    'textDecorationLine',
    { textDecorationLine: 'none' },
    { textDecorationLine: 'underline' },
  ],
  [
    'textDecorationStyle',
    { textDecorationStyle: 'solid' },
    { textDecorationStyle: 'dashed' },
  ],
  [
    'textShadowOffset',
    { textShadowOffset: { width: 0, height: 0 } },
    { textShadowOffset: { width: 2, height: 2 } },
  ],
  ['textShadowRadius', { textShadowRadius: 0 }, { textShadowRadius: 3 }],
  ['textTransform', { textTransform: 'none' }, { textTransform: 'uppercase' }],
];

let progressOfScreen: SharedValue<number> | null = null;

function StyledText({
  name,
  from,
  to,
  progress,
}: {
  name: string;
  from: TextStyle;
  to: TextStyle;
  progress: SharedValue<number>;
}) {
  const ref = useTestRef(name);
  const animatedStyle = useAnimatedStyle(() => (progress.value ? to : from));
  return (
    <Animated.Text ref={ref} style={animatedStyle}>
      Abc 123
    </Animated.Text>
  );
}

function Screen() {
  const progress = useSharedValue(0);
  progressOfScreen = progress;
  return STYLE_CHANGES.map(([name, from, to]) => (
    <StyledText
      key={name}
      name={name}
      from={from}
      to={to}
      progress={progress}
    />
  ));
}

async function readHashes() {
  return Promise.all(
    STYLE_CHANGES.map(([name]) =>
      getTestComponent(name).getTextAttributesHash()
    )
  );
}

async function propsWhere(
  isWrong: (hash: string | null, index: number) => boolean
) {
  const hashes = await readHashes();
  return STYLE_CHANGES.filter((_, index) => isWrong(hashes[index], index))
    .map(([name]) => name)
    .join(', ');
}

describe('Animated.Text style', () => {
  test('commits every animated text style prop without a React render', async () => {
    await render(<Screen />);
    await waitForFrames();
    const initial = await readHashes();

    progressOfScreen!.value = 1;
    await expectEventually(
      () => propsWhere((hash, index) => hash === initial[index]),
      TIMEOUT_MS
    ).toBe('');

    progressOfScreen!.value = 0;
    await expectEventually(
      () => propsWhere((hash, index) => hash !== initial[index]),
      TIMEOUT_MS
    ).toBe('');
  });
});
