#include <reanimated/LayoutAnimations/PullMountReports.h>

#include <algorithm>
#include <iterator>
#include <ranges>
#include <utility>

namespace reanimated {

using namespace native_animation;

PullMountReports::PullMountReports(
    std::shared_ptr<NativeAnimationHost> host,
    Schedule scheduleAfterCommit,
    Schedule scheduleOnNextUIFrame,
    MountListener onMounted)
    : host_(std::move(host)),
      scheduleAfterCommit_(std::move(scheduleAfterCommit)),
      scheduleOnNextUIFrame_(std::move(scheduleOnNextUIFrame)),
      onMounted_(std::move(onMounted)) {}

void PullMountReports::file(PullRecord pull) {
  if (pull.isEmpty()) {
    return;
  }
  const auto number = pull.transactionNumber;
  const auto mount = pull.mount;
  {
    const std::lock_guard lock(mutex_);
    records_.push_back(std::move(pull));
  }
  if (!mount) {
    scheduleAfterCommit_([weakThis = weak_from_this(), number] {
      if (const auto strongThis = weakThis.lock()) {
        strongThis->deliverAfterNextFrame(number);
      }
    });
  } else if (mount->arrival != MountArrival::PlatformReports) {
    deliverWithoutPlatform(number, mount->arrival);
  }
}

void PullMountReports::dropModels(const facebook::react::Tag tag, const AnimationTarget target) {
  const auto isReplaced = [tag, target](const MountedOperation &operation) {
    const auto *model = std::get_if<MountedModel>(&operation);
    return model && model->tag == tag && model->target == target;
  };
  const std::lock_guard lock(mutex_);
  for (auto &record : records_) {
    std::erase_if(record.operations, isReplaced);
  }
}

void PullMountReports::platformDidMount(const std::optional<std::uint64_t> mount) {
  std::optional<PullNumber> lastPull;
  {
    const std::lock_guard lock(mutex_);
    const auto isMounted = [mount](const PullRecord &record) {
      return !mount || (record.mount && record.mount->number <= *mount);
    };
    const auto last = std::ranges::find_if(records_ | std::views::reverse, isMounted);
    if (last != records_.rend()) {
      lastPull = last->transactionNumber;
    }
  }
  // The JS thread can take the transaction of a pull and queue its mount items for a later dispatch.
  // https://github.com/facebook/react-native/blob/v0.89.0-rc.2/packages/react-native/ReactAndroid/src/main/jni/react/fabric/FabricUIManagerBinding.cpp#L747-L764
  if (lastPull && areFinalStatesMounted(*lastPull)) {
    deliver(*lastPull);
  }
}

void PullMountReports::clear() {
  const std::lock_guard lock(mutex_);
  records_.clear();
}

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
std::size_t PullMountReports::size() const {
  const std::lock_guard lock(mutex_);
  return records_.size();
}
#endif

void PullMountReports::deliverWithoutPlatform(const PullNumber lastPull, const MountArrival arrival) {
  host_->runInNextPass([weakThis = weak_from_this(), lastPull, arrival] {
    const auto strongThis = weakThis.lock();
    if (!strongThis) {
      return;
    }
    if (arrival == MountArrival::MayDispatchImmediately && strongThis->areFinalStatesMounted(lastPull)) {
      strongThis->deliver(lastPull);
    } else {
      strongThis->deliverAfterNextFrame(lastPull);
    }
  });
}

void PullMountReports::deliverAfterNextFrame(const PullNumber lastPull) {
  scheduleOnNextUIFrame_([host = host_, weakThis = weak_from_this(), lastPull] {
    host->runInNextPass([weakThis, lastPull] {
      if (const auto strongThis = weakThis.lock()) {
        strongThis->deliver(lastPull);
      }
    });
  });
}

bool PullMountReports::areFinalStatesMounted(const PullNumber lastPull) const {
  const std::lock_guard lock(mutex_);
  const auto isMounted = [this](const MountedOperation &operation) {
    const auto *start = std::get_if<MountedStart>(&operation);
    return !start || host_->isFinalStateMounted(start->request);
  };
  return std::ranges::all_of(records_, [lastPull, &isMounted](const PullRecord &record) {
    return record.transactionNumber > lastPull || !record.mount ||
        record.mount->arrival == MountArrival::PlatformReports || std::ranges::all_of(record.operations, isMounted);
  });
}

void PullMountReports::deliver(const PullNumber lastPull) {
  std::vector<PullRecord> mounted;
  {
    const std::lock_guard lock(mutex_);
    const auto later = std::ranges::upper_bound(records_, lastPull, {}, &PullRecord::transactionNumber);
    mounted.assign(std::make_move_iterator(records_.begin()), std::make_move_iterator(later));
    records_.erase(records_.begin(), later);
  }
  if (!mounted.empty()) {
    onMounted_(std::move(mounted));
  }
}

bool PullRecord::isEmpty() const {
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  return operations.empty() && firstFrameUpdates.empty();
#else
  return operations.empty();
#endif
}

} // namespace reanimated
