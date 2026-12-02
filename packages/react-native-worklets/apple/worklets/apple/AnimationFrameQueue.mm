#import <worklets/Tools/FeatureFlags.h>
#ifdef IS_REANIMATED_EXAMPLE_APP
#import <worklets/SharedItems/SynchronizableFixed.h>
#endif
#import <worklets/apple/AnimationFrameQueue.h>
#import <worklets/apple/AssertJavaScriptQueue.h>
#import <worklets/apple/AssertTurboModuleManagerQueue.h>
#import <worklets/apple/SlowAnimations.h>
#import <chrono>

#import <Foundation/Foundation.h>
#if !TARGET_OS_OSX
#import <UIKit/UIKit.h>
#endif // !TARGET_OS_OSX

#if TARGET_OS_OSX
#import <QuartzCore/CADisplayLink.h>
#endif // TARGET_OS_OSX

#import <React/RCTAssert.h>
#import <React/RCTUtils.h>

constexpr auto TIME_SAMPLES_AMOUNT = 4;

namespace FrameRateRange {
const auto BEST = CAFrameRateRangeMake(60, 120, 120);
const auto STANDARD = CAFrameRateRangeMake(30, 60, 60);
const auto LOW = CAFrameRateRangeMake(24, 30, 30);
const auto POOR = CAFrameRateRangeMake(10, 24, 24);
} // namespace FrameRateRange

@implementation AnimationFrameQueue {
  /* DisplayLink is thread safe. */
  WorkletsDisplayLink *displayLink_;
  std::vector<std::function<void(double)>> frameCallbacks_;
  std::mutex callbacksMutex_;
  std::chrono::duration<double, std::milli> timeDeltas_[TIME_SAMPLES_AMOUNT];
  int timeDeltaIndex_;
  CAFrameRateRange currentFrameRate_;
#ifdef IS_REANIMATED_EXAMPLE_APP
  WorkletsDisplayLink *testReferenceDisplayLink_;
  std::shared_ptr<worklets::SynchronizableFixed> testDisplayLinkCounter_;
  std::shared_ptr<worklets::SynchronizableFixed> testReferenceCounter_;
  std::shared_ptr<worklets::SynchronizableFixed> testPublicationCounter_;
  std::shared_ptr<worklets::SynchronizableFixed> testPublicationGate_;
  double testDisplayLinkTicks_;
  double testReferenceTicks_;
  double testPublicationAttempts_;
  size_t testProbeGeneration_;
#endif
}

typedef void (^AnimationFrameCallback)(WorkletsDisplayLink *displayLink);

#pragma mark-- public

