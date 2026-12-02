#import <worklets/apple/Diagnostics.h>

#ifdef IS_REANIMATED_EXAMPLE_APP

#import <worklets/SharedItems/SynchronizableFixed.h>
#import <worklets/Tools/WorkletsJSIUtils.h>
#import <worklets/apple/AnimationFrameQueue.h>

namespace worklets {
namespace {

std::shared_ptr<SynchronizableFixed> extractNumericSynchronizable(jsi::Runtime &rt, const jsi::Value &value);

}

void installDiagnostics(jsi::Runtime &rnRuntime, AnimationFrameQueue *animationFrameQueue)
{
  jsi_utils::installJsiFunction(
      rnRuntime,
      "__startAnimationFrameQueueTestProbe",
      [animationFrameQueue](
          jsi::Runtime &rt,
          const jsi::Value &displayLinkCounter,
          const jsi::Value &referenceCounter,
          const jsi::Value &publicationCounter,
          const jsi::Value &publicationGate) {
        [animationFrameQueue startTestProbe:extractNumericSynchronizable(rt, displayLinkCounter)
                           referenceCounter:extractNumericSynchronizable(rt, referenceCounter)
                         publicationCounter:extractNumericSynchronizable(rt, publicationCounter)
                            publicationGate:extractNumericSynchronizable(rt, publicationGate)];
      });
  jsi_utils::installJsiFunction(rnRuntime, "__stopAnimationFrameQueueTestProbe", [animationFrameQueue]() {
    [animationFrameQueue stopTestProbe];
  });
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

} // namespace
} // namespace worklets

#endif
