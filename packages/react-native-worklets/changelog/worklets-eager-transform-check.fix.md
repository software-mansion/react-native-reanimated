Check in development builds that worklet unpackers were transformed before reading `__initData` in `NativeWorklets`, so a missing Worklets plugin reports itself even when modules load eagerly.
