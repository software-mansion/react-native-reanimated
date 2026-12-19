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
  beforeEach,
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
const VIEW_OFFSETS = [
  'FIRST_VIEW_LAST_OFFSET',
  'SECOND_VIEW_LAST_OFFSET',
  'THIRD_VIEW_LAST_OFFSET',
] as const;

const ITEM_SIZE = 100;
const ITEM_COUNT = 10;

interface RenderedScenario {
  readonly scrollRef: AnimatedRef<Animated.ScrollView>;
  readonly firstOffset: SharedValue<number>;
  readonly secondOffset: SharedValue<number>;
}

interface RenderedView {
  readonly scrollRef: AnimatedRef<Animated.ScrollView>;
  readonly offset: SharedValue<number>;
}

// Written during render, read by the test.
let renderedScenario: RenderedScenario | null = null;
const renderedViews = new Map<string, RenderedView>();

const registrationIds: number[] = [];

function ItemsScrollView({
  scrollRef,
}: {
  readonly scrollRef: AnimatedRef<Animated.ScrollView>;
}) {
  return (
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
  );
}

function Scenario() {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const firstOffset = useSharedValue(-1);
  const secondOffset = useSharedValue(-1);
  registerValue(FIRST_OFFSET, firstOffset);
  registerValue(SECOND_OFFSET, secondOffset);
  renderedScenario = { scrollRef, firstOffset, secondOffset };

  return (
    <View style={styles.container}>
      <ItemsScrollView scrollRef={scrollRef} />
    </View>
  );
}

function OffsetScrollView({ offsetName }: { readonly offsetName: string }) {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const offset = useSharedValue(-1);
  registerValue(offsetName, offset);
  renderedViews.set(offsetName, { scrollRef, offset });

  return <ItemsScrollView scrollRef={scrollRef} />;
}

function ViewsScenario() {
  return (
    <View style={styles.container}>
      {VIEW_OFFSETS.map((offsetName) => (
        <OffsetScrollView key={offsetName} offsetName={offsetName} />
      ))}
    </View>
  );
}

function viewTagOf(scrollRef: AnimatedRef<Animated.ScrollView>) {
  const viewTag = scrollRef.getTag?.();
  if (viewTag === null || viewTag === undefined) {
    throw new Error('Scroll view ref was not set');
  }
  return viewTag;
}

// A scroll command sent before the native scroll view mounts is dropped.
async function waitUntilMounted(viewTag: number) {
  await expectEventually(() => isViewMountedNatively(viewTag)).toBe(true);
}

async function renderMountedScenario() {
  await render(<Scenario />);
  const scenario = renderedScenario;
  if (!scenario) {
    throw new Error('Scroll view ref was not set');
  }
  const viewTag = viewTagOf(scenario.scrollRef);
  await waitUntilMounted(viewTag);
  return { ...scenario, viewTag };
}

async function renderMountedViews() {
  await render(<ViewsScenario />);
  const views = VIEW_OFFSETS.map((offsetName) => {
    const view = renderedViews.get(offsetName);
    if (!view) {
      throw new Error('Scroll view ref was not set');
    }
    return { ...view, offsetName, viewTag: viewTagOf(view.scrollRef) };
  });
  for (const { viewTag } of views) {
    await waitUntilMounted(viewTag);
  }
  return views;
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

function forgetRenderedViews() {
  renderedScenario = null;
  renderedViews.clear();
}

function unregisterOffsetHandlers() {
  registrationIds
    .splice(0)
    .forEach((registrationId) => unregisterEventHandler(registrationId));
}

async function expectLastOffset(name: string, offset: number) {
  await expectEventually(() => getSharedValue<number>(name)).toBe(
    offset,
    ComparisonMode.PIXEL
  );
}

describe('Event handler registered without a view tag', () => {
  beforeEach(forgetRenderedViews);
  afterEach(unregisterOffsetHandlers);

  test('receives the scroll events of a view with no handler of its own', async () => {
    const { scrollRef, firstOffset } = await renderMountedScenario();
    registerOffsetHandler(firstOffset);

    scrollToOffset(scrollRef, 100);
    await expectLastOffset(FIRST_OFFSET, 100);
  });
});

describe('Event handlers waiting for the same event', () => {
  beforeEach(forgetRenderedViews);
  afterEach(unregisterOffsetHandlers);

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

  test('of several views: each receives only the events of its own view', async () => {
    const views = await renderMountedViews();
    // In descending order of view tags, so that the Android copy of the registry has to sort them.
    [...views]
      .sort((first, second) => second.viewTag - first.viewTag)
      .forEach(({ offset, viewTag }) => registerOffsetHandler(offset, viewTag));

    for (const [index, { scrollRef, offsetName }] of views.entries()) {
      scrollToOffset(scrollRef, ITEM_SIZE * (index + 1));
      await expectLastOffset(offsetName, ITEM_SIZE * (index + 1));
    }
    for (const [index, { offsetName }] of views.entries()) {
      expect(await getSharedValue<number>(offsetName)).toBe(
        ITEM_SIZE * (index + 1),
        ComparisonMode.PIXEL
      );
    }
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
