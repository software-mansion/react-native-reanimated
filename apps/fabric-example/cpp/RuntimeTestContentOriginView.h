#pragma once

#include <react/renderer/components/view/ConcreteViewShadowNode.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>

#ifdef RN_SERIALIZABLE_STATE
#include <folly/dynamic.h>
#endif

#include <string>

namespace facebook::react {

inline constexpr char RuntimeTestContentOriginViewComponentName[] = "RuntimeTestContentOriginView";

// A subclass of RCTViewComponentView must have its own props type.
class RuntimeTestContentOriginViewProps final : public ViewProps {
 public:
  using ViewProps::ViewProps;
};

struct RuntimeTestContentOriginViewState {
  Float contentOriginOffsetY = 100;

#ifdef RN_SERIALIZABLE_STATE
  RuntimeTestContentOriginViewState() = default;
  RuntimeTestContentOriginViewState(const RuntimeTestContentOriginViewState &previous, const folly::dynamic & /*data*/)
      : contentOriginOffsetY(previous.contentOriginOffsetY) {}

  folly::dynamic getDynamic() const {
    return folly::dynamic::object("contentOriginOffsetY", contentOriginOffsetY);
  }
#endif
};

class RuntimeTestContentOriginViewShadowNode final : public ConcreteViewShadowNode<
                                                         RuntimeTestContentOriginViewComponentName,
                                                         RuntimeTestContentOriginViewProps,
                                                         ViewEventEmitter,
                                                         RuntimeTestContentOriginViewState> {
 public:
  using ConcreteViewShadowNode::ConcreteViewShadowNode;

  Point getContentOriginOffset(bool /*includeTransform*/) const override {
    return {.x = 0, .y = getStateData().contentOriginOffsetY};
  }
};

class RuntimeTestContentOriginViewComponentDescriptor final
    : public ConcreteComponentDescriptor<RuntimeTestContentOriginViewShadowNode> {
 public:
  using ContentOriginOffsetReader = Point (*)(const State &state);

  explicit RuntimeTestContentOriginViewComponentDescriptor(const ComponentDescriptorParameters &parameters)
      : ConcreteComponentDescriptor(parameters) {
    parameters.contextContainer->insert(
        std::string("ContentOriginOffsetReader/") + RuntimeTestContentOriginViewComponentName,
        ContentOriginOffsetReader{[](const State &state) {
          const auto &data =
              static_cast<const RuntimeTestContentOriginViewShadowNode::ConcreteState &>(state).getData();
          return Point{.x = 0, .y = data.contentOriginOffsetY};
        }});
  }
};

} // namespace facebook::react
