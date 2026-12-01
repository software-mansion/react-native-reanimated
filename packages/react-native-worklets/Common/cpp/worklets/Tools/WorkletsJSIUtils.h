#pragma once

#include <jsi/jsi.h>
#include <worklets/Compat/ReactNativeDebug.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <concepts>
#include <cstddef>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <tuple>
#include <type_traits>
#include <utility>

using namespace facebook;

namespace worklets::jsi_utils {

/**
 * Converts a JS value to the native type `TNative`. The primary template is deleted, so only the types with an
 * explicit specialization below can be read. The conversions do not check the JS type, because the TS declarations
 * of the native methods are the source of truth.
 */
template <typename TNative>
TNative get(jsi::Runtime &rt, const jsi::Value *value) = delete;

template <>
inline double get<double>(jsi::Runtime &, const jsi::Value *value) {
  return value->getNumber();
}

template <>
inline int get<int>(jsi::Runtime &, const jsi::Value *value) {
  return value->getNumber();
}

template <>
inline bool get<bool>(jsi::Runtime &, const jsi::Value *value) {
  return value->getBool();
}

template <>
inline jsi::Object get<jsi::Object>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getObject(rt);
}

template <>
inline jsi::String get<jsi::String>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getString(rt);
}

template <>
inline std::string get<std::string>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getString(rt).utf8(rt);
}

template <>
inline jsi::BigInt get<jsi::BigInt>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getBigInt(rt);
}

template <>
inline jsi::Array get<jsi::Array>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getObject(rt).getArray(rt);
}

template <>
inline jsi::Function get<jsi::Function>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getObject(rt).getFunction(rt);
}

template <>
inline jsi::ArrayBuffer get<jsi::ArrayBuffer>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getObject(rt).getArrayBuffer(rt);
}

template <>
inline jsi::Value const &get<jsi::Value const &>(jsi::Runtime &, const jsi::Value *value) {
  return *value;
}

// `convertArgs` functions take a variadic template parameter of target (C++)
// argument types `Targs` and a `jsi::Value` array `args`, and converts `args`
// to a tuple of typed C++ arguments to be passed to the native implementation.
// This is accomplished by dispatching (at compile time) to the correct
// implementation based on the first type of `Targs`, using SFINAE to select the
// correct specialization, and concatenating with the result of recursion on the
// rest of `Targs`

// BEGIN implementations for `convertArgs` specializations.
// specialization for empty `Targs` - returns an empty tuple
template <typename... Args>
inline std::enable_if_t<(sizeof...(Args) == 0), std::tuple<>> convertArgs(jsi::Runtime &, const jsi::Value *) {
  return std::make_tuple();
}

// calls `get<First>` on the first argument to retrieve the native type,
// then calls recursively on the rest of `args`
// and returns the concatenation of results
template <typename T, typename... Rest>
inline std::tuple<T, Rest...> convertArgs(jsi::Runtime &rt, const jsi::Value *args) {
  auto arg = std::tuple<T>(get<T>(rt, args));
  auto rest = convertArgs<Rest...>(rt, std::next(args));
  return std::tuple_cat(std::move(arg), std::move(rest));
}
// END implementations for `convertArgs` specializations.

// returns a tuple with the result of casting `args` to appropriate
// native C++ types needed to call `function`
template <typename Ret, typename... Args>
std::tuple<Args...>
getArgsForFunction(std::function<Ret(Args...)>, jsi::Runtime &rt, const jsi::Value *args, const size_t count) {
  react_native_assert(sizeof...(Args) == count && "Argument list has different length than expected");
  return convertArgs<Args...>(rt, args);
}

// returns a tuple with the result of casting `args` to appropriate
// native C++ types needed to call `function`,
// passing `rt` as the first argument
template <typename Ret, typename... Args>
std::tuple<jsi::Runtime &, Args...> getArgsForFunction(
    const std::function<Ret(jsi::Runtime &, Args...)> &,
    jsi::Runtime &rt,
    const jsi::Value *args,
    const size_t count) {
  react_native_assert(sizeof...(Args) == count && "Argument list has different length than expected");
  return std::tuple_cat(std::tie(rt), convertArgs<Args...>(rt, args));
}

// calls `function` with `args`
template <typename Ret, typename... Args>
inline jsi::Value apply(std::function<Ret(Args...)> function, std::tuple<Args...> args) {
  return std::apply(function, std::move(args));
}

// calls string-returning `function` with `args`,
// and returns the string
template <typename... Args>
inline jsi::Value apply(jsi::Runtime &rt, std::function<std::string(Args...)> function, std::tuple<Args...> args) {
  return jsi::String::createFromUtf8(rt, std::apply(function, std::move(args)));
}

