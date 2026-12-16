#pragma once

#include <jsinspector-modern/tracing/PerformanceTracer.h>
#if __has_include(<jsinspector-modern/tracing/PerformanceTracerSection.h>)
#include <jsinspector-modern/tracing/PerformanceTracerSection.h>
#endif

#ifdef __APPLE__
#include <pthread.h>
#elif defined(__ANDROID__)
#include <unistd.h>
#endif

#include <optional>
#include <string>
#include <type_traits>
#include <utility>

namespace reanimated {

inline thread_local bool isReanimatedJSThread = false;

namespace detail {

inline const char *traceTrack() {
  if (isReanimatedJSThread) {
    return "JS thread";
  }
#ifdef __APPLE__
  if (pthread_main_np()) {
    return "UI thread";
  }
#elif defined(__ANDROID__)
  static thread_local const bool isMainThread = gettid() == getpid();
  if (isMainThread) {
    return "UI thread";
  }
#endif
  return "Other thread";
}

// DevTools expects string pairs. Evaluate expensive properties only while recording.
template <typename T>
auto traceValue(const T &value) {
  if constexpr (std::is_invocable_v<const T &>) {
    return value();
  } else if constexpr (std::is_integral_v<T>) {
    return std::to_string(value);
  } else {
    return value;
  }
}

} // namespace detail

// While recording, DevTools builds metadata for each section with properties.
// Trace a whole batch instead of each view or prop so tracing doesn't dominate the work being measured.
template <typename... Args>
class ReanimatedTrace {
 public:
  explicit ReanimatedTrace(const char *name, const Args &...args) {
    if (!facebook::react::jsinspector_modern::tracing::PerformanceTracer::getInstance().isTracing()) {
      return;
    }
#if __has_include(<jsinspector-modern/tracing/PerformanceTracerSection.h>)
    section_.emplace(name, detail::traceTrack(), "Reanimated", nullptr, detail::traceValue(args)...);
#else
    // React Native macOS 0.81 supports grouped timestamps but has no section helper.
    name_ = name;
    start_ = facebook::react::HighResTimeStamp::now();
#endif
  }

  ReanimatedTrace(const ReanimatedTrace &) = delete;
  ReanimatedTrace &operator=(const ReanimatedTrace &) = delete;

#if __has_include(<jsinspector-modern/tracing/PerformanceTracerSection.h>)
 private:
  std::optional<facebook::react::jsinspector_modern::tracing::PerformanceTracerSection<decltype(detail::traceValue(
      std::declval<const Args &>()))...>>
      section_;
#else
  ~ReanimatedTrace() {
    if (start_) {
      facebook::react::jsinspector_modern::tracing::PerformanceTracer::getInstance().reportTimeStamp(
          name_, *start_, facebook::react::HighResTimeStamp::now(), detail::traceTrack(), "Reanimated");
    }
  }

 private:
  const char *name_ = nullptr;
  std::optional<facebook::react::HighResTimeStamp> start_;
#endif
};

} // namespace reanimated
