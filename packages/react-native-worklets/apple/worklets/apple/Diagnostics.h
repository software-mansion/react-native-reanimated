#pragma once

#ifdef IS_REANIMATED_EXAMPLE_APP

#import <jsi/jsi.h>

namespace worklets {
void installDiagnostics(facebook::jsi::Runtime &rnRuntime);
void invalidateDiagnostics();
void recordAnimationFrameQueueTick();
} // namespace worklets

#endif
