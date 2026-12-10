import { StyleSheet, View } from 'react-native';
import type {
  AnimatedRef,
  ScrollEvent,
  SharedValue,
} from 'react-native-reanimated';
import Animated, {
  scrollTo,
  useAnimatedRef,
  useSharedValue,
} from 'react-native-reanimated';
import type * as ReanimatedCore from 'react-native-reanimated/lib/typescript/core';
import { scheduleOnUI } from 'react-native-worklets';

import {
  afterEach,
  describe,
  expect,
  expectEventually,
  getSharedValue,
  isViewMountedNatively,
  registerValue,
  render,
  test,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';

// The package does not export these, and its sources do not type-check outside it.
const { registerEventHandler, unregisterEventHandler } =
  require('react-native-reanimated/src/core') as typeof ReanimatedCore;

const FIRST_OFFSET = 'FIRST_HANDLER_LAST_OFFSET';
const SECOND_OFFSET = 'SECOND_HANDLER_LAST_OFFSET';

const ITEM_SIZE = 100;
const ITEM_COUNT = 10;

interface RenderedScenario {
  readonly scrollRef: AnimatedRef<Animated.ScrollView>;
  readonly firstOffset: SharedValue<number>;
  readonly secondOffset: SharedValue<number>;
}

// Written during render, read by the test.
let renderedScenario: RenderedScenario | null = null;

const registrationIds: number[] = [];

function Scenario() {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const firstOffset = useSharedValue(-1);
  const secondOffset = useSharedValue(-1);
  registerValue(FIRST_OFFSET, firstOffset);
  registerValue(SECOND_OFFSET, secondOffset);
  renderedScenario = { scrollRef, firstOffset, secondOffset };

  return (
    <View style={styles.container}>
      <Animated.ScrollView
        ref={scrollRef}
        scrollEventThrottle={16}
        horizontal
        style={styles.list}>
        {[...Array(ITEM_COUNT).keys()].map((index) => (
          <View
            key={index}
            style={[
              styles.item,
              { backgroundColor: `hsl(${index * 36}, 50%, 50%)` },
            ]}
          />
        ))}
      </Animated.ScrollView>
    </View>
  );
}

async function renderMountedScenario() {
  await render(<Scenario />);
  const scenario = renderedScenario;
  const viewTag = scenario?.scrollRef.getTag?.();
  if (!scenario || viewTag === null || viewTag === undefined) {
    throw new Error('Scroll view ref was not set');
  }
  // A scroll command sent before the native scroll view mounts is dropped.
  await expectEventually(() => isViewMountedNatively(viewTag)).toBe(true);
  return { ...scenario, viewTag };
}

function registerOffsetHandler(
  offset: SharedValue<number>,
  emitterReactTag?: number
) {
  const registrationId = registerEventHandler(
    (event: ScrollEvent) => {
      'worklet';
      offset.value = event.contentOffset.x;
    },
    'onScroll',
    emitterReactTag
  );
  registrationIds.push(registrationId);
  return registrationId;
}

function scrollToOffset(
  scrollRef: AnimatedRef<Animated.ScrollView>,
  offset: number
) {
  scheduleOnUI(() => {
    'worklet';
    scrollTo(scrollRef, offset, 0, false);
  });
}

async function expectLastOffset(name: string, offset: number) {
  await expectEventually(() => getSharedValue<number>(name)).toBe(
    offset,
    ComparisonMode.PIXEL
  );
}

describe('Event handlers waiting for the same event', () => {
  afterEach(() => {
    registrationIds
      .splice(0)
      .forEach((registrationId) => unregisterEventHandler(registrationId));
  });

  test.each([
    {
      description: 'the view',
      register: (offset: SharedValue<number>, viewTag: number) =>
        registerOffsetHandler(offset, viewTag),
    },
    {
      description: 'every view',
      register: (offset: SharedValue<number>) => registerOffsetHandler(offset),
    },
  ])(
    'of ${description}: the second keeps receiving the events after the first unregisters',
    async ({ register }) => {
      const { scrollRef, firstOffset, secondOffset, viewTag } =
        await renderMountedScenario();
      const firstRegistrationId = register(firstOffset, viewTag);
      register(secondOffset, viewTag);

      scrollToOffset(scrollRef, 100);
      await expectLastOffset(FIRST_OFFSET, 100);
      await expectLastOffset(SECOND_OFFSET, 100);

      unregisterEventHandler(firstRegistrationId);
      scrollToOffset(scrollRef, 200);
      await expectLastOffset(SECOND_OFFSET, 200);
      expect(await getSharedValue<number>(FIRST_OFFSET)).toBe(
        100,
        ComparisonMode.PIXEL
      );
    }
  );

  test('a handler of every view and one of the view each keep receiving the events after the other unregisters', async () => {
    const { scrollRef, firstOffset, secondOffset, viewTag } =
      await renderMountedScenario();
    const everyViewRegistrationId = registerOffsetHandler(firstOffset);
    const viewRegistrationId = registerOffsetHandler(secondOffset, viewTag);

    scrollToOffset(scrollRef, 100);
    await expectLastOffset(FIRST_OFFSET, 100);
    await expectLastOffset(SECOND_OFFSET, 100);

    unregisterEventHandler(viewRegistrationId);
    scrollToOffset(scrollRef, 200);
    await expectLastOffset(FIRST_OFFSET, 200);
    expect(await getSharedValue<number>(SECOND_OFFSET)).toBe(
      100,
      ComparisonMode.PIXEL
    );

    registerOffsetHandler(secondOffset, viewTag);
    unregisterEventHandler(everyViewRegistrationId);
    scrollToOffset(scrollRef, 300);
    await expectLastOffset(SECOND_OFFSET, 300);
    expect(await getSharedValue<number>(FIRST_OFFSET)).toBe(
      200,
      ComparisonMode.PIXEL
    );
  });
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  list: {
    width: ITEM_SIZE,
    height: ITEM_SIZE,
    flexGrow: 0,
  },
  item: {
    width: ITEM_SIZE,
    height: ITEM_SIZE,
  },
});
