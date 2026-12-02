#if __cplusplus

#import <worklets/apple/WorkletsDisplayLink.h>
#import <functional>
#import <memory>

#ifdef IS_REANIMATED_EXAMPLE_APP
namespace worklets {
class SynchronizableFixed;
}
#endif

@interface AnimationFrameQueue : NSObject

- (void)requestAnimationFrame:(std::function<void(double)>)callback;
- (void)executeQueue:(WorkletsDisplayLink *)displayLink;

#ifdef IS_REANIMATED_EXAMPLE_APP
- (void)startTestProbe:(std::shared_ptr<worklets::SynchronizableFixed>)displayLinkCounter
      referenceCounter:(std::shared_ptr<worklets::SynchronizableFixed>)referenceCounter;
- (void)stopTestProbe;
#endif

- (void)invalidate;

@end

#endif // __cplusplus
