#pragma once

#ifdef IS_REANIMATED_EXAMPLE_APP

#import <jsi/jsi.h>

@class AnimationFrameQueue;

namespace worklets {
void installDiagnostics(facebook::jsi::Runtime &rnRuntime, AnimationFrameQueue *animationFrameQueue);
}

#endif
