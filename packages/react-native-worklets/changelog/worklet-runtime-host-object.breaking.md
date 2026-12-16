The C++ class `WorkletRuntime` is no longer a `jsi::HostObject`, so get it from a JavaScript value with `extractWorkletRuntime`, which throws if the runtime was aborted and destroyed.
