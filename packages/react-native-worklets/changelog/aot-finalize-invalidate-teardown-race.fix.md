Ensure `WorkletsModuleProxyInitializer::invalidate()` always waits for in-flight AOT preparation even after `finalize()` starts, and synchronize Android `WorkletsModule` teardown.
