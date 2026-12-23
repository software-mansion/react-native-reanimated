#include <jsi/jsi.h>
#include <worklets/AnimationFrameQueue/AnimationFrameBatchinator.h>
#include <worklets/WorkletRuntime/RuntimeBindings.h>

#include <functional>
#include <memory>
#include <mutex>
#include <utility>
#include <vector>

namespace worklets {

void AnimationFrameBatchinator::addToBatch(jsi::Function &&callback) {
  bool shouldFlush = false;
  {
    std::lock_guard<std::mutex> lock(callbacksMutex_);
    callbacks_.push_back(std::make_shared<const jsi::Function>(std::move(callback)));
    if (!flushRequested_) {
      flushRequested_ = true;
      shouldFlush = true;
    }
  }
  if (shouldFlush) {
    flush();
  }
}

AnimationFrameBatchinator::JsiRequestAnimationFrame AnimationFrameBatchinator::getJsiRequestAnimationFrame() {
  return [weakThis = weak_from_this()](facebook::jsi::Runtime &rt, const facebook::jsi::Value &callback) {
    const auto strongThis = weakThis.lock();
    if (!strongThis) {
      return;
    }

    strongThis->addToBatch(callback.asObject(rt).asFunction(rt));
  };
}

void AnimationFrameBatchinator::flush() {
  requestAnimationFrame_([weakThis = weak_from_this()](double timestampMs) {
    const auto strongThis = weakThis.lock();
    if (!strongThis) {
      return;
    }

    auto callbacks = strongThis->pullCallbacks();

    auto &uiWorkletRuntime = strongThis->uiWorkletRuntime_;
    uiWorkletRuntime->runSync([&](jsi::Runtime &rt) {
      for (const auto &callback : callbacks) {
        uiWorkletRuntime->runSyncAndDiscard(*callback, timestampMs);
      }
    });
  });
}

std::vector<std::shared_ptr<const jsi::Function>> AnimationFrameBatchinator::pullCallbacks() {
  std::vector<std::shared_ptr<const jsi::Function>> callbacks;
  {
    std::lock_guard<std::mutex> lock(callbacksMutex_);
    callbacks.swap(callbacks_);
    flushRequested_ = false;
  }
  return callbacks;
}

AnimationFrameBatchinator::AnimationFrameBatchinator(
    const std::shared_ptr<WorkletRuntime> &uiWorkletRuntime,
    RuntimeBindings::RequestAnimationFrame requestAnimationFrame)
    : uiWorkletRuntime_(uiWorkletRuntime), requestAnimationFrame_(std::move(requestAnimationFrame)) {}

} // namespace worklets
