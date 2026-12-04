#pragma once

class WorkletsAnimationFrameQueueState {
 public:
  constexpr void onRequest() {
    idleFrames_ = 0;
  }

  constexpr bool shouldPauseOnTick(bool hasCallbacks) {
    if (hasCallbacks) {
      return false;
    }
    return ++idleFrames_ >= IDLE_FRAMES_BEFORE_PAUSE;
  }

 private:
  static constexpr auto IDLE_FRAMES_BEFORE_PAUSE = 4;
  int idleFrames_ = 0;
};
