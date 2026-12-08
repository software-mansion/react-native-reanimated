import type { TextStyle } from 'react-native';
import { Platform, Text } from 'react-native';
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

// A Text nested in another Text has no view that draws it, so even these reach
// the screen only through the attributed string of the outer paragraph.
const NESTED_STYLE_CHANGES: [name: string, from: TextStyle, to: TextStyle][] = [
  ['nested opacity', { opacity: 1 }, { opacity: 0.5 }],
  [
    'nested backgroundColor',
    { backgroundColor: 'white' },
    { backgroundColor: 'yellow' },
  ],
];

const ROWS = [
  ...STYLE_CHANGES.map((row) => ({ row, nested: false })),
  ...NESTED_STYLE_CHANGES.map((row) => ({ row, nested: true })),
];

let progressOfScreen: SharedValue<number> | null = null;

function StyledText({
  name,
  from,
  to,
  nested,
  progress,
}: {
  name: string;
  from: TextStyle;
  to: TextStyle;
  nested: boolean;
  progress: SharedValue<number>;
}) {
  const ref = useTestRef(name);
  const animatedStyle = useAnimatedStyle(() => (progress.value ? to : from));
  if (nested) {
    return (
      <Text ref={ref}>
        Abc <Animated.Text style={animatedStyle}>123</Animated.Text>
      </Text>
    );
  }
  return (
    <Animated.Text ref={ref} style={animatedStyle}>
      Abc 123
    </Animated.Text>
  );
}

function Screen() {
  const progress = useSharedValue(0);
  progressOfScreen = progress;
  return ROWS.map(({ row: [name, from, to], nested }) => (
    <StyledText
      key={name}
      name={name}
      from={from}
      to={to}
      nested={nested}
      progress={progress}
    />
  ));
}

async function readTextAttributes() {
  return Promise.all(
    ROWS.map(({ row: [name] }) =>
      getTestComponent(name).getCommittedTextAttributes()
    )
  );
}

async function propsWhere(
  isWrong: (attributes: string | null, index: number) => boolean
) {
  const attributes = await readTextAttributes();
  return ROWS.filter((_, index) => isWrong(attributes[index], index))
    .map(({ row: [name] }) => name)
    .join(', ');
}

describe('Animated.Text style', () => {
  test('commits every animated text style prop without a React render', async () => {
    await render(<Screen />);
    await expectEventually(
      () => propsWhere((attributes) => attributes === null),
      TIMEOUT_MS
    ).toBe('');
    const initial = await readTextAttributes();

    progressOfScreen!.value = 1;
    await expectEventually(
      () => propsWhere((attributes, index) => attributes === initial[index]),
      TIMEOUT_MS
    ).toBe('');

    progressOfScreen!.value = 0;
    await expectEventually(
      () => propsWhere((attributes, index) => attributes !== initial[index]),
      TIMEOUT_MS
    ).toBe('');
  });
});