// calls void-returning `function` with `args`,
// and returns `undefined`
template <typename... Args>
inline jsi::Value apply(std::function<void(Args...)> function, std::tuple<Args...> args) {
  std::apply(function, std::move(args));
  return jsi::Value::undefined();
}

// returns a function with JSI calling convention
// from a native function `function`
template <typename Fun>
jsi::HostFunctionType createHostFunction(const Fun &function) {
  return [function](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, const size_t count) {
    auto argz = getArgsForFunction(function, rt, args, count);
    return apply(function, std::move(argz));
  };
}

// returns a function with JSI calling convention
// from a native function `function` returning a string
template <typename... Args>
jsi::HostFunctionType createHostFunction(std::function<std::string(Args...)> function) {
  return [function](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, const size_t count) {
    auto argz = getArgsForFunction(function, rt, args, count);
    return apply(rt, function, std::move(argz));
  };
}

// used to determine if `function<Ret(Args...)>`
// takes `Runtime &` as its first argument
template <typename... Args>
struct takes_runtime {
  static constexpr size_t value = 0;
};

// specialization for `function<Ret(Runtime &, Rest...)`
template <typename... Rest>
struct takes_runtime<jsi::Runtime &, Rest...> {
  static constexpr size_t value = 1;
};

// creates a JSI compatible function from `function`
// and installs it as a global function named `name`
// in the `rt` JS runtime
template <typename Ret, typename... Args>
void installJsiFunction(jsi::Runtime &rt, std::string_view name, const std::function<Ret(Args...)> &function) {
  auto clb = createHostFunction(function);
  auto argsCount = static_cast<unsigned int>(sizeof...(Args) - takes_runtime<Args...>::value);
  jsi::Value jsiFunction =
      jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name.data()), argsCount, clb);
  rt.global().setProperty(rt, name.data(), jsiFunction);
}

// this should take care of passing types convertible to `function`
template <typename Fun>
void installJsiFunction(jsi::Runtime &rt, std::string_view name, Fun function) {
  installJsiFunction(rt, name, std::function(std::forward<Fun>(function)));
}

jsi::Array convertStringToArray(jsi::Runtime &rt, const std::string &value, const unsigned int expectedSize);

template <typename TNative>
concept ConvertibleFromJsiValue = requires(jsi::Runtime &rt, const jsi::Value *value) {
  { get<TNative>(rt, value) } -> std::same_as<TNative>;
};

template <typename TArgument>
struct ArgumentReader;

template <ConvertibleFromJsiValue TArgument>
struct ArgumentReader<TArgument> {
  static TArgument read(jsi::Runtime &rt, const jsi::Value &value) {
    return get<TArgument>(rt, &value);
  }
};

template <std::unsigned_integral TInteger>
  requires(!std::same_as<TInteger, bool>)
struct ArgumentReader<TInteger> {
  static TInteger read(jsi::Runtime &, const jsi::Value &value) {
    const auto number = value.getNumber();
    react_native_assert(
        std::isfinite(number) && number >= 0 && std::trunc(number) == number &&
        number < std::ldexp(1.0, std::numeric_limits<TInteger>::digits) &&
        "[Worklets] Expected a non-negative integer.");
    return static_cast<TInteger>(number);
  }
};

template <typename TNativeState>
concept NativeStateType = std::derived_from<TNativeState, jsi::NativeState>;

template <NativeStateType TNativeState>
struct ArgumentReader<std::shared_ptr<TNativeState>> {
  static std::shared_ptr<TNativeState> read(jsi::Runtime &rt, const jsi::Value &value) {
    if (!value.isObject()) {
      return nullptr;
    }
    const auto object = value.getObject(rt);
    if (!object.hasNativeState(rt)) {
      return nullptr;
    }
    return std::dynamic_pointer_cast<TNativeState>(object.getNativeState(rt));
  }
};

template <typename THostObject>
  requires std::derived_from<THostObject, jsi::HostObject>
struct ArgumentReader<std::shared_ptr<THostObject>> {
  static std::shared_ptr<THostObject> read(jsi::Runtime &rt, const jsi::Value &value) {
    return value.getObject(rt).getHostObject<THostObject>(rt);
  }
};

template <typename TArgument>
concept ReadableArgument = requires(jsi::Runtime &rt, const jsi::Value &value) {
  { ArgumentReader<TArgument>::read(rt, value) } -> std::same_as<TArgument>;
};

template <ReadableArgument TArgument>
class OptionalArgument {
 public:
  explicit OptionalArgument(const jsi::Value &value) : value_(&value) {}

