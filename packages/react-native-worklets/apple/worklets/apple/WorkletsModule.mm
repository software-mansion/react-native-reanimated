#import <worklets/NativeModules/WorkletsModuleProxyInitializer.h>
#import <worklets/Tools/JSScheduler.h>
#import <worklets/Tools/RNRuntimeStatus.h>
#import <worklets/Tools/SingleInstanceChecker.h>
#import <worklets/WorkletRuntime/BundleModeConfig.h>
#import <worklets/WorkletRuntime/RuntimeBindings.h>
#import <worklets/apple/AnimationFrameQueue.h>
#import <worklets/apple/AssertJavaScriptQueue.h>
#import <worklets/apple/AssertTurboModuleManagerQueue.h>
#ifdef IS_REANIMATED_EXAMPLE_APP
#import <worklets/apple/Diagnostics.h>
#endif
#import <worklets/apple/IOSUIScheduler.h>
#import <worklets/apple/Networking/AppleNetworkingBackend.h>
#import <worklets/apple/ScriptLoader.h>
#import <worklets/apple/WorkletsModule.h>

#import <Foundation/Foundation.h>

#import <React/RCTBridge+Private.h>
#import <React/RCTCallInvoker.h>

#import <memory>
#import <string>

using namespace worklets;

@interface RCTBridge (JSIRuntime)
- (void *)runtime;
@end

namespace {

struct WorkerAnimationFrameQueueHolder {
  AnimationFrameQueue *const queue = [[AnimationFrameQueue alloc] initOnFrameThread];

  ~WorkerAnimationFrameQueueHolder()
  {
    [queue invalidate];
  }
};

BundleModeConfig makeBundleModeConfig(NSURL *bundleURL, NSURL *downloadedBundleFileURL)
{
  return BundleModeConfig{
      .enabled = true,
      .script = getScript(bundleURL, downloadedBundleFileURL),
      .sourceURL = bundleURL != nil ? std::string([[bundleURL absoluteString] UTF8String]) : std::string{}};
}

NSURL *getDownloadedBundleFileURL(RCTBundleManager *bundleManager)
{
  if (![bundleManager respondsToSelector:NSSelectorFromString(@"downloadedBundleFileURL")]) {
    return nil;
  }
  return [bundleManager valueForKey:@"downloadedBundleFileURL"];
}

} // namespace

@implementation WorkletsModule {
  AnimationFrameQueue *animationFrameQueue_;
  std::shared_ptr<IOSUIScheduler> uiScheduler_;
  std::shared_ptr<RNRuntimeStatus> rnRuntimeStatus_;
  std::shared_ptr<WorkletsModuleProxyInitializer> initializer_;
  std::shared_ptr<WorkletsModuleProxy> workletsModuleProxy_;
#ifdef IS_REANIMATED_EXAMPLE_APP
  id diagnostics_;
#endif
#ifndef NDEBUG
  SingleInstanceChecker<WorkletsModule> singleInstanceChecker_;
#endif // NDEBUG
}

- (std::shared_ptr<WorkletsModuleProxy>)getWorkletsModuleProxy
{
  AssertJavaScriptQueue();
  return workletsModuleProxy_;
}

@synthesize bridge = _bridge;
@synthesize bundleManager = bundleManager_;
@synthesize callInvoker = callInvoker_;

RCT_EXPORT_MODULE(WorkletsModule);

- (void)initialize
{
  [self createPlatformObjects];
  [self createInitializer];

  const auto initializer = initializer_;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{ initializer->prepareProxy(); });
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(prepareBundleMode)
{
  AssertJavaScriptQueue();

  initializer_->beginBundleModeAOT();

  const auto initializer = initializer_;
  const auto loadBundleModeConfig = [self makeBundleModeConfigLoader];
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    initializer->prepareBundleModeAOT(loadBundleModeConfig);
  });
  return @YES;
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(installTurboModule : (BOOL)bundleModeEnabled)
{
  react_native_assert(self.bridge != nullptr);
  react_native_assert(self.bridge.runtime != nullptr);

  AssertJavaScriptQueue();

  jsi::Runtime &rnRuntime = *reinterpret_cast<facebook::jsi::Runtime *>(self.bridge.runtime);
  workletsModuleProxy_ =
      initializer_->finalize(rnRuntime, static_cast<bool>(bundleModeEnabled), [self makeBundleModeConfigLoader]);
#ifdef IS_REANIMATED_EXAMPLE_APP
  diagnostics_ = installDiagnostics(rnRuntime);
#endif
  return @YES;
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(start)
{
  AssertJavaScriptQueue();
  workletsModuleProxy_->start();
  return @YES;
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(toggleSlowAnimationsOnUIRuntime)
{
  throw std::runtime_error("[Worklets] toggleSlowAnimationsOnUIRuntime is not supported on iOS.");
}

- (void)invalidate
{
  AssertTurboModuleManagerQueue();

  [animationFrameQueue_ invalidate];
#ifdef IS_REANIMATED_EXAMPLE_APP
  invalidateDiagnostics(diagnostics_);
  diagnostics_ = nil;
#endif

  if (rnRuntimeStatus_) {
    rnRuntimeStatus_->setDead();
  }
  if (initializer_) {
    initializer_->invalidate();
    initializer_.reset();
  }
  workletsModuleProxy_.reset();
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  AssertJavaScriptQueue();
  return std::make_shared<facebook::react::NativeWorkletsModuleSpecJSI>(params);
}

- (void)createPlatformObjects
{
  animationFrameQueue_ = [AnimationFrameQueue new];
  uiScheduler_ = std::make_shared<IOSUIScheduler>();
  rnRuntimeStatus_ = std::make_shared<RNRuntimeStatus>();
}

- (void)createInitializer
{
  react_native_assert(self.bridge != nullptr);
  react_native_assert(self.bridge.runtime != nullptr);

  jsi::Runtime &rnRuntime = *reinterpret_cast<facebook::jsi::Runtime *>(self.bridge.runtime);
  const auto jsScheduler =
      std::make_shared<JSScheduler>(rnRuntime, callInvoker_.callInvoker, []() -> bool { return IsJavaScriptQueue(); });
  initializer_ = std::make_shared<WorkletsModuleProxyInitializer>(
      jsScheduler, uiScheduler_, [self getRuntimeBindings], rnRuntimeStatus_);
}

- (WorkletsModuleProxyInitializer::BundleModeConfigLoader)makeBundleModeConfigLoader
{
  NSURL *bundleURL = bundleManager_.bundleURL;
  NSURL *downloadedBundleFileURL = getDownloadedBundleFileURL(bundleManager_);
  return [bundleURL, downloadedBundleFileURL] {
    return makeBundleModeConfig(bundleURL, downloadedBundleFileURL);
  };
}

- (std::shared_ptr<RuntimeBindings>)getRuntimeBindings
{
  return std::make_shared<RuntimeBindings>(RuntimeBindings{
      .requestAnimationFrame = [animationFrameQueue =
                                    animationFrameQueue_](std::function<void(const double)> &&callback) -> void {
        [animationFrameQueue requestAnimationFrame:callback];
      },
      .createWorkerAnimationFrameSource = []() -> RuntimeBindings::RequestAnimationFrame {
        const auto holder = std::make_shared<WorkerAnimationFrameQueueHolder>();
        return [holder](std::function<void(const double)> &&callback) -> void {
          [holder->queue requestAnimationFrame:callback];
        };
      },
      .nativeLoggingHook = makeNativeLoggingHook(),
      .networkingBackend = std::make_shared<AppleNetworkingBackend>()});
}

@end
