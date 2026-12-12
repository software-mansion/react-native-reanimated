#pragma once

#include <jsi/jsi.h>
#include <reanimated/Compat/ReactNativeDebug.h>
#include <reanimated/Compat/WorkletsApi.h>

#include <array>
#include <concepts>
#include <memory>
#include <string>
#include <tuple>
#include <type_traits>
#include <utility>

using namespace facebook;

namespace reanimated::jsi_utils {

// `get` functions take a pointer to `jsi::Value` and
// call an appropriate method to cast to the native type
template <typename T>
inline T get(jsi::Runtime &rt, const jsi::Value *value);

template <>
inline double get<double>(jsi::Runtime &, const jsi::Value *value) {
  return value->asNumber();
}

template <>
inline int get<int>(jsi::Runtime &, const jsi::Value *value) {
  return value->asNumber();
}

template <>
inline bool get<bool>(jsi::Runtime &, const jsi::Value *value) {
  if (!value->isBool()) {
    throw jsi::JSINativeException("[Reanimated] Expected a boolean.");
  }
  return value->getBool();
}

template <>
inline jsi::Object get<jsi::Object>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->asObject(rt);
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
template <typename... TArgs>
inline std::enable_if_t<(sizeof...(TArgs) == 0), std::tuple<>> convertArgs(jsi::Runtime &, const jsi::Value *) {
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
getArgsForFunction(const std::function<Ret(Args...)> &, jsi::Runtime &rt, const jsi::Value *args, const size_t count) {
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
jsi::HostFunctionType createHostFunction(const std::function<std::string(Args...)> &function) {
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

jsi::Object optimizedFromHostObject(jsi::Runtime &rt, std::shared_ptr<jsi::HostObject> &&hostObject);

template <typename TNative>
TNative read(jsi::Runtime &rt, const jsi::Value *value) = delete;

template <>
inline double read<double>(jsi::Runtime &, const jsi::Value *value) {
  return value->getNumber();
}

template <>
inline int read<int>(jsi::Runtime &, const jsi::Value *value) {
  return value->getNumber();
}

template <>
inline bool read<bool>(jsi::Runtime &, const jsi::Value *value) {
  return value->getBool();
}

template <>
inline jsi::Object read<jsi::Object>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getObject(rt);
}

template <>
inline std::string read<std::string>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getString(rt).utf8(rt);
}

template <>
inline jsi::Array read<jsi::Array>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getObject(rt).getArray(rt);
}

template <>
inline jsi::Function read<jsi::Function>(jsi::Runtime &rt, const jsi::Value *value) {
  return value->getObject(rt).getFunction(rt);
}

template <>
inline jsi::Value const &read<jsi::Value const &>(jsi::Runtime &, const jsi::Value *value) {
  return *value;
}

struct SerializableWorkletArgument {
  std::shared_ptr<worklets::Serializable> serializable;
};

template <>
inline SerializableWorkletArgument read<SerializableWorkletArgument>(jsi::Runtime &rt, const jsi::Value *value) {
  return SerializableWorkletArgument{worklets::extractSerializable(
      rt, *value, "[Reanimated] Expected a worklet.", worklets::Serializable::ValueType::WorkletType)};
}

template <typename TNative>
concept ConvertibleFromJsiValue = requires(jsi::Runtime &rt, const jsi::Value *value) {
  { read<TNative>(rt, value) } -> std::same_as<TNative>;
};

template <typename TParameter>
using StoredParameter =
    std::conditional_t<std::is_same_v<TParameter, const jsi::Value &>, TParameter, std::remove_cvref_t<TParameter>>;

template <typename... TParameters, size_t... TIndices>
std::tuple<StoredParameter<TParameters>...>
readArgumentsAt(jsi::Runtime &rt, const jsi::Value *args, std::index_sequence<TIndices...>) {
  return std::tuple<StoredParameter<TParameters>...>{read<StoredParameter<TParameters>>(rt, &args[TIndices])...};
}

template <typename... TParameters>
  requires(ConvertibleFromJsiValue<StoredParameter<TParameters>> && ...)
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
  return std::tuple<StoredParameter<TParameters>...>{read<StoredParameter<TParameters>>(rt, padded[index++])...};
}