  [[nodiscard]] bool hasValue() const {
    return !value_->isUndefined();
  }

  [[nodiscard]] TArgument value(jsi::Runtime &rt) const {
    return ArgumentReader<TArgument>::read(rt, *value_);
  }

  [[nodiscard]] TArgument valueOr(jsi::Runtime &rt, TArgument fallback) const {
    return hasValue() ? value(rt) : std::move(fallback);
  }

  [[nodiscard]] std::optional<TArgument> toOptional(jsi::Runtime &rt) const {
    return hasValue() ? std::optional<TArgument>(value(rt)) : std::nullopt;
  }

 private:
  const jsi::Value *value_;
};

template <ReadableArgument TArgument>
struct ArgumentReader<OptionalArgument<TArgument>> {
  static OptionalArgument<TArgument> read(jsi::Runtime &, const jsi::Value &value) {
    return OptionalArgument<TArgument>(value);
  }
};

template <size_t TLength>
struct FixedString {
  constexpr FixedString(const char (&text)[TLength]) {
    std::copy_n(text, TLength, characters);
  }

  char characters[TLength];
};

template <typename TArgument, typename TDefault>
TArgument makeDefaultArgument(const TDefault &fallback) {
  if constexpr (requires { fallback.characters; }) {
    return TArgument(fallback.characters);
  } else {
    return TArgument(fallback);
  }
}

template <ReadableArgument TArgument, auto TDefault>
class DefaultArgument {
 public:
  explicit DefaultArgument(TArgument value) : value_(std::move(value)) {}

  [[nodiscard]] const TArgument &value() const {
    return value_;
  }

 private:
  TArgument value_;
};

template <ReadableArgument TArgument, auto TDefault>
struct ArgumentReader<DefaultArgument<TArgument, TDefault>> {
  static DefaultArgument<TArgument, TDefault> read(jsi::Runtime &rt, const jsi::Value &value) {
    if (value.isUndefined()) {
      return DefaultArgument<TArgument, TDefault>(makeDefaultArgument<TArgument>(TDefault));
    }
    return DefaultArgument<TArgument, TDefault>(ArgumentReader<TArgument>::read(rt, value));
  }
};

template <typename TParameter>
using StoredParameter =
    std::conditional_t<std::is_same_v<TParameter, const jsi::Value &>, TParameter, std::remove_cvref_t<TParameter>>;

template <typename... TParameters, size_t... TIndices>
std::tuple<StoredParameter<TParameters>...>
readArgumentsAt(jsi::Runtime &rt, const jsi::Value *args, std::index_sequence<TIndices...>) {
  return std::tuple<StoredParameter<TParameters>...>{
      ArgumentReader<StoredParameter<TParameters>>::read(rt, args[TIndices])...};
}

template <typename... TParameters>
  requires(ReadableArgument<StoredParameter<TParameters>> && ...)
std::tuple<StoredParameter<TParameters>...> readArguments(jsi::Runtime &rt, const jsi::Value *args, size_t count) {
  constexpr auto parameterCount = sizeof...(TParameters);
  if (count >= parameterCount) [[likely]] {
    return readArgumentsAt<TParameters...>(rt, args, std::make_index_sequence<parameterCount>());
  }
  static const jsi::Value undefined;
  std::array<const jsi::Value *, parameterCount> padded{};
  for (size_t index = 0; index < parameterCount; index++) {
    padded[index] = index < count ? &args[index] : &undefined;
  }
  [[maybe_unused]] size_t index = 0;
  return std::tuple<StoredParameter<TParameters>...>{
      ArgumentReader<StoredParameter<TParameters>>::read(rt, *padded[index++])...};
}

template <typename TResult, bool TPassRuntime, typename TFun, typename TArguments>
jsi::Value callWithArguments(jsi::Runtime &rt, const TFun &func, TArguments &&arguments) {
  const auto call = [&](auto &&...values) -> TResult {
    if constexpr (TPassRuntime) {
      return func(rt, std::forward<decltype(values)>(values)...);
    } else {
      return func(std::forward<decltype(values)>(values)...);
    }
  };
  if constexpr (std::is_void_v<TResult>) {
    std::apply(call, std::forward<TArguments>(arguments));
    return jsi::Value::undefined();
  } else {
    return jsi::Value(std::apply(call, std::forward<TArguments>(arguments)));
  }
}

inline void
setHostFunction(jsi::Runtime &rt, jsi::Object &obj, const char *name, unsigned int length, jsi::HostFunctionType body) {
  obj.setProperty(
      rt,
      name,
      jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), length, std::move(body)));
}

