#pragma once

#include <reanimated/Fabric/ShadowTreeCloner.h>

#include <cstdint>
#include <string>
#include <unordered_map>
#include <unordered_set>

namespace reanimated {

class UncommittedWritesTracker {
 public:
  struct RegistrySnapshot {
    uint64_t revision;
    std::unordered_map<ShadowNodeFamily::Shared, std::unordered_set<std::string>> missing;
  };

  void record(const ShadowNodeFamily::Shared &family, const folly::dynamic &props, uint64_t frame, uint64_t revision);
  void requestTouchCommit();
  void collectWrites(SurfaceId surfaceId, uint64_t frame, std::unordered_map<SurfaceId, PropsMap> &updates) const;
  RegistrySnapshot captureSnapshot(const PropsMap &registryProps, uint64_t revision) const;
  void onReactCommit(const RegistrySnapshot &snapshot);
  void onReanimatedCommit(const PropsMap &committed, uint64_t revision);
  bool empty() const;

 private:
  struct Write {
    folly::dynamic value;
    uint64_t frame;
    uint64_t revision;
  };

  std::unordered_map<ShadowNodeFamily::Shared, std::unordered_map<std::string, Write>> writes_;
  bool touchPending_{false};
};

} // namespace reanimated