template <typename TResult, typename TFun, typename TModule, typename TArguments>
jsi::Value callWithArguments(jsi::Runtime &rt, const TFun &func, TModule &module, TArguments &&arguments) {
  const auto call = [&](auto &&...values) -> TResult {
    return func(rt, module, std::forward<decltype(values)>(values)...);
  };
  if constexpr (std::is_void_v<TResult>) {
    std::apply(call, std::forward<TArguments>(arguments));
    return jsi::Value::undefined();
  } else {
    return jsi::Value(std::apply(call, std::forward<TArguments>(arguments)));
  }
}

template <typename TResult, typename TFun, typename TArguments>
jsi::Value callWithArguments(jsi::Runtime &rt, const TFun &func, TArguments &&arguments) {
  const auto call = [&](auto &&...values) -> TResult {
    return func(rt, std::forward<decltype(values)>(values)...);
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

template <typename TResult>
jsi::Value resultForDeadModule() {
  if constexpr (std::is_void_v<TResult>) {
    return jsi::Value::undefined();
  } else {
    return jsi::Value(TResult{});
  }
}

template <typename TModule, typename TFun, typename TClass, typename TResult, typename... TParameters>
  requires(ConvertibleFromJsiValue<StoredParameter<TParameters>> && ...)
void addTypedModuleMethod(
    jsi::Runtime &rt,
    jsi::Object &obj,
    const char *name,
    std::weak_ptr<TModule> weakModule,
    TFun &&func,
    TResult (TClass::*)(jsi::Runtime &, TModule &, TParameters...) const) {
  setHostFunction(
      rt,
      obj,
      name,
      sizeof...(TParameters),
      [weakModule = std::move(weakModule), func = std::forward<TFun>(func)](
          jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
        const auto strongModule = weakModule.lock();
        if (!strongModule) {
          return resultForDeadModule<TResult>();
        }
        return callWithArguments<TResult>(rt, func, *strongModule, readArguments<TParameters...>(rt, args, count));
      });
}

template <typename TFun, typename TClass, typename TResult, typename... TParameters>
  requires(ConvertibleFromJsiValue<StoredParameter<TParameters>> && ...)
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
        return callWithArguments<TResult>(rt, func, readArguments<TParameters...>(rt, args, count));
      });
}

template <typename TFun>
void addMethod(jsi::Runtime &rt, jsi::Object &obj, const char *name, TFun &&func) {
  addTypedMethod(rt, obj, name, std::forward<TFun>(func), &std::remove_cvref_t<TFun>::operator());
}

template <typename TModule, typename TFun>
void addMethod(jsi::Runtime &rt, jsi::Object &obj, const char *name, std::weak_ptr<TModule> weakModule, TFun &&func) {
  addTypedModuleMethod(
      rt, obj, name, std::move(weakModule), std::forward<TFun>(func), &std::remove_cvref_t<TFun>::operator());
}

template <typename TMember, typename TModule>
struct TakesModule : std::false_type {};

template <typename TClass, typename TResult, typename TModule, typename... TParameters>
struct TakesModule<TResult (TClass::*)(jsi::Runtime &, TModule &, TParameters...) const, TModule> : std::true_type {};

template <typename TModule>
class MethodRegistrar {
 public:
  MethodRegistrar(jsi::Runtime &rt, jsi::Object &obj, std::weak_ptr<TModule> module)
      : rt_(rt), obj_(obj), module_(std::move(module)) {}

  template <typename TFun>
  void addMethod(const char *name, TFun &&func) {
    if constexpr (TakesModule<decltype(&std::remove_cvref_t<TFun>::operator()), TModule>::value) {
      jsi_utils::addMethod(rt_, obj_, name, module_, std::forward<TFun>(func));
    } else {
      jsi_utils::addMethod(rt_, obj_, name, std::forward<TFun>(func));
    }
  }

 private:
  jsi::Runtime &rt_;
  jsi::Object &obj_;
  std::weak_ptr<TModule> module_;
};

} // namespace reanimated::jsi_utils