template <typename TFun, typename TClass, typename TResult, typename... TParameters>
  requires(ReadableArgument<StoredParameter<TParameters>> && ...)
void addTypedMethod(
    jsi::Runtime &rt,
    jsi::Object &obj,
    const char *name,
    TFun &&func,
    TResult (TClass::*)(jsi::Runtime &, TParameters...) const) {
  setHostFunction(
      rt,
      obj,
      name,
      sizeof...(TParameters),
      [func = std::forward<TFun>(func)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
        auto arguments = readArguments<TParameters...>(rt, args, count);
        return callWithArguments<TResult, true>(rt, func, std::move(arguments));
      });
}

template <typename TFun, typename TClass, typename TResult, typename... TParameters>
  requires(ReadableArgument<StoredParameter<TParameters>> && ...)
void addTypedMethod(
    jsi::Runtime &rt,
    jsi::Object &obj,
    const char *name,
    TFun &&func,
    TResult (TClass::*)(TParameters...) const) {
  setHostFunction(
      rt,
      obj,
      name,
      sizeof...(TParameters),
      [func = std::forward<TFun>(func)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
        auto arguments = readArguments<TParameters...>(rt, args, count);
        return callWithArguments<TResult, false>(rt, func, std::move(arguments));
      });
}

template <typename TFun>
void addMethod(jsi::Runtime &rt, jsi::Object &obj, const char *name, TFun &&func) {
  addTypedMethod(rt, obj, name, std::forward<TFun>(func), &std::remove_cvref_t<TFun>::operator());
}

template <size_t TIndex, size_t TLength>
  requires(TIndex < TLength)
constexpr const jsi::Value &at(const jsi::Value (&args)[TLength]) noexcept {
  return args[TIndex];
}

template <size_t TLength, typename TFun>
  requires(TLength > 0) &&
    std::is_invocable_v<TFun &&, jsi::Runtime &, const jsi::Value &, const jsi::Value (&)[TLength]>
void addMethod(jsi::Runtime &rt, jsi::Object &obj, const char *name, TFun &&func) {
  obj.setProperty(
      rt,
      name,
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, name),
          TLength,
          [func = std::forward<TFun>(func)](
              jsi::Runtime &rt, const jsi::Value &thisVal, const jsi::Value *args, size_t count) mutable -> jsi::Value {
            using TReturn =
                std::invoke_result_t<TFun &, jsi::Runtime &, const jsi::Value &, const jsi::Value(&)[TLength]>;
            auto invoke = [&](const jsi::Value(&typed)[TLength]) -> jsi::Value {
              if constexpr (std::is_void_v<TReturn>) {
                func(rt, thisVal, typed);
                return jsi::Value::undefined();
              } else {
                return func(rt, thisVal, typed);
              }
            };
            if (count < TLength) {
              jsi::Value padded[TLength];
              for (size_t i = 0; i < count; ++i) {
                padded[i] = jsi::Value(rt, args[i]);
              }
              return invoke(padded);
            }
            return invoke(*reinterpret_cast<const jsi::Value(*)[TLength]>(args));
          }));
}

template <size_t TLength, typename TFun>
  requires(TLength == 0) && std::is_invocable_v<TFun &&, jsi::Runtime &, const jsi::Value &>
void addMethod(jsi::Runtime &rt, jsi::Object &obj, const char *name, TFun &&func) {
  obj.setProperty(
      rt,
      name,
      jsi::Function::createFromHostFunction(
          rt,
          jsi::PropNameID::forAscii(rt, name),
          0,
          [func = std::forward<TFun>(func)](
              jsi::Runtime &rt, const jsi::Value &thisVal, const jsi::Value *, size_t) mutable -> jsi::Value {
            using TReturn = std::invoke_result_t<TFun &, jsi::Runtime &, const jsi::Value &>;
            if constexpr (std::is_void_v<TReturn>) {
              func(rt, thisVal);
              return jsi::Value::undefined();
            } else {
              return func(rt, thisVal);
            }
          }));
}

class MethodRegistrar {
 public:
  MethodRegistrar(jsi::Runtime &rt, jsi::Object &obj) : rt_(rt), obj_(obj) {}

  template <typename TFun>
  void addMethod(const char *name, TFun &&func) {
    jsi_utils::addMethod(rt_, obj_, name, std::forward<TFun>(func));
  }

  template <size_t TLength, typename TFun>
  void addMethod(const char *name, TFun &&func) {
    jsi_utils::addMethod<TLength>(rt_, obj_, name, std::forward<TFun>(func));
  }

 private:
  jsi::Runtime &rt_;
  jsi::Object &obj_;
};

} // namespace worklets::jsi_utils
