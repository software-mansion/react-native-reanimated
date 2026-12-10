import { FlashList } from '@shopify/flash-list';
import type { ComponentType, ReactElement } from 'react';
import type { ScrollViewProps } from 'react-native';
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

const OFFSET = 'USE_SCROLL_OFFSET_VALUE';
const DATA = [...Array(100).keys()];
const ITEM_HEIGHT = 50;
const LIST_HEIGHT = 300;
const FIRST_OFFSET = 100;
const SECOND_OFFSET = 50;

const AnimatedFlashList = Animated.createAnimatedComponent(FlashList<number>);
const AnimatedSectionList = Animated.createAnimatedComponent(
  SectionList<number>
);
const AnimatedRNGHScrollView = Animated.createAnimatedComponent(RNGHScrollView);

const SECTIONS = Array.from({ length: 10 }, (_, i) => ({
  title: `Section ${i}`,
  data: DATA.slice(i * 10, (i + 1) * 10),
}));

let scrollList: ((offset: number) => void) | null = null;

function setScrollTarget<TRef extends InstanceOrElement>(
  ref: AnimatedRef<TRef>
) {
  scrollList = (offset) =>
    scheduleOnUI(() => {
      'worklet';
      scrollTo(ref, 0, offset, false);
    });
}

function useRegisteredScrollOffset<TRef extends InstanceOrElement>(
  ref: AnimatedRef<TRef>
) {
  setScrollTarget(ref);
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
  setScrollTarget(ref);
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

function FlatListBase(props: {
  renderScrollComponent?: (props: ScrollViewProps) => ReactElement;
}) {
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

function scrollListAndReadOffset(offset: number) {
  if (!scrollList) {
    throw new Error('Scroll target was not set');
  }
  // A scroll command sent before the native scroll view mounts is dropped, so it is sent again on every read.
  scrollList(offset);
  return getSharedValue<number>(OFFSET);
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
  { name: 'SectionList', Component: SectionListExample },
  { name: 'FlashList', Component: FlashListExample },
  { name: 'ScrollView from RNGH', Component: RNGHScrollViewExample },
  {
    name: 'ScrollView with scrollViewOffset prop',
    Component: ScrollViewWithOffsetProp,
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
      await expectEventually(() => scrollListAndReadOffset(FIRST_OFFSET)).toBe(
        FIRST_OFFSET,
        ComparisonMode.PIXEL
      );
      await expectEventually(() => scrollListAndReadOffset(SECOND_OFFSET)).toBe(
        SECOND_OFFSET,
        ComparisonMode.PIXEL
      );
    }
  );
});

const styles = StyleSheet.create({
  list: {
    height: LIST_HEIGHT,
  },
  item: {
    height: ITEM_HEIGHT,
  },
});
