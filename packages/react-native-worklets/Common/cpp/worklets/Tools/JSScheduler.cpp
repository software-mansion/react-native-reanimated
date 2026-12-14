#include <worklets/Compat/ReactNativeDebug.h>
#include <worklets/Tools/JSScheduler.h>

#include <utility>

namespace worklets {

void JSScheduler::scheduleOnJS(Job job) {
  jsCallInvoker_->invokeAsync([job = std::move(job), &rt = mainRuntime_] { job(rt); });
}

bool JSScheduler::canInvokeSyncOnJS() {
  return isJavaScriptQueue_();
}

void JSScheduler::invokeSyncOnJS(const Job &job) {
  react_native_assert(canInvokeSyncOnJS() && "JSScheduler::invokeSyncOnJS should only be called from the JS thread");
  job(mainRuntime_);
}

void JSScheduler::runSyncOnJS(const Job &job) {
  if (canInvokeSyncOnJS()) {
    job(mainRuntime_);
    return;
  }
  jsCallInvoker_->invokeSync([&job](jsi::Runtime &rt) { job(rt); });
}

} // namespace worklets
