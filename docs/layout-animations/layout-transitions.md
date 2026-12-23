# Layout transitions

Layout transitions allows you to replace layout changes with smooth transitions. Each layout change may include changes of size and position and both of them can be animated.

## Text size

From React Native 0.89, a layout transition of a `Text` whose `fontSize` changes also animates the size of the text. The size follows how far the frame has moved from the old size to the new one. When the outer `Text` and its nested `Text`s keep the same strings in the same order, a nested `Text` moves between its own old and new size, so a nested `Text` with its own `fontSize` keeps it. When the strings change, every nested `Text` scales with the outer one. Other text attributes, such as the font weight, change at once.

## Predefined Transitions

Below we listed all of the currently available predefined layout transitions with their [layout animation modifiers](https://docs.swmansion.com/react-native-reanimated/docs/fundamentals/glossary#layout-animation-modifier).

## Linear transition

Linear transition animates both position and dimension in the same way.

### Reference

```js
import { LinearTransition } from 'react-native-reanimated';

function App() {
  return <Animated.View layout={LinearTransition} />;
}
```

### Modifiers

#### Easing&#x20;

Easing modifiers are time-based modifiers that rely on [`withTiming`](https://docs.swmansion.com/react-native-reanimated/docs/animations/withTiming) function.

```javascript
LinearTransition.easing(Easing.ease);
```

* `.easing(easingFunction: EasingFunction)` is an easing function which defines the animation curve. Defaults to `Easing.inOut(Easing.quad)`

> **Note**
>
> The `.easing(...)` modifiers have no effect when `.springify()` is used.

#### Spring-based&#x20;

Spring-based modifiers rely on [`withSpring`](https://docs.swmansion.com/react-native-reanimated/docs/animations/withSpring) function.
Just as in `withSpring` config, spring-based modifiers can be physics-based (have `mass` and `damping` modifiers) or duration-based (have `duration` and `dampingRatio` modifiers).

> **Info**
>
> The `mass` and `damping` (physics-based) properties can't be used at the same time as `duration` and `dampingRatio` (duration-based).
>
> When used together `duration` and `dampingRatio` overrides `mass` and `damping` props.

```javascript
LinearTransition.springify()
  .damping(30)
  .mass(5)
  .rotate(20)
  .stiffness(10)
  .overshootClamping(false)
  .energyThreshold(6e-8);
```

* `.springify()` enables the spring-based animation configuration.
* `.damping(value: number)` decides how quickly a spring stops moving. Higher damping means the spring will come to rest faster. Defaults to `120`.
* `.dampingRatio(value: number)` decides how damped the spring is. Value `1` means the spring is critically damped, and value `>1` means the spring is overdamped. Defaults to `1`.
* `.mass(value: number)` is the weight of the spring. Reducing this value makes the animation faster. Defaults to `4`.
* `.rotate(degree: string)` lets you rotate the element.
* `.stiffness(value: number)` decides how bouncy the spring is - the higher the number, the less bouncy it is. Defaults to `900`.
* `.overshootClamping(value: boolean)` decides whether a spring can bounce over the designated position. Defaults to `false`.
* `.energyThreshold(value: number)` decides relative energy threshold below which the spring will snap without further oscillations. Defaults to `6e-9`.

#### Common&#x20;

```javascript
LinearTransition.delay(500)
  .reduceMotion(ReduceMotion.Never)
  .withCallback((finished) => {
    console.log(`finished without interruptions: ${finished}`);
  });
```

* `.duration(duration: number)` sets length of the animation (in milliseconds). Defaults to '300'.
* `.delay(duration: number)` is the delay before the animation starts (in milliseconds). Defaults to `0`.
* `.reduceMotion(reduceMotion: ReduceMotion)` determines how the animation responds to the device's reduced motion [accessibility](https://docs.swmansion.com/react-native-reanimated/docs/guides/accessibility) setting.
* `.withCallback(callback: (finished: boolean) => void)` is the callback that will fire after the animation ends. Sets `finished` to `true` when animation ends without interruptions, and `false` otherwise.

### Example

## Sequenced Transition

Sequenced transition animates x-position and width first, then y-position and height.

### Reference

```js
import { SequencedTransition } from 'react-native-reanimated';

function App() {
  return <Animated.View layout={SequencedTransition} />;
}
```

### Modifiers

```javascript
SequencedTransition.duration(1000)
  .delay(500)
  .reverse()
  .reduceMotion(ReduceMotion.Never)
  .withCallback((finished) => {
    console.log(`finished without interruptions: ${finished}`);
  });
```

* `.duration(duration: number)` sets length of the animation (in milliseconds). Defaults to '500'.
* `.delay(duration: number)` is the delay before the animation starts (in milliseconds). Defaults to `0`.
* `.reverse()` determines if the animation should run in reverse. Defaults to `false`.
* `.reduceMotion(reduceMotion: ReduceMotion)` determines how the animation responds to the device's reduced motion [accessibility](https://docs.swmansion.com/react-native-reanimated/docs/guides/accessibility) setting.
* `.withCallback(callback: (finished: boolean) => void)` is the callback that will fire after the animation ends. Sets `finished` to `true` when animation ends without interruptions, and `false` otherwise.

### Example

## Fading Transition

Fading transition animates the opacity of component. It will disappear while having previous position and dimensions and appear with new ones.

### Reference

```js
import { FadingTransition } from 'react-native-reanimated';

function App() {
  return <Animated.View layout={FadingTransition} />;
}
```

### Modifiers

```javascript
FadingTransition.duration(1000)
  .delay(500)
  .reduceMotion(ReduceMotion.Never)
  .withCallback((finished) => {
    console.log(`finished without interruptions: ${finished}`);
  });
```

* `.duration(duration: number)` sets length of the animation (in milliseconds). Defaults to '500'.
* `.delay(duration: number)` is the delay before the animation starts (in milliseconds). Defaults to `0`.
* `.reduceMotion(reduceMotion: ReduceMotion)` determines how the animation responds to the device's reduced motion [accessibility](https://docs.swmansion.com/react-native-reanimated/docs/guides/accessibility) setting.
* `.withCallback(callback: (finished: boolean) => void)` is the callback that will fire after the animation ends. Sets `finished` to `true` when animation ends without interruptions, and `false` otherwise.

### Example

## Jumping Transition

Jumping transition makes components "jump" to the new position.

### Reference

```js
import { JumpingTransition } from 'react-native-reanimated';

function App() {
  return <Animated.View layout={JumpingTransition} />;
}
```

### Modifiers

```javascript
JumpingTransition.duration(1000)
  .delay(500)
  .reduceMotion(ReduceMotion.Never)
  .withCallback((finished) => {
    console.log(`finished without interruptions: ${finished}`);
  });
```

* `.duration(duration: number)` sets length of the animation (in milliseconds). Defaults to '300'.
* `.delay(duration: number)` is the delay before the animation starts (in milliseconds). Defaults to `0`.
* `.reduceMotion(reduceMotion: ReduceMotion)` determines how the animation responds to the device's reduced motion [accessibility](https://docs.swmansion.com/react-native-reanimated/docs/guides/accessibility) setting.
* `.withCallback(callback: (finished: boolean) => void)` is the callback that will fire after the animation ends. Sets `finished` to `true` when animation ends without interruptions, and `false` otherwise.

### Example

## Curved Transition

Curved transition enables animation of all parameters (`X`, `Y`, `width`, `height`) with different easing each. It makes component movement path look curved.

### Reference

```js
import { CurvedTransition } from 'react-native-reanimated';

function App() {
  return <Animated.View layout={CurvedTransition} />;
}
```

### Modifiers

```javascript
CurvedTransition.duration(1000)
  .delay(500)
  .easingX(Easing.in(Easing.exp))
  .easingY(Easing.out(Easing.quad))
  .easingWidth(Easing.in(Easing.ease))
  .easingHeight(Easing.out(Easing.exp))
  .reduceMotion(ReduceMotion.Never)
  .withCallback((finished) => {
    console.log(`finished without interruptions: ${finished}`);
  });
```

* `.duration(duration: number)` sets length of the animation (in milliseconds). Defaults to '300'.
* `.delay(duration: number)` is the delay before the animation starts (in milliseconds). Defaults to `0`.
* `.easingX(easing: EasingFunction)` defines easing animation for x-position.
* `.easingY(easing: EasingFunction)` defines easing animation for y-position.
* `.easingWidth(easing: EasingFunction)` defines easing animation for width.
* `.easingHeight(easing: EasingFunction)` defines easing animation for height.
* `.reduceMotion(reduceMotion: ReduceMotion)` determines how the animation responds to the device's reduced motion [accessibility](https://docs.swmansion.com/react-native-reanimated/docs/guides/accessibility) setting.
* `.withCallback(callback: (finished: boolean) => void)` is the callback that will fire after the animation ends. Sets `finished` to `true` when animation ends without interruptions, and `false` otherwise.

### Remarks

* Length of the duration is shared for all of the easings.

### Example

## Entry/Exit Transition

Entry/Exit transition lets you choose layout animations for entering and exiting. It combines both of them into a one and applies to the layout. Moreover, instead of picking currently available animations, you are welcome to create your own one.

### Reference

```js
import { EntryExitTransition } from 'react-native-reanimated';

function App() {
  return <Animated.View layout={EntryExitTransition} />;
}
```

### Modifiers

```javascript
EntryExitTransition.duration(1000)
  .delay(500)
  .entering(FlipInEasyX)
  .exiting(FlipOutEasyY)
  .reduceMotion(ReduceMotion.Never)
  .withCallback((finished) => {
    console.log(`finished without interruptions: ${finished}`);
  });
```

* `.duration(duration: number)` sets length of the animation (in milliseconds). Default depends on entry/exit animation.
* `.delay(duration: number)` is the delay before the animation starts (in milliseconds). Defaults to `0`.
* `.exiting(animation)` determines animation shown when element is removed from position. Defaults to `FadeOut`.
* `.entering(animation)` determines animation shown when element is added to new position. Defaults to `FadeIn`.
* `.reduceMotion(reduceMotion: ReduceMotion)` determines how the animation responds to the device's reduced motion [accessibility](https://docs.swmansion.com/react-native-reanimated/docs/guides/accessibility) setting.
* `.withCallback(callback: (finished: boolean) => void)` is the callback that will fire after the animation ends. Sets `finished` to `true` when animation ends without interruptions, and `false` otherwise.

### Remarks

* Duration equals sum of entering and exiting durations.

### Example

## Platform compatibility
