#import <reanimated/apple/REASurfacePresenterCompat.h>

#import <reanimated/apple/REASharedTransitionOverlays.h>

#if TARGET_OS_IOS

#import <React/RCTAssert.h>
#import <React/RCTComponentViewRegistry.h>
#import <React/RCTMountingManager.h>
#import <React/UIView+React.h>

// The frame of the view in the coordinates of its window, without the transforms of the view and its ancestors. A
// sheet scales the view that presents it, which must not move the overlay or the measured screens.
static CGRect untransformedFrameInWindow(UIView *view)
{
  CGRect frame = {CGPointZero, view.bounds.size};
  for (UIView *current = view; current.superview; current = current.superview) {
    const CGPoint anchor = current.layer.anchorPoint;
    const CGRect parentBounds = current.superview.bounds;
    frame.origin.x += current.center.x - current.bounds.size.width * anchor.x - parentBounds.origin.x;
    frame.origin.y += current.center.y - current.bounds.size.height * anchor.y - parentBounds.origin.y;
  }
  return frame;
}

static CGPoint untransformedOrigin(CALayer *layer)
{
  return {
      layer.position.x - layer.bounds.size.width * layer.anchorPoint.x,
      layer.position.y - layer.bounds.size.height * layer.anchorPoint.y};
}

// The origin of the view in the coordinates of its window, with the transforms of its ancestors but not its own. React
// applies the transforms of the view and of its React ancestors itself. The current origin follows running animations,
// such as the dismissal of a sheet released by a swipe.
static CGPoint originInWindow(UIView *view, BOOL current)
{
  CALayer *layer = view.layer;
  CALayer *superlayer = view.superview.layer;
  CALayer *windowLayer = view.window.layer;
  if (current) {
    layer = layer.presentationLayer ?: layer;
    superlayer = superlayer.presentationLayer ?: superlayer;
    windowLayer = windowLayer.presentationLayer ?: windowLayer;
  }
  return [superlayer convertPoint:untransformedOrigin(layer) toLayer:windowLayer];
}

// The rotation, scale and skew from the space of one layer to the space of another, without the translation.
static facebook::react::Transform linearTransform(CALayer *from, CALayer *to)
{
  const CGPoint origin = [from convertPoint:CGPointZero toLayer:to];
  const CGPoint x = [from convertPoint:CGPointMake(1, 0) toLayer:to];
  const CGPoint y = [from convertPoint:CGPointMake(0, 1) toLayer:to];
  facebook::react::Transform transform;
  transform.matrix[0] = x.x - origin.x;
  transform.matrix[1] = x.y - origin.y;
  transform.matrix[4] = y.x - origin.x;
  transform.matrix[5] = y.y - origin.y;
  return facebook::react::Transform::FromTransformOperation(
      facebook::react::TransformOperation(facebook::react::TransformOperationType::Arbitrary), {}, transform);
}

static facebook::react::Transform ancestorTransformInWindow(UIView *view, BOOL current)
{
  CALayer *superlayer = view.superview.layer;
  CALayer *windowLayer = view.window.layer;
  if (current) {
    superlayer = superlayer.presentationLayer ?: superlayer;
    windowLayer = windowLayer.presentationLayer ?: windowLayer;
  }
  return linearTransform(superlayer, windowLayer);
}

static UIViewController *outermostViewController(UIView *view)
{
  UIViewController *viewController = view.reactViewController;
  while (viewController.parentViewController) {
    viewController = viewController.parentViewController;
  }
  return viewController;
}

// The controller of a running presentation or dismissal whose presented view contains the view. When none runs, the
// model layers already have the settled values.
static UIPresentationController *runningPresentationControllerShowing(UIView *view)
{
  UIViewController *presented = outermostViewController(view);
  if (!presented.presentingViewController || !(presented.isBeingPresented || presented.isBeingDismissed)) {
    return nil;
  }
  UIPresentationController *presentationController = presented.presentationController;
  if (!presentationController.containerView || ![view isDescendantOfView:presentationController.presentedView]) {
    return nil;
  }
  return presentationController;
}

