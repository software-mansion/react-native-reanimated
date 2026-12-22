# Changelog

## Unpublished

<!-- Add a concise entry under the appropriate category. Include links to the pull request and author when available. -->

### 🛠 Breaking changes

### 🎉 New features

### 🐛 Bug fixes

### 💡 Others

## 0.12.5 — 2026-12-22

### 🐛 Bug fixes

- Preserve plain objects with a `__workletHash` or a non-callable `__init` property during serialization. `createWorkletRuntime` now rejects non-worklet initializers, including `null` and `false`. Omit the initializer or pass `undefined` to skip it. ([#12018](https://github.com/software-mansion/react-native-reanimated/pull/12018) by [@tjzel](https://github.com/tjzel))

## 0.12.4 — 2026-11-30

### 🐛 Bug fixes

- Replace Bundle Mode worklet files in one step, so a Metro transform running in parallel never reads an empty or partial file ([#11612](https://github.com/software-mansion/react-native-reanimated/pull/11612) by [@tjzel](https://github.com/tjzel))

## 0.12.3 — 2026-11-20

### 🎉 New features

- Initialize the native module and start the UI runtime in Bundle Mode ahead of time ([#10489](https://github.com/software-mansion/react-native-reanimated/pull/10489), [#10490](https://github.com/software-mansion/react-native-reanimated/pull/10490) by [@tjzel](https://github.com/tjzel))

### 🐛 Bug fixes

- Stop the Android dev bundle download in Bundle Mode from blocking forever when the development server stops sending data ([#11167](https://github.com/software-mansion/react-native-reanimated/pull/11167) by [@tjzel](https://github.com/tjzel))
