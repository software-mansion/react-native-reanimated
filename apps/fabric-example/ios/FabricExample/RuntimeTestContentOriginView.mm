#if DEBUG || RUNTIME_TESTS

#import <React/RCTComponentViewFactory.h>
#import <React/RCTViewComponentView.h>

#import "../../cpp/RuntimeTestContentOriginView.h"

using namespace facebook::react;

@interface RuntimeTestContentOriginView : RCTViewComponentView
@end

@implementation RuntimeTestContentOriginView {
  CGFloat _contentOriginOffsetY;
}

+ (void)load
{
  [[RCTComponentViewFactory currentComponentViewFactory] registerComponentViewClass:self];
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    _props = std::make_shared<const RuntimeTestContentOriginViewProps>();
  }
  return self;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<RuntimeTestContentOriginViewComponentDescriptor>();
}

- (void)updateState:(const State::Shared &)state oldState:(const State::Shared &)oldState
{
  [super updateState:state oldState:oldState];
  _contentOriginOffsetY =
      static_cast<const RuntimeTestContentOriginViewShadowNode::ConcreteState &>(*state).getData().contentOriginOffsetY;
  [self setNeedsLayout];
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  self.bounds = {{0, -_contentOriginOffsetY}, self.bounds.size};
}

@end

#endif
