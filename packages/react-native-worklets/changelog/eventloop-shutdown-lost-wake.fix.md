Fix a lost shutdown wakeup in `EventLoop::run()` that could leave its detached timeout thread blocked after `abortPending()`.