// The origin of the view in the space of the presented view, with the transforms between them but not its own.
static CGPoint originInPresentedView(UIView *view, UIView *presentedView)
{
  if (view == presentedView) {
    return presentedView.bounds.origin;
  }
  return [view.superview.layer convertPoint:untransformedOrigin(view.layer) toLayer:presentedView.layer];
}

static facebook::react::Transform ancestorTransformInPresentedView(UIView *view, UIView *presentedView)
{
  if (view == presentedView) {
    return {};
  }
  return linearTransform(view.superview.layer, presentedView.layer);
}

// A presentation animates the presented view and its ancestors, e.g. with the half turns of a flip, so the origin
// uses the settled frame of the presented view and none of their transforms.
static CGPoint settledOriginInWindow(UIView *view, UIPresentationController *presentationController)
{
  UIView *presentedView = presentationController.presentedView;
  UIView *containerView = presentationController.containerView;
  const CGPoint origin = originInPresentedView(view, presentedView);
  const CGPoint containerOrigin = untransformedFrameInWindow(containerView).origin;
  const CGPoint settledOrigin = presentationController.frameOfPresentedViewInContainerView.origin;
  return {
      containerOrigin.x - containerView.bounds.origin.x + settledOrigin.x + origin.x - presentedView.bounds.origin.x,
      containerOrigin.y - containerView.bounds.origin.y + settledOrigin.y + origin.y - presentedView.bounds.origin.y};
}

// A full screen presentation removes the presenting views from the window, so the window that shows a surface is
// then the one of the view controller presented over it.
static UIWindow *surfaceWindow(UIView *rootView)
{
  if (rootView.window) {
    return rootView.window;
  }
  for (UIViewController *presented = rootView.reactViewController.presentedViewController; presented;
       presented = presented.presentedViewController) {
    if (presented.viewIfLoaded.window) {
      return presented.viewIfLoaded.window;
    }
  }
  return nil;
}

// A container view controller, such as a navigation controller, moves the views of its children in its own
// transitions. A shared transition does not follow these transitions.
static BOOL isViewControllerView(UIView *view)
{
  return [view.nextResponder isKindOfClass:[UIViewController class]];
}

// The model layers have the settled values while UIKit animates the view or its ancestors.
static BOOL isShownAtSettledFrame(UIView *view)
{
  CALayer *layer = view.layer.presentationLayer ?: view.layer;
  CALayer *windowLayer = view.window.layer.presentationLayer ?: view.window.layer;
  const CGRect shown = [layer convertRect:layer.bounds toLayer:windowLayer];
  const CGRect settled = [view.layer convertRect:view.layer.bounds toLayer:view.window.layer];
  const CGFloat halfPixel = 0.5 / view.window.screen.scale;
  return fabs(CGRectGetMinX(shown) - CGRectGetMinX(settled)) <= halfPixel &&
      fabs(CGRectGetMinY(shown) - CGRectGetMinY(settled)) <= halfPixel &&
      fabs(CGRectGetMaxX(shown) - CGRectGetMaxX(settled)) <= halfPixel &&
      fabs(CGRectGetMaxY(shown) - CGRectGetMaxY(settled)) <= halfPixel;
}

// UIKit also gives the transition coordinator to view controllers that it does not move. The presenter of a page sheet
// moves on iOS 18, but not on iOS 27.2.
static BOOL isMovedByCoordinator(UIView *view, id<UIViewControllerTransitionCoordinator> coordinator)
{
  if (coordinator.presentationStyle != UIModalPresentationNone) {
    return runningPresentationControllerShowing(view) || !isShownAtSettledFrame(outermostViewController(view).view);
  }
  UIView *fromView = [coordinator viewForKey:UITransitionContextFromViewKey];
  UIView *toView = [coordinator viewForKey:UITransitionContextToViewKey];
  return (fromView && [view isDescendantOfView:fromView]) || (toView && [view isDescendantOfView:toView]);
}

