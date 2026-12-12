#pragma once

#include <reanimated/Fabric/ShadowTreeCloner.h>

#include <cstdint>
#include <string>
#include <unordered_map>

namespace reanimated {

class UncommittedWritesTracker {
 public:
  void record(const ShadowNodeFamily::Shared &family, const folly::dynamic &props, uint64_t frame, uint64_t revision);
  void collectSettledWrites(SurfaceId surfaceId, uint64_t frame, std::unordered_map<SurfaceId, PropsMap> &updates)
      const;
  void onReactCommit(uint64_t revision);
  void onReanimatedCommit(const PropsMap &committed, uint64_t revision);
  bool empty() const;

 private:
  struct Write {
    folly::dynamic value;
    uint64_t frame;
    uint64_t revision;
  };

  std::unordered_map<ShadowNodeFamily::Shared, std::unordered_map<std::string, Write>> writes_;
};

} // namespace reanimated
