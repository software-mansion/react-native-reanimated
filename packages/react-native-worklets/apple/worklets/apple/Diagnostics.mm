#import <worklets/apple/Diagnostics.h>

#ifdef IS_REANIMATED_EXAMPLE_APP

#import <worklets/SharedItems/SynchronizableFixed.h>
#import <worklets/Tools/WorkletsJSIUtils.h>
#import <worklets/apple/WorkletsDisplayLink.h>

#import <React/RCTAssert.h>

#import <utility>
#import <vector>

@interface WorkletsAnimationFrameQueueDiagnostics : NSObject

- (void)start:(std::shared_ptr<worklets::SynchronizableFixed>)displayLinkCounter
      referenceCounter:(std::shared_ptr<worklets::SynchronizableFixed>)referenceCounter
    publicationCounter:(std::shared_ptr<worklets::SynchronizableFixed>)publicationCounter
       publicationGate:(std::shared_ptr<worklets::SynchronizableFixed>)publicationGate
    publicationOutcome:(std::shared_ptr<worklets::SynchronizableFixed>)publicationOutcome;
- (void)stop;
- (void)recordDisplayLinkTick;
- (void)invalidate;

@end

namespace worklets {
namespace {

std::mutex activeDiagnosticsMutex;
WorkletsAnimationFrameQueueDiagnostics *activeDiagnostics;

std::shared_ptr<SynchronizableFixed> extractNumericSynchronizable(jsi::Runtime &rt, const jsi::Value &value);
WorkletsAnimationFrameQueueDiagnostics *getActiveDiagnostics();
void setActiveDiagnostics(WorkletsAnimationFrameQueueDiagnostics *diagnostics);

} // namespace

id installDiagnostics(jsi::Runtime &mainRuntime)
{
  auto diagnostics = [WorkletsAnimationFrameQueueDiagnostics new];
  setActiveDiagnostics(diagnostics);
  jsi_utils::installJsiFunction(
      mainRuntime,
      "__startAnimationFrameQueueTestProbe",
      [diagnostics](
          jsi::Runtime &rt,
          const jsi::Value &displayLinkCounter,
          const jsi::Value &referenceCounter,
          const jsi::Value &publicationCounter,
          const jsi::Value &publicationGate,
          const jsi::Value &publicationOutcome) {
        [diagnostics start:extractNumericSynchronizable(rt, displayLinkCounter)
              referenceCounter:extractNumericSynchronizable(rt, referenceCounter)
            publicationCounter:extractNumericSynchronizable(rt, publicationCounter)
               publicationGate:extractNumericSynchronizable(rt, publicationGate)
            publicationOutcome:extractNumericSynchronizable(rt, publicationOutcome)];
      });
  jsi_utils::installJsiFunction(
      mainRuntime, "__stopAnimationFrameQueueTestProbe", [diagnostics]() { [diagnostics stop]; });
  return diagnostics;
}

void invalidateDiagnostics(id diagnostics)
{
  WorkletsAnimationFrameQueueDiagnostics *installedDiagnostics = diagnostics;
  bool isActive;
  {
    std::lock_guard<std::mutex> lock(activeDiagnosticsMutex);
    isActive = activeDiagnostics == installedDiagnostics;
    if (isActive) {
      activeDiagnostics = nil;
    }
  }
  if (isActive) {
    [installedDiagnostics invalidate];
  }
}

void recordAnimationFrameQueueTick()
{
  [getActiveDiagnostics() recordDisplayLinkTick];
}

namespace {

std::shared_ptr<SynchronizableFixed> extractNumericSynchronizable(jsi::Runtime &rt, const jsi::Value &value)
{
  auto serializable = extractSerializableOrThrow(rt, value);
  auto synchronizable = std::dynamic_pointer_cast<SynchronizableFixed>(serializable);
  if (!synchronizable || !std::holds_alternative<double>(synchronizable->getDirty())) {
    throw jsi::JSError(rt, "[Worklets] Expected a fixed numeric Synchronizable.");
  }
  return synchronizable;
}

WorkletsAnimationFrameQueueDiagnostics *getActiveDiagnostics()
{
  std::lock_guard<std::mutex> lock(activeDiagnosticsMutex);
  return activeDiagnostics;
}

void setActiveDiagnostics(WorkletsAnimationFrameQueueDiagnostics *diagnostics)
{
  WorkletsAnimationFrameQueueDiagnostics *previousDiagnostics;
  {
    std::lock_guard<std::mutex> lock(activeDiagnosticsMutex);
    previousDiagnostics = activeDiagnostics;
    activeDiagnostics = diagnostics;
  }
  if (previousDiagnostics != diagnostics) {
    [previousDiagnostics invalidate];
  }
}

} // namespace
} // namespace worklets