static BOOL isMovedByContainerTransition(UIView *view)
{
  for (UIView *current = view; current; current = current.superview) {
    if (!isViewControllerView(current)) {
      continue;
    }
    id<UIViewControllerTransitionCoordinator> coordinator =
        ((UIViewController *)current.nextResponder).transitionCoordinator;
    // A transition that the user drives can stop anywhere, so the run lands in the moving view.
    if (coordinator && !coordinator.isInteractive && isMovedByCoordinator(view, coordinator)) {
      return YES;
    }
  }
  return NO;
}

static BOOL movesSublayers(CALayer *layer)
{
  return !CGPointEqualToPoint(untransformedOrigin(layer), CGPointZero) || !CATransform3DIsIdentity(layer.transform);
}

// React knows the scroll offset of a scroll view, but not the frames and the transforms of native views between a view
// and its React parent, e.g. the sheet of a bottom sheet.
static BOOL isMovedByNativeViews(UIView *view, UIView *reactParent)
{
  for (UIView *current = view.superview; current != reactParent; current = current.superview) {
    CALayer *presentationLayer = current.layer.presentationLayer;
    if (movesSublayers(current.layer) || (presentationLayer && movesSublayers(presentationLayer))) {
      return YES;
    }
  }
  return NO;
}

// The native views between a view and its React parent can move with a Core Animation animation, so the placement uses
// their current values.
static reanimated::NativeViewPlacement placementInReactParent(UIView *view, UIView *reactParent)
{
  CALayer *superlayer = view.superview.layer.presentationLayer ?: view.superview.layer;
  CALayer *parentLayer = reactParent.layer.presentationLayer ?: reactParent.layer;
  const CGPoint origin = [superlayer convertPoint:untransformedOrigin(view.layer) toLayer:parentLayer];
  return {
      .kind = reanimated::NativeViewPlacement::Kind::MovedInsideReactParent,
      .origin = {origin.x, origin.y},
      .transform = linearTransform(superlayer, parentLayer)};
}

@implementation REASharedTransitionOverlays {
  __weak RCTSurfacePresenter *_surfacePresenter;
  NSMutableDictionary<NSNumber *, NSNumber *> *_overlayTags;
  // React lays out the overlay at the origin of its parent, so the container carries the frame of the root view.
  NSMutableDictionary<NSNumber *, UIView *> *_containers;
}

- (instancetype)initWithSurfacePresenter:(RCTSurfacePresenter *)surfacePresenter
{
  if (self = [super init]) {
    _surfacePresenter = surfacePresenter;
    _overlayTags = [NSMutableDictionary new];
    _containers = [NSMutableDictionary new];
    REAAddSurfacePresenterObserver(surfacePresenter, self);
  }
  return self;
}

- (void)dealloc
{
  [_surfacePresenter removeObserver:self];
}

- (UIView *)viewWithTag:(NSInteger)tag
{
  RCTComponentViewRegistry *registry = _surfacePresenter.mountingManager.componentViewRegistry;
  return [registry findComponentViewWithTag:static_cast<facebook::react::Tag>(tag)];
}

- (void)showOverlayWithTag:(NSInteger)tag surfaceId:(NSInteger)surfaceId
{
  RCTAssertMainQueue();
  _overlayTags[@(surfaceId)] = @(tag);
}

- (void)hideOverlayForSurfaceId:(NSInteger)surfaceId
{
  RCTAssertMainQueue();
  NSNumber *tag = _overlayTags[@(surfaceId)];
  if (!tag) {
    return;
  }
  [_overlayTags removeObjectForKey:@(surfaceId)];
  [[self viewWithTag:tag.integerValue] removeFromSuperview];
  [_containers[@(surfaceId)] removeFromSuperview];
  [_containers removeObjectForKey:@(surfaceId)];
}

