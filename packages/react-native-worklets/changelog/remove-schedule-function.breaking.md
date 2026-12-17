Removed the C++ method `WorkletRuntime::schedule(jsi::Function &&)`, because it could crash when the Worklet Runtime was destroyed before the function was released.
