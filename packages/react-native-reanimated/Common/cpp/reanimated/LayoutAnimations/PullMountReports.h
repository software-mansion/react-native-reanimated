#pragma once

#include <reanimated/NativeAnimations/NativeAnimationHost.h>

#include <react/renderer/mounting/MountingTransaction.h>

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <vector>

namespace reanimated {

/// The native operations that one pull decided, in its order.
struct PullRecord {
  facebook::react::MountingTransaction::Number transactionNumber{0};
  /// None when the pull is not on the UI thread, or when the platform reports no mount for it.
  std::optional<native_animation::PullMount> mount;
  /// The time of the start of the pull on a monotonic clock. Each layout request of the pull has this time.
  double startTimeMs{0};
  std::vector<native_animation::MountedOperation> operations;
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  /// The native tracks whose target a frame-driven update of the pull changes first.
  std::vector<native_animation::TrackKey> firstFrameUpdates;
#endif

  bool isEmpty() const;
};

/// Holds the records of the pulls of one surface in pull order until their mounts are on the platform. A report of one
/// pull delivers the earlier records too.
class PullMountReports final : public std::enable_shared_from_this<PullMountReports> {
 public:
  using PullNumber = facebook::react::MountingTransaction::Number;
  using Operation = std::function<void()>;
  using Schedule = std::function<void(Operation)>;
  /// UI thread only.
  using MountListener = std::function<void(std::vector<PullRecord>)>;

  /// `scheduleAfterCommit` runs an operation after the commit of the current pull put its batch in the mount queue.
  /// `scheduleOnNextUIFrame` runs an operation on the UI thread after the next frame dispatched the mount queue.
  PullMountReports(
      std::shared_ptr<native_animation::NativeAnimationHost> host,
      Schedule scheduleAfterCommit,
      Schedule scheduleOnNextUIFrame,
      MountListener onMounted);

  void file(PullRecord pull);
  /// Removes pending model updates for the target of a synchronous write.
  void dropModels(facebook::react::Tag tag, native_animation::AnimationTarget target);
  /// The platform reported `mount`, or all mounts when it has no value. UI thread only.
  void platformDidMount(std::optional<std::uint64_t> mount);
  void clear();
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  std::size_t size() const;
#endif

 private:
  void deliverWithoutPlatform(PullNumber lastPull, native_animation::MountArrival arrival);
  void deliverAfterNextFrame(PullNumber lastPull);
  bool areFinalStatesMounted(PullNumber lastPull) const;
  void deliver(PullNumber lastPull);

  const std::shared_ptr<native_animation::NativeAnimationHost> host_;
  const Schedule scheduleAfterCommit_;
  const Schedule scheduleOnNextUIFrame_;
  const MountListener onMounted_;
  mutable std::mutex mutex_;
  std::vector<PullRecord> records_;
};

} // namespace reanimated
