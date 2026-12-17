#include <worklets/RunLoop/EventLoop.h>
#include <worklets/WorkletRuntime/WorkletRuntime.h>

#include <memory>
#include <string>
#include <thread>
#include <utility>
#include <vector>

namespace worklets {

EventLoop::EventLoop(const std::string &name, const std::weak_ptr<const WorkletRuntime> &workletRuntime)
    : workletRuntime_(workletRuntime), timeoutsQueueState_(std::make_shared<TimeoutsQueueState>()), name_(name) {}

EventLoop::~EventLoop() {
  {
    std::unique_lock<std::mutex> lock(timeoutsQueueState_->mutex);
    timeoutsQueueState_->running = false;
    timeoutsQueueState_->queue = {};
  }
  timeoutsQueueState_->cv.notify_all();
}

void EventLoop::run() {
  const auto threadName = name_ + "(timeout)";
  auto thread = std::thread([threadName, state = timeoutsQueueState_, weakThis = weak_from_this()] {
#if __APPLE__
    pthread_setname_np(threadName.c_str());
#endif
    while (true) {
      std::unique_lock<std::mutex> lock(state->mutex);

      state->cv.wait(lock, [&] { return !state->running || !state->queue.empty(); });

      // Early return if the Event Loop got aborted or destroyed already.
      if (!state->running) {
        return;
      }

      const auto nextTargetTime = state->queue[0].targetTime;
      const auto deadline = std::chrono::system_clock::time_point(std::chrono::milliseconds(nextTargetTime));
      if (deadline > std::chrono::system_clock::now()) {
        state->cv.wait_until(lock, deadline, [&] {
          return !state->running || state->queue.empty() || state->queue[0].targetTime < nextTargetTime;
        });
      }

      // Early return if the Event Loop got aborted or destroyed while waiting.
      if (!state->running) {
        return;
      }

      const auto currentTime = getCurrentTimeInMs();
      std::vector<std::function<void(jsi::Runtime & rt)>> jobs;
      auto &timeouts = state->queue;
      timeouts.erase(
          std::remove_if(
              timeouts.begin(),
              timeouts.end(),
              [currentTime, &jobs](const Timeout &timeout) {
                if (currentTime >= timeout.targetTime) {
                  jobs.emplace_back(timeout.callback);
                  return true;
                }
                return false;
              }),
          timeouts.end());
      lock.unlock();

      if (auto strongThis = weakThis.lock()) {
        for (auto &job : jobs) {
          strongThis->pushTask(std::move(job));
        }
      }
    }
  });
#ifdef ANDROID
  pthread_setname_np(thread.native_handle(), threadName.c_str());
#endif
  thread.detach();
}

void EventLoop::pushTask(std::function<void(jsi::Runtime &rt)> &&job) {
  if (const auto workletRuntime = workletRuntime_.lock()) {
    workletRuntime->schedule(std::move(job));
  }
}

void EventLoop::abortPending() {
  std::vector<Timeout> pendingTimeouts;
  {
    std::unique_lock<std::mutex> lock(timeoutsQueueState_->mutex);
    timeoutsQueueState_->running = false;
    std::swap(pendingTimeouts, timeoutsQueueState_->queue);
  }
  timeoutsQueueState_->cv.notify_all();
}

void EventLoop::pushTimeout(std::function<void(jsi::Runtime &rt)> &&job, int64_t delay) {
  {
    std::unique_lock<std::mutex> lock(timeoutsQueueState_->mutex);
    if (!timeoutsQueueState_->running) {
      return;
    }
    const auto targetTime = getCurrentTimeInMs() + delay;
    const auto timeout = Timeout{std::move(job), targetTime};
    auto &queue = timeoutsQueueState_->queue;
    auto it = std::upper_bound(queue.begin(), queue.end(), timeout);
    queue.insert(it, timeout);
  }
  timeoutsQueueState_->cv.notify_one();
}

int64_t EventLoop::getCurrentTimeInMs() {
  const auto currentTime = std::chrono::system_clock::now().time_since_epoch();
  return std::chrono::duration_cast<std::chrono::milliseconds>(currentTime).count();
}

} // namespace worklets
