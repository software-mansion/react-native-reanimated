# Overview

Bundle Mode is a feature that gives worklet functions access to your whole JavaScript bundle, allowing you to use third party libraries on Worklet Runtimes.

**Bundle Mode will be the default way of using worklet functions in the future.**

## Legacy Eval Mode

The former way of using worklet functions - where each worklet function is serialized as a string and evaluated individually on Worklet Runtimes.

It's still the default mode of running worklet functions, but **we strongly recommend switching to Bundle Mode**.

## Comparison

|                                                 | Bundle Mode                                                                                                                                | Legacy Eval Mode                                                                                                                                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Third-party libraries in worklet functions      | ✅ After you [add them to the allow-list](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleModeFeatures/third-party). | ❌ Only the functions that a library ships as worklet functions.                                                                                                                                                                                        |
| Bytecode optimizations in production builds     | ✅ Worklet functions are compiled to Hermes bytecode together with the rest of the bundle.                                                  | ❌ Worklet functions are shipped as source code and compiled on the device. The experimental [`hermesBytecode`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#hermesbytecode) option is a workaround. |
| Loading a worklet function on a Worklet Runtime | Cheaply looked up in the bundle by its ID.                                                                                                 | Costly evaluated from its source code, once on each Runtime that uses it.                                                                                                                                                                              |
| Worklets APIs                                   | Almost all work on every Runtime.                                                                                                          | Many work only on the RN Runtime, for example `scheduleOnUI`. See [Call tables](https://docs.swmansion.com/react-native-worklets/docs/unreleased/guides/call-tables).                                                                                  |
| Networking on Worklet Runtimes                  | ✅ See [Networking](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleModeFeatures/networking).                        | ❌                                                                                                                                                                                                                                                      |
| Metadata added to the bundle                    | Very little, mainly the ID of each worklet function.                                                                                       | The source code of each worklet function as a string. Development builds also include its source map.                                                                                                                                                  |

Instructions on how to opt-out of Legacy Eval Mode and enable Bundle Mode can be found [here](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/setup).
