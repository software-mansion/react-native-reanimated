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
  auto &writes = writes_[family];
  for (const auto &[key, value] : props.items()) {
    writes.insert_or_assign(key.getString(), Write{value, frame, revision});
  }
}

void UncommittedWritesTracker::collectSettledWrites(
    const SurfaceId surfaceId,
    const uint64_t frame,
    std::unordered_map<SurfaceId, PropsMap> &updates) const {
  for (const auto &[family, props] : writes_) {
    folly::dynamic settled = nullptr;
    for (const auto &[key, write] : props) {
      if (frame - write.frame >= FRAMES_WITHOUT_WRITES_TO_SETTLE) {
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

void UncommittedWritesTracker::onReactCommit(const uint64_t revision) {
  for (auto &[_, props] : writes_) {
    std::erase_if(props, [revision](const auto &item) { return item.second.revision <= revision; });
  }
  std::erase_if(writes_, [](const auto &item) { return item.second.empty(); });
}

void UncommittedWritesTracker::onReanimatedCommit(const PropsMap &committed, const uint64_t revision) {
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