- (instancetype)init
{
  react_native_assert(
      (IsJavaScriptQueue() || RCTIsMainQueue()) &&
      "AnimationFrameQueue must be created on the JavaScript queue or the main queue");
  if constexpr (worklets::StaticFeatureFlags::getFlag("IOS_DYNAMIC_FRAMERATE_ENABLED")) {
    bool supportsProMotion = false;
#if !TARGET_OS_OSX
    supportsProMotion = [UIScreen mainScreen].maximumFramesPerSecond > 60;
#endif // !TARGET_OS_OSX

    SEL frameCallback = supportsProMotion ? @selector(executeQueueForProMotion:) : @selector(executeQueue:);
    currentFrameRate_ = supportsProMotion ? FrameRateRange::BEST : FrameRateRange::STANDARD;
    displayLink_ = [WorkletsDisplayLink displayLinkWithTarget:self selector:frameCallback];
  } else {
    displayLink_ = [WorkletsDisplayLink displayLinkWithTarget:self selector:@selector(executeQueue:)];
  }

#if TARGET_OS_OSX
  // nothing
#else // TARGET_OS_OSX
  displayLink_.preferredFramesPerSecond = 120; // will fallback to 60 fps for devices without Pro Motion display
#endif // TARGET_OS_OSX
  [displayLink_ setPaused:TRUE];
  [displayLink_ addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
#ifdef IS_REANIMATED_EXAMPLE_APP
  testProbeGeneration_ = 0;
  testReferenceDisplayLink_ = [WorkletsDisplayLink displayLinkWithTarget:self
                                                                selector:@selector(updateTestReferenceCounter:)];
#if !TARGET_OS_OSX
  testReferenceDisplayLink_.preferredFramesPerSecond = 120;
#endif
  [testReferenceDisplayLink_ setPaused:TRUE];
  [testReferenceDisplayLink_ addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
#endif
  return self;
}

- (void)requestAnimationFrame:(std::function<void(double)>)callback
{
  {
    std::lock_guard<std::mutex> lock(callbacksMutex_);
    frameCallbacks_.push_back(callback);
  }
  [self scheduleQueueExecution];
}

- (void)invalidate
{
  AssertTurboModuleManagerQueue();
  [displayLink_ invalidate];
#ifdef IS_REANIMATED_EXAMPLE_APP
  [testReferenceDisplayLink_ invalidate];
#endif
}

#ifdef IS_REANIMATED_EXAMPLE_APP
- (void)startTestProbe:(std::shared_ptr<worklets::SynchronizableFixed>)displayLinkCounter
      referenceCounter:(std::shared_ptr<worklets::SynchronizableFixed>)referenceCounter
    publicationCounter:(std::shared_ptr<worklets::SynchronizableFixed>)publicationCounter
       publicationGate:(std::shared_ptr<worklets::SynchronizableFixed>)publicationGate
{
  size_t generation;
  {
    std::lock_guard<std::mutex> lock(callbacksMutex_);
    generation = ++testProbeGeneration_;
    [testReferenceDisplayLink_ setPaused:TRUE];
    testDisplayLinkCounter_.reset();
    testReferenceCounter_.reset();
    testPublicationCounter_.reset();
    testPublicationGate_.reset();
  }

  displayLinkCounter->setDirty(0.0);
  referenceCounter->setDirty(0.0);
  publicationCounter->setDirty(0.0);

  std::lock_guard<std::mutex> lock(callbacksMutex_);
  if (generation != testProbeGeneration_) {
    return;
  }
  testDisplayLinkTicks_ = 0;
  testReferenceTicks_ = 0;
  testPublicationAttempts_ = 0;
  testDisplayLinkCounter_ = std::move(displayLinkCounter);
  testReferenceCounter_ = std::move(referenceCounter);
  testPublicationCounter_ = std::move(publicationCounter);
  testPublicationGate_ = std::move(publicationGate);
  [testReferenceDisplayLink_ setPaused:FALSE];
}

- (void)stopTestProbe
{
  std::lock_guard<std::mutex> lock(callbacksMutex_);
  ++testProbeGeneration_;
  [testReferenceDisplayLink_ setPaused:TRUE];
  testDisplayLinkCounter_.reset();
  testReferenceCounter_.reset();
  testPublicationCounter_.reset();
  testPublicationGate_.reset();
}
#endif

#pragma mark-- private

- (void)scheduleQueueExecution
{
  [displayLink_ setPaused:FALSE];
}

- (void)executeQueue:(WorkletsDisplayLink *)displayLink
{
  RCTAssertMainQueue();

  auto frameCallbacks = [self pullCallbacks];
  [displayLink_ setPaused:TRUE];

#if TARGET_OS_OSX
  auto targetTimestamp = displayLink.timestamp + displayLink.duration;
#else // TARGET_OS_OSX
  auto targetTimestamp = displayLink.targetTimestamp;
#endif // TARGET_OS_OSX
  targetTimestamp = worklets::calculateTimestampWithSlowAnimations(targetTimestamp);
  for (const auto &callback : frameCallbacks) {
    callback(targetTimestamp);
  }
}

- (void)executeQueueForProMotion:(WorkletsDisplayLink *)displayLink
{
  auto start = std::chrono::high_resolution_clock::now();

  [self executeQueue:displayLink];

  timeDeltaIndex_ = (timeDeltaIndex_ + 1) % TIME_SAMPLES_AMOUNT;
  timeDeltas_[timeDeltaIndex_] = std::chrono::high_resolution_clock::now() - start;
  if (timeDeltaIndex_ == TIME_SAMPLES_AMOUNT) {
    // Perform this on every TIME_SAMPLES_AMOUNT-nth frame instead of each one
    return;
  }
  float averageComputationTime = 0;
  for (int i = 0; i < TIME_SAMPLES_AMOUNT; i++) {
    averageComputationTime += timeDeltas_[i].count();
  }
  averageComputationTime = averageComputationTime / TIME_SAMPLES_AMOUNT;
  CAFrameRateRange frameRateRange;
  if (averageComputationTime < 8) {
    frameRateRange = FrameRateRange::BEST;
  } else if (averageComputationTime < 16) {
    frameRateRange = FrameRateRange::STANDARD;
  } else if (averageComputationTime < 33) {
    frameRateRange = FrameRateRange::LOW;
  } else {
    frameRateRange = FrameRateRange::POOR;
  }
  if (currentFrameRate_.preferred != frameRateRange.preferred) {
#if !TARGET_OS_OSX
    displayLink_.preferredFrameRateRange = frameRateRange;
#endif // !TARGET_OS_OSX
    currentFrameRate_ = frameRateRange;
  }
}

- (std::vector<std::function<void(double)>>)pullCallbacks
{
  RCTAssertMainQueue();
#ifdef IS_REANIMATED_EXAMPLE_APP
  std::shared_ptr<worklets::SynchronizableFixed> testCounter;
  size_t testProbeGeneration;
  {
    std::lock_guard<std::mutex> lock(callbacksMutex_);
    testCounter = testDisplayLinkCounter_;
    testProbeGeneration = testProbeGeneration_;
  }
  [self publishTestCounter:std::move(testCounter)
                generation:testProbeGeneration
            currentCounter:testDisplayLinkCounter_
                     ticks:testDisplayLinkTicks_];
#endif
  std::lock_guard<std::mutex> lock(callbacksMutex_);
  return std::move(frameCallbacks_);
}

#ifdef IS_REANIMATED_EXAMPLE_APP
- (void)updateTestReferenceCounter:(WorkletsDisplayLink *)displayLink
{
  RCTAssertMainQueue();
  std::shared_ptr<worklets::SynchronizableFixed> testCounter;
  std::shared_ptr<worklets::SynchronizableFixed> publicationCounter;
  std::shared_ptr<worklets::SynchronizableFixed> publicationGate;
  size_t testProbeGeneration;
  {
    std::lock_guard<std::mutex> lock(callbacksMutex_);
    testCounter = testReferenceCounter_;
    publicationCounter = testPublicationCounter_;
    publicationGate = testPublicationGate_;
    testProbeGeneration = testProbeGeneration_;
  }
  [self publishTestCounter:std::move(publicationCounter)
                generation:testProbeGeneration
            currentCounter:testPublicationCounter_
                     ticks:testPublicationAttempts_];
  if (publicationGate) {
    publicationGate->lock();
    publicationGate->unlock();
  }
  [self publishTestCounter:std::move(testCounter)
                generation:testProbeGeneration
            currentCounter:testReferenceCounter_
                     ticks:testReferenceTicks_];
}

- (void)publishTestCounter:(std::shared_ptr<worklets::SynchronizableFixed>)counter
                generation:(size_t)generation
            currentCounter:(std::shared_ptr<worklets::SynchronizableFixed> &)currentCounter
                     ticks:(double &)ticks
{
  if (!counter) {
    return;
  }
  counter->lock();
  {
    std::lock_guard<std::mutex> lock(callbacksMutex_);
    if (generation == testProbeGeneration_ && counter == currentCounter) {
      counter->setDirty(++ticks);
    }
  }
  counter->unlock();
}
#endif

@end
