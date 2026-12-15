#include <reanimated/Fabric/updates/UncommittedWritesTracker.h>

#include <algorithm>
#include <utility>

namespace reanimated {

namespace {
// A slow drag can skip several frames between scroll events.
constexpr uint64_t FRAMES_WITHOUT_WRITES_TO_SETTLE = 4;
} // namespace

void UncommittedWritesTracker::record(
    const ShadowNodeFamily::Shared &family,
    const folly::dynamic &props,
    const uint64_t frame,
    const uint64_t revision) {
  if (props.empty()) {
    return;
  }
  auto &writes = writes_[family];
  for (const auto &[key, value] : props.items()) {
    writes.insert_or_assign(key.getString(), Write{value, frame, revision});
  }
}

void UncommittedWritesTracker::requestTouchCommit() {
  touchPending_ = !writes_.empty();
}

void UncommittedWritesTracker::collectWrites(
    const SurfaceId surfaceId,
    const uint64_t frame,
    std::unordered_map<SurfaceId, PropsMap> &updates) const {
  for (const auto &[family, props] : writes_) {
    folly::dynamic settled = nullptr;
    for (const auto &[key, write] : props) {
      if (touchPending_ || frame - write.frame >= FRAMES_WITHOUT_WRITES_TO_SETTLE) {
        if (settled.isNull()) {
          settled = folly::dynamic::object();
        }
        settled[key] = write.value;
      }
    }
    if (!settled.isNull()) {
      // The current batch must take precedence over older writes.
      auto &values = updates[surfaceId][family];
      values.insert(values.begin(), std::move(settled));
    }
  }
}

UncommittedWritesTracker::RegistrySnapshot UncommittedWritesTracker::captureSnapshot(
    const PropsMap &registryProps,
    const uint64_t revision) const {
  RegistrySnapshot snapshot{revision, {}};
  // The CSS registry drops reset values when an animation ends without forward fill.
  for (const auto &[family, props] : writes_) {
    const auto it = registryProps.find(family);
    for (const auto &[key, _] : props) {
      const auto hasKey = [&](const auto &update) {
        return update.count(key) != 0;
      };
      const bool covered = it != registryProps.end() && std::any_of(it->second.begin(), it->second.end(), hasKey);
      if (!covered) {
        snapshot.missing[family].insert(key);
      }
    }
  }
  return snapshot;
}

void UncommittedWritesTracker::onReactCommit(const RegistrySnapshot &snapshot) {
  for (auto &[family, props] : writes_) {
    const auto missing = snapshot.missing.find(family);
    std::erase_if(props, [&](const auto &item) {
      const bool omitted = missing != snapshot.missing.end() && missing->second.contains(item.first);
      return !omitted && item.second.revision <= snapshot.revision;
    });
  }
  std::erase_if(writes_, [](const auto &item) { return item.second.empty(); });
  if (writes_.empty()) {
    touchPending_ = false;
  }
}

void UncommittedWritesTracker::onReanimatedCommit(const PropsMap &committed, const uint64_t revision) {
  touchPending_ = false;
  for (const auto &[family, updates] : committed) {
    auto it = writes_.find(family);
    if (it == writes_.end()) {
      continue;
    }
    auto &props = it->second;
    for (const auto &update : updates) {
      for (const auto &key : update.keys()) {
        auto prop = props.find(key.getString());
        if (prop != props.end() && prop->second.revision <= revision) {
          props.erase(prop);
        }
      }
    }
    if (props.empty()) {
      writes_.erase(it);
    }
  }
}

bool UncommittedWritesTracker::empty() const {
  return writes_.empty();
}

} // namespace reanimated