@implementation WorkletsAnimationFrameQueueDiagnostics {
  WorkletsDisplayLink *referenceDisplayLink_;
  std::mutex countersMutex_;
  std::shared_ptr<worklets::SynchronizableFixed> displayLinkCounter_;
  std::shared_ptr<worklets::SynchronizableFixed> referenceCounter_;
  std::shared_ptr<worklets::SynchronizableFixed> publicationCounter_;
  std::shared_ptr<worklets::SynchronizableFixed> publicationGate_;
  std::shared_ptr<worklets::SynchronizableFixed> publicationOutcome_;
  std::vector<std::pair<std::weak_ptr<worklets::SynchronizableFixed>, size_t>> publicationOutcomeGenerations_;
  double displayLinkTicks_;
  double referenceTicks_;
  double publicationAttempts_;
  size_t generation_;
}

- (instancetype)init
{
  self = [super init];
  if (self) {
    generation_ = 0;
    referenceDisplayLink_ = [WorkletsDisplayLink displayLinkWithTarget:self
                                                              selector:@selector(updateReferenceCounter:)];
#if !TARGET_OS_OSX
    referenceDisplayLink_.preferredFramesPerSecond = 120;
#endif
    [referenceDisplayLink_ setPaused:TRUE];
    [referenceDisplayLink_ addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
  }
  return self;
}

- (void)start:(std::shared_ptr<worklets::SynchronizableFixed>)displayLinkCounter
      referenceCounter:(std::shared_ptr<worklets::SynchronizableFixed>)referenceCounter
    publicationCounter:(std::shared_ptr<worklets::SynchronizableFixed>)publicationCounter
       publicationGate:(std::shared_ptr<worklets::SynchronizableFixed>)publicationGate
    publicationOutcome:(std::shared_ptr<worklets::SynchronizableFixed>)publicationOutcome
{
  size_t generation;
  {
    std::lock_guard<std::mutex> lock(countersMutex_);
    generation = ++generation_;
    [referenceDisplayLink_ setPaused:TRUE];
    displayLinkCounter_.reset();
    referenceCounter_.reset();
    publicationCounter_.reset();
    publicationGate_.reset();
    publicationOutcome_.reset();
    [self claimPublicationOutcome:publicationOutcome generation:generation];
  }

  displayLinkCounter->setBlocking(0.0);
  referenceCounter->setBlocking(0.0);
  publicationCounter->setBlocking(0.0);
  publicationOutcome->setBlocking(0.0);

  std::lock_guard<std::mutex> lock(countersMutex_);
  if (generation != generation_) {
    return;
  }
  displayLinkTicks_ = 0;
  referenceTicks_ = 0;
  publicationAttempts_ = 0;
  displayLinkCounter_ = std::move(displayLinkCounter);
  referenceCounter_ = std::move(referenceCounter);
  publicationCounter_ = std::move(publicationCounter);
  publicationGate_ = std::move(publicationGate);
  publicationOutcome_ = std::move(publicationOutcome);
  [referenceDisplayLink_ setPaused:FALSE];
}

- (void)stop
{
  std::lock_guard<std::mutex> lock(countersMutex_);
  ++generation_;
  [referenceDisplayLink_ setPaused:TRUE];
  displayLinkCounter_.reset();
  referenceCounter_.reset();
  publicationCounter_.reset();
  publicationGate_.reset();
  publicationOutcome_.reset();
}

- (void)recordDisplayLinkTick
{
  std::shared_ptr<worklets::SynchronizableFixed> counter;
  size_t generation;
  {
    std::lock_guard<std::mutex> lock(countersMutex_);
    counter = displayLinkCounter_;
    generation = generation_;
  }
  [self publishCounter:std::move(counter)
            generation:generation
        currentCounter:displayLinkCounter_
                 ticks:displayLinkTicks_];
}

- (void)invalidate
{
  [self stop];
  [referenceDisplayLink_ invalidate];
}

- (void)updateReferenceCounter:(WorkletsDisplayLink *)displayLink
{
  RCTAssertMainQueue();
  std::shared_ptr<worklets::SynchronizableFixed> referenceCounter;
  std::shared_ptr<worklets::SynchronizableFixed> publicationCounter;
  std::shared_ptr<worklets::SynchronizableFixed> publicationGate;
  std::shared_ptr<worklets::SynchronizableFixed> publicationOutcome;
  size_t generation;
  {
    std::lock_guard<std::mutex> lock(countersMutex_);
    referenceCounter = referenceCounter_;
    publicationCounter = publicationCounter_;
    publicationGate = publicationGate_;
    publicationOutcome = publicationOutcome_;
    generation = generation_;
  }
  [self publishCounter:std::move(publicationCounter)
            generation:generation
        currentCounter:publicationCounter_
                 ticks:publicationAttempts_];
  if (publicationGate) {
    publicationGate->lock();
    publicationGate->unlock();
  }
  const auto published = [self publishCounter:std::move(referenceCounter)
                                   generation:generation
                               currentCounter:referenceCounter_
                                        ticks:referenceTicks_];
  if (publicationOutcome) {
    std::lock_guard outcomeLock(*publicationOutcome);
    std::lock_guard<std::mutex> lock(countersMutex_);
    if ([self ownsPublicationOutcome:publicationOutcome generation:generation]) {
      publicationOutcome->setDirty(published ? 1.0 : -1.0);
    }
  }
}

- (bool)publishCounter:(std::shared_ptr<worklets::SynchronizableFixed>)counter
            generation:(size_t)generation
        currentCounter:(std::shared_ptr<worklets::SynchronizableFixed> &)currentCounter
                 ticks:(double &)ticks
{
  if (!counter) {
    return false;
  }
  bool published = false;
  std::lock_guard counterLock(*counter);
  {
    std::lock_guard<std::mutex> lock(countersMutex_);
    if (generation == generation_ && counter == currentCounter) {
      counter->setDirty(++ticks);
      published = true;
    }
  }
  return published;
}

- (void)claimPublicationOutcome:(const std::shared_ptr<worklets::SynchronizableFixed> &)publicationOutcome
                     generation:(size_t)generation
{
  std::erase_if(publicationOutcomeGenerations_, [](const auto &entry) { return entry.first.expired(); });
  for (auto &[trackedOutcome, trackedGeneration] : publicationOutcomeGenerations_) {
    if (trackedOutcome.lock() == publicationOutcome) {
      trackedGeneration = generation;
      return;
    }
  }
  publicationOutcomeGenerations_.emplace_back(publicationOutcome, generation);
}

- (bool)ownsPublicationOutcome:(const std::shared_ptr<worklets::SynchronizableFixed> &)publicationOutcome
                    generation:(size_t)generation
{
  for (const auto &[trackedOutcome, trackedGeneration] : publicationOutcomeGenerations_) {
    if (trackedOutcome.lock() == publicationOutcome) {
      return trackedGeneration == generation;
    }
  }
  return false;
}

@end

#endif
