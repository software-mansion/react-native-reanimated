Protect `flushRequested_` under `callbacksMutex_` in `AnimationFrameBatchinator` so concurrent `addToBatch()` calls cannot be stranded.