- (void)willMountComponentsWithRootTag:(NSInteger)rootTag
{
  [self attachOverlayForSurfaceId:rootTag];
}

- (void)didMountComponentsWithRootTag:(NSInteger)rootTag
{
  [self attachOverlayForSurfaceId:rootTag];
}

- (void)attachOverlayForSurfaceId:(NSInteger)surfaceId
{
  RCTAssertMainQueue();
  NSNumber *tag = _overlayTags[@(surfaceId)];
  UIView *overlay = tag ? [self viewWithTag:tag.integerValue] : nil;
  if (!overlay) {
    return;
  }
  UIView *rootView = [self viewWithTag:surfaceId];
  UIWindow *window = surfaceWindow(rootView);
  if (!window) {
    return;
  }
  UIView *container = [self containerForSurfaceId:surfaceId];
  if (overlay.superview != container) {
    [container addSubview:overlay];
  }
  if (container.superview != window) {
    [window addSubview:container];
  }
  container.frame = untransformedFrameInWindow(rootView);
}

- (UIView *)containerForSurfaceId:(NSInteger)surfaceId
{
  UIView *container = _containers[@(surfaceId)];
  if (!container) {
    container = [UIView new];
    container.userInteractionEnabled = NO;
    container.accessibilityElementsHidden = YES;
    // UIKit can insert a modal's presentation container after the overlay.
    container.layer.zPosition = 1;
    _containers[@(surfaceId)] = container;
  }
  return container;
}

- (reanimated::NativeViewPlacement)placementOfViewWithTag:(NSInteger)tag
                                                parentTag:(NSInteger)parentTag
                                                surfaceId:(NSInteger)surfaceId
                                                  settled:(BOOL)settled
{
  RCTAssertMainQueue();
  UIView *view = [self viewWithTag:tag];
  UIView *parent = [self viewWithTag:parentTag];
  if (!view.window || !parent) {
    const bool outsideParent = view && parent && ![view isDescendantOfView:parent];
    return {
        .kind = outsideParent ? reanimated::NativeViewPlacement::Kind::OffWindowOutsideReactParent
                              : reanimated::NativeViewPlacement::Kind::OffWindow};
  }
  UIView *rootView = [self viewWithTag:surfaceId];
  if (view.window != surfaceWindow(rootView)) {
    return {.kind = reanimated::NativeViewPlacement::Kind::DifferentWindow};
  }
  if (view.superview == parent) {
    return {.kind = reanimated::NativeViewPlacement::Kind::InsideReactParent};
  }
  if ([view isDescendantOfView:parent]) {
    if (isViewControllerView(view) || !isMovedByNativeViews(view, parent)) {
      return {.kind = reanimated::NativeViewPlacement::Kind::InsideReactParent};
    }
    return placementInReactParent(view, parent);
  }
  UIPresentationController *presentationController = settled ? runningPresentationControllerShowing(view) : nil;
  const CGPoint viewOrigin =
      presentationController ? settledOriginInWindow(view, presentationController) : originInWindow(view, !settled);
  const CGPoint rootOrigin = untransformedFrameInWindow(rootView).origin;
  return {
      .kind = reanimated::NativeViewPlacement::Kind::OutsideReactParent,
      .origin = {viewOrigin.x - rootOrigin.x, viewOrigin.y - rootOrigin.y},
      .transform = presentationController ? ancestorTransformInPresentedView(view, presentationController.presentedView)
                                          : ancestorTransformInWindow(view, !settled)};
}

- (BOOL)isViewWithTagMovedByContainerTransition:(NSInteger)tag
{
  RCTAssertMainQueue();
  return isMovedByContainerTransition([self viewWithTag:tag]);
}

@end

#endif // TARGET_OS_IOS
