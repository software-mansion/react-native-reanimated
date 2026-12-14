#pragma once

#ifdef IS_REANIMATED_EXAMPLE_APP

#import <Foundation/Foundation.h>
#import <jsi/jsi.h>

namespace worklets {
id installDiagnostics(facebook::jsi::Runtime &mainRuntime);
void invalidateDiagnostics(id diagnostics);
void recordAnimationFrameQueueTick();
} // namespace worklets

#endif
