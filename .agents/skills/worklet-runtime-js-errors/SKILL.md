---
name: worklet-runtime-js-errors
description: Rules for errors that cross between Worklet Runtimes and the React Native Runtime in native code. Use when writing or reviewing C++ in react-native-worklets or react-native-reanimated that catches, throws or rethrows `jsi::JSError`, reports errors with `MainLogger`, or runs worklets from native code (schedule, runSync, event handlers, frame callbacks).
---

# Errors that cross Worklet Runtimes

A `jsi::JSError` belongs to the runtime that created it. Its `value()` is a `jsi::Value` of that runtime. React Native handles uncaught `jsi::JSError`s on the RN Runtime and calls `value()` on them as if they came from the RN Runtime. A `jsi::JSError` from a Worklet Runtime that reaches this code makes React Native read a value of another runtime, which ends in a crash, typically a null pointer dereference inside Hermes.

## Where React Native catches errors

- `RuntimeScheduler_Modern::executeTask` catches `jsi::JSError` and passes it to `handleTaskError` (`node_modules/react-native/ReactCommon/react/renderer/runtimescheduler/RuntimeScheduler_Modern.cpp`, the `catch (jsi::JSError& error)` blocks).

- `handleJSError` calls `ErrorUtils.reportFatalError(error.value())` on the RN Runtime (`node_modules/react-native/ReactCommon/jserrorhandler/ErrorUtils.cpp`).

- `JsErrorHandler::handleErrorWithCppPipeline` calls `wrapInErrorIfNecessary(runtime, error.value())` (`node_modules/react-native/ReactCommon/jserrorhandler/JsErrorHandler.cpp`).

- Hermes's host function trampoline (`HFContext::func` in `API/hermes/hermes.cpp` of facebook/hermes) rethrows a `jsi::JSError` that leaves a `jsi::HostFunction` into the calling runtime with `error.value()`, and turns any other `std::exception` into `Error("Exception in HostFunction: " + what())` on the calling runtime.

React Native issue with a minimal reproducer (no Worklets): [react/react-native#60439](https://github.com/react/react-native/issues/60439). Fix for the `RuntimeScheduler` part: [react/react-native#60440](https://github.com/react/react-native/pull/60440). The host function boundary stays a Hermes behavior, so the rules below still apply after that fix.

Any native code that runs inside a RuntimeScheduler task, a TurboModule call or a `jsi::HostFunction` on the RN Runtime can let an exception reach these handlers.

## Rules

1. Never let a `jsi::JSError` of a Worklet Runtime leave the code that runs on that runtime. Catch it where the worklet runs.
1. In Worklets native code, report errors that have no JS caller with `MainLogger`. Use `MainLogger::handleJSError` for a `jsi::JSError` and `MainLogger::reportFatalErrorOnJS` for any other exception (`packages/react-native-worklets/Common/cpp/worklets/Tools/MainLogger.h`). Both build a new error on the RN Runtime. `handleJSError` and `joinStacks` exist only in Debug builds; in code that also runs in Release, build a `JSErrorData` from the error's message and stack yourself and pass it to `reportFatalErrorOnJS`, which exists in both builds.
1. In Worklets native code, when a caller on another runtime waits for the result, for example `runOnUISync` or `runOnRuntimeSync`, rethrow the error as a new `jsi::JSError` of the caller's runtime. Use `invokeWithErrorRedirect`, which copies the message and the stack into an error of the caller's runtime. It is a file-local helper in `packages/react-native-worklets/Common/cpp/worklets/NativeModules/JSIWorkletsModuleProxy.cpp`; move it to a header before you use it in another file. Its callable must return a value convertible to `std::shared_ptr<Serializable>` (`std::is_invocable_r_v`). In Debug builds, `WorkletRuntime::invoke` already catches an error thrown by the worklet function, reports it with `MainLogger` and returns `undefined`, so the redirect only sees errors outside that call, for example while arguments are unpacked or the result is serialized. In Release builds, it sees every error.
1. In a synchronous host function, you may also catch the `jsi::JSError` of the Worklet Runtime and throw `std::runtime_error(error.getMessage())` instead. Hermes then builds a regular `Error` on the caller's runtime. This loses the Worklet Runtime's stack, so prefer `invokeWithErrorRedirect` where its callable fits.
1. Do not throw a `jsi::JSError` from a scheduled job, a queue task, an event handler or any other callback that has no JS caller. In Debug builds, the job boundary of `WorkletRuntime::scheduleImpl` catches it (see below), and `WorkletRuntime::invoke` catches errors thrown by the worklet function itself. A callback that does not run through `scheduleImpl` cannot rely on that job boundary, and Release builds catch nothing. Throw `std::runtime_error` from native helpers instead.
1. Reanimated native code may include only `<worklets/Compat/StableApi.h>`, which exposes neither `MainLogger` nor `invokeWithErrorRedirect`. In Reanimated, throw a `jsi::JSError` only for the runtime of the JS function that called the native code synchronously, and throw `std::runtime_error` everywhere else. When Reanimated needs to report an error that has no JS caller, add a reporting function to `StableApi.h` first, mark it with `WORKLETS_STABLE_API_SINCE("<first release that ships it>")`, and raise `WORKLETS_STABLE_API_TARGET` in Reanimated's podspec and Android CMake file (see the stable API bullet in `AGENTS.md`).

## Job boundaries on `main`

In Debug builds, `WorkletRuntime::scheduleImpl` (`packages/react-native-worklets/Common/cpp/worklets/WorkletRuntime/WorkletRuntime.cpp`) catches `jsi::JSError` and `std::exception` at the boundary of every scheduled job and reports them with `MainLogger` (#11684). A batch of UI jobs runs as one scheduled job, so one failed job still drops the rest of its batch until #11696 isolates each job. Release builds catch nothing at the job boundary. A job whose exception must not escape in Release, for example one that runs inside a platform callback, has to catch and report it itself.

## Review checklist

- Every `throw jsi::JSError(rt, ...)` uses the runtime of the caller that will catch it.
- Every `catch (jsi::JSError &)` on a Worklet Runtime either reports through `MainLogger`, rethrows as an error of the caller's runtime, or throws a `std::runtime_error` from a synchronous host function.
- No `std::function` that runs on a Worklet Runtime lets a `jsi::JSError` escape to `RuntimeScheduler`, `CallInvoker` or a platform queue.
- A runtime test covers the error path: since ReJest fails a test on an uncaught fatal error, use `allowUncaughtFatalErrors(messageSubstring)` or `expect(...).toThrow(...)` for the expected report.
