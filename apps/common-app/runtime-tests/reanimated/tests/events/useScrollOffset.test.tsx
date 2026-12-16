import { FlashList } from '@shopify/flash-list';
import type { ComponentRef, ComponentType } from 'react';
import { useRef } from 'react';
import type { FlatListProps, ScrollView, ScrollViewProps } from 'react-native';
import { SectionList, StyleSheet, Text, View } from 'react-native';
import { ScrollView as RNGHScrollView } from 'react-native-gesture-handler';
import type { AnimatedRef } from 'react-native-reanimated';
import Animated, {
  scrollTo,
  useAnimatedRef,
  useScrollOffset,
  useSharedValue,
} from 'react-native-reanimated';
import type { InstanceOrElement } from 'react-native-reanimated/lib/typescript/commonTypes';
import { scheduleOnUI } from 'react-native-worklets';

import {
  beforeEach,
  describe,
  expectEventually,
  getSharedValue,
  registerValue,
  render,
  test,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';

// useScrollOffset and the scrollViewOffset prop follow the offset of every kind
// of scrollable, there and back. The test scrolls with scrollTo, so drag and
// momentum events are not covered: ScrollViewOffsetExample stays for those.

const OFFSET = 'USE_SCROLL_OFFSET_VALUE';
const DATA = [...Array(100).keys()];
const ITEM_SIZE = 50;
const LIST_HEIGHT = 300;
const FIRST_OFFSET = 100;
const SECOND_OFFSET = 50;
const WARM_UP_OFFSETS = [10, 20];

const AnimatedFlashList = Animated.createAnimatedComponent(FlashList<number>);
const AnimatedSectionList = Animated.createAnimatedComponent(
  SectionList<number>
);
const AnimatedRNGHScrollView = Animated.createAnimatedComponent(RNGHScrollView);

const SECTIONS = Array.from({ length: 10 }, (_, i) => ({
  title: `Section ${i}`,
  data: DATA.slice(i * 10, (i + 1) * 10),
}));

type Axis = 'x' | 'y';

type ScrollViewInstance = ComponentRef<typeof ScrollView>;

let scrollList: ((offset: number) => void) | null = null;

function setAnimatedScrollTarget<TRef extends InstanceOrElement>(
  ref: AnimatedRef<TRef>,
  axis: Axis = 'y'
) {
  scrollList = (offset) => {
    const x = axis === 'x' ? offset : 0;
    const y = axis === 'y' ? offset : 0;
    scheduleOnUI(() => {
      'worklet';
      scrollTo(ref, x, y, false);
    });
  };
}

function setScrollViewTarget(getScrollView: () => ScrollViewInstance | null) {
  scrollList = (offset) =>
    getScrollView()?.scrollTo({ x: 0, y: offset, animated: false });
}

function useRegisteredScrollOffset<TRef extends InstanceOrElement>(
  ref: AnimatedRef<TRef>,
  axis: Axis = 'y'
) {
  setAnimatedScrollTarget(ref, axis);
  registerValue(OFFSET, useScrollOffset(ref));
}

function Item({ item }: { item: number }) {
  return <Text style={styles.item}>{item}</Text>;
}

function Rows() {
  return DATA.map((item) => <Item key={item} item={item} />);
}

function ScrollViewWithOffsetProp() {
  const ref = useAnimatedRef<Animated.ScrollView>();
  const offset = useSharedValue(0);
  setAnimatedScrollTarget(ref);
  registerValue(OFFSET, offset);
  return (
    <Animated.ScrollView
      ref={ref}
      scrollViewOffset={offset}
      style={styles.list}>
      <Rows />
    </Animated.ScrollView>
  );
}

// A scroll view without a ref can't be scrolled from here. It tracks the offset
// through the same internal animated ref as these two, and ScrollView.test.tsx
// covers it in Jest.
function ScrollViewWithOffsetPropAndRefObject() {
  const ref = useRef<ScrollViewInstance>(null);
  const offset = useSharedValue(0);
  setScrollViewTarget(() => ref.current);
  registerValue(OFFSET, offset);
  return (
    <Animated.ScrollView
      ref={ref}
      scrollViewOffset={offset}
      style={styles.list}>
      <Rows />
    </Animated.ScrollView>
  );
}

function ScrollViewWithOffsetPropAndCallbackRef() {
  const offset = useSharedValue(0);
  registerValue(OFFSET, offset);
  return (
    <Animated.ScrollView
      ref={(scrollView: ScrollViewInstance | null) => {
        if (scrollView) {
          setScrollViewTarget(() => scrollView);
        }
      }}
      scrollViewOffset={offset}
      style={styles.list}>
      <Rows />
    </Animated.ScrollView>
  );
}

function HorizontalScrollView() {
  const ref = useAnimatedRef<Animated.ScrollView>();
  useRegisteredScrollOffset(ref, 'x');
  return (
    <Animated.ScrollView ref={ref} horizontal style={styles.list}>
      {DATA.map((item) => (
        <Text key={item} style={styles.column}>
          {item}
        </Text>
      ))}
    </Animated.ScrollView>
  );
}

function FlatListBase(
  props: Pick<FlatListProps<number>, 'renderScrollComponent'>
) {
  const ref = useAnimatedRef<Animated.FlatList<number>>();
  useRegisteredScrollOffset(ref);
  return (
    <Animated.FlatList
      ref={ref}
      data={DATA}
      renderItem={Item}
      style={styles.list}
      {...props}
    />
  );
}

function FlatListWithProvidedOffset() {
  const ref = useAnimatedRef<Animated.FlatList<number>>();
  const providedOffset = useSharedValue(0);
  setAnimatedScrollTarget(ref);
  useScrollOffset(ref, providedOffset);
  registerValue(OFFSET, providedOffset);
  return (
    <Animated.FlatList
      ref={ref}
      data={DATA}
      renderItem={Item}
      style={styles.list}
    />
  );
}

function FlatListWithScrollComponent() {
  return (
    <FlatListBase
      renderScrollComponent={(props) => <Animated.ScrollView {...props} />}
    />
  );
}

// #9202 (fixed in #9286): the ref that VirtualizedList adds reaches the inner scroll view
// through the props spread, but findNodeHandle on the list returns the wrapping View.
function WrappedScrollComponent(props: ScrollViewProps) {
  return (
    <View>
      <Animated.ScrollView {...props} />
    </View>
  );
}

function FlatListWithWrappedScrollComponent() {
  return (
    <FlatListBase
      renderScrollComponent={(props) => <WrappedScrollComponent {...props} />}
    />
  );
}

function SectionListExample() {
  const ref = useAnimatedRef<typeof AnimatedSectionList>();
  useRegisteredScrollOffset(ref);
  return (
    <AnimatedSectionList
      ref={ref}
      sections={SECTIONS}
      renderItem={Item}
      renderSectionHeader={({ section }) => <Text>{section.title}</Text>}
      stickySectionHeadersEnabled={false}
      style={styles.list}
    />
  );
}

function FlashListExample() {
  const ref = useAnimatedRef<typeof AnimatedFlashList>();
  useRegisteredScrollOffset(ref);
  return (
    <View style={styles.list}>
      <AnimatedFlashList ref={ref} data={DATA} renderItem={Item} />
    </View>
  );
}

function RNGHScrollViewExample() {
  const ref = useAnimatedRef<typeof AnimatedRNGHScrollView>();
  useRegisteredScrollOffset(ref);
  return (
    <AnimatedRNGHScrollView ref={ref} style={styles.list}>
      <Rows />
    </AnimatedRNGHScrollView>
  );
}

function getScroll() {
  if (!scrollList) {
    throw new Error('Scroll target was not set');
  }
  return scrollList;
}

// The hook misses a scroll that lands before its handler is registered, and
// repeating the same offset emits no event. So alternate between two offsets.
async function waitUntilOffsetIsTracked() {
  const scroll = getScroll();
  let attempt = 0;
  await expectEventually(() => {
    scroll(WARM_UP_OFFSETS[attempt++ % WARM_UP_OFFSETS.length]);
    return getSharedValue<number>(OFFSET);
  }).not.toBe(0);
}

async function scrollAndExpectOffset(offset: number) {
  getScroll()(offset);
  await expectEventually(() => getSharedValue<number>(OFFSET)).toBe(
    offset,
    ComparisonMode.PIXEL
  );
}

const CASES: Array<{ name: string; Component: ComponentType }> = [
  {
    name: 'FlatList with renderScrollComponent wrapped in a View',
    Component: FlatListWithWrappedScrollComponent,
  },
  {
    name: 'FlatList with renderScrollComponent',
    Component: FlatListWithScrollComponent,
  },
  { name: 'FlatList', Component: FlatListBase },
  {
    name: 'FlatList with a provided offset',
    Component: FlatListWithProvidedOffset,
  },
  { name: 'SectionList', Component: SectionListExample },
  { name: 'FlashList', Component: FlashListExample },
  { name: 'ScrollView from RNGH', Component: RNGHScrollViewExample },
  { name: 'horizontal ScrollView', Component: HorizontalScrollView },
  {
    name: 'ScrollView with scrollViewOffset prop',
    Component: ScrollViewWithOffsetProp,
  },
  {
    name: 'ScrollView with scrollViewOffset prop and a ref object',
    Component: ScrollViewWithOffsetPropAndRefObject,
  },
  {
    name: 'ScrollView with scrollViewOffset prop and a callback ref',
    Component: ScrollViewWithOffsetPropAndCallbackRef,
  },
];

describe('useScrollOffset', () => {
  beforeEach(() => {
    scrollList = null;
  });

  test.each(CASES)(
    'follows the scroll offset of ${name}',
    async ({ Component }) => {
      await render(<Component />);
      await waitUntilOffsetIsTracked();
      await scrollAndExpectOffset(FIRST_OFFSET);
      await scrollAndExpectOffset(SECOND_OFFSET);
    }
  );
});

const styles = StyleSheet.create({
  list: {
    height: LIST_HEIGHT,
  },
  item: {
    height: ITEM_SIZE,
  },
  column: {
    width: ITEM_SIZE,
  },
});
