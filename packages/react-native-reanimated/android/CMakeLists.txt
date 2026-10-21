project(Reanimated)
cmake_minimum_required(VERSION 3.16)

set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

set(CMAKE_CXX_STANDARD 20)

# default CMAKE_CXX_FLAGS: "-g -DANDROID -fdata-sections -ffunction-sections
# -funwind-tables -fstack-protector-strong -no-canonical-prefixes
# -D_FORTIFY_SOURCE=2 -Wformat -Werror=format-security -fstack-protector-all"
include("${REACT_NATIVE_DIR}/ReactAndroid/cmake-utils/folly-flags.cmake")
add_compile_options(${folly_FLAGS})

string(APPEND CMAKE_CXX_FLAGS " -DREANIMATED_VERSION=${REANIMATED_VERSION}\
    -DREANIMATED_FEATURE_FLAGS=\"${REANIMATED_FEATURE_FLAGS}\"")
string(APPEND CMAKE_CXX_FLAGS " -fno-omit-frame-pointer -fstack-protector-all")
# flags to optimize the binary size
string(APPEND CMAKE_CXX_FLAGS " -fvisibility=hidden")

if(${REANIMATED_PROFILING})
  string(APPEND CMAKE_CXX_FLAGS " -DREANIMATED_PROFILING")
endif()

if(${REANIMATED_RUNTIME_TEST_HOOKS})
  string(APPEND CMAKE_CXX_FLAGS " -DREANIMATED_RUNTIME_TEST_HOOKS")
endif()

if(${IS_REANIMATED_EXAMPLE_APP})
  string(APPEND CMAKE_CXX_FLAGS " -DIS_REANIMATED_EXAMPLE_APP -Wpedantic\
    -Werror=deprecated-declarations")
endif()

if(NOT ${CMAKE_BUILD_TYPE} MATCHES "Debug")
  string(APPEND CMAKE_CXX_FLAGS " -DNDEBUG")
  string(APPEND CMAKE_CXX_FLAGS " -flto=thin")
endif()

set(BUILD_DIR "${CMAKE_SOURCE_DIR}/build")
set(ANDROID_CPP_DIR "${CMAKE_SOURCE_DIR}/src/main/cpp")
set(COMMON_CPP_DIR "${CMAKE_SOURCE_DIR}/../Common/cpp")
set(NATIVEVIEW_DIR "${CMAKE_SOURCE_DIR}/../Common/NativeView")
set(PACKAGE_ROOT_DIR "${CMAKE_SOURCE_DIR}/..")
if(DEFINED REANIMATED_CODEGEN_DIR)
  set(CODEGEN_OUTPUT_DIR "${REANIMATED_CODEGEN_DIR}")
else()
  set(CODEGEN_OUTPUT_DIR "${BUILD_DIR}/generated/source/codegen/jni")
endif()

file(GLOB_RECURSE REANIMATED_COMMON_CPP_SOURCES CONFIGURE_DEPENDS
     "${COMMON_CPP_DIR}/reanimated/*.cpp")
file(GLOB_RECURSE REANIMATED_ANDROID_CPP_SOURCES CONFIGURE_DEPENDS
     "${ANDROID_CPP_DIR}/reanimated/*.cpp")
file(GLOB_RECURSE REANIMATED_NATIVEVIEW_CPP_SOURCES CONFIGURE_DEPENDS
     "${NATIVEVIEW_DIR}/react/renderer/components/rnreanimated/*.cpp")

find_package(fbjni REQUIRED CONFIG)
find_package(ReactAndroid REQUIRED CONFIG)
find_package(react-native-worklets REQUIRED CONFIG)

add_library(
  reanimated SHARED
  ${REANIMATED_COMMON_CPP_SOURCES} ${REANIMATED_ANDROID_CPP_SOURCES}
  ${REANIMATED_NATIVEVIEW_CPP_SOURCES})

include("${CMAKE_SOURCE_DIR}/cmake/pch-ccache.cmake")
pch_ccache_precompile_headers(reanimated "${ANDROID_CPP_DIR}/ReanimatedPCH.h")

# Stop Clang from embedding a build timestamp in the .pch. Without this the PCH
# is non-reproducible across builds, so ccache can't reuse it and translation
# units reject a restored PCH as "modified since built".
target_compile_options(
  reanimated PRIVATE "$<$<COMPILE_LANGUAGE:CXX>:-Xclang;-fno-pch-timestamp>")

include("${REACT_NATIVE_DIR}/ReactCommon/cmake-utils/react-native-flags.cmake")
target_compile_reactnative_options(reanimated PUBLIC)
# Acknowledge framework-tier APIs when the app opts into RN_STRICT_API.
target_compile_definitions(reanimated PRIVATE RN_ALLOW_FRAMEWORKS)
target_compile_definitions(reanimated
                           PRIVATE "WORKLETS_STABLE_API_TARGET=\"0.14.0\"")

target_include_directories(
  reanimated
  PRIVATE
    "${COMMON_CPP_DIR}"
    "${ANDROID_CPP_DIR}"
    "${PACKAGE_ROOT_DIR}"
    "${CODEGEN_OUTPUT_DIR}"
    "${REACT_NATIVE_DIR}/ReactCommon"
    "${REACT_NATIVE_DIR}/ReactCommon/yoga"
    "${REACT_NATIVE_DIR}/ReactAndroid/src/main/jni/react/turbomodule"
    "${REACT_NATIVE_DIR}/ReactCommon/callinvoker"
    "${REACT_NATIVE_DIR}/ReactCommon/runtimeexecutor"
    "${REACT_NATIVE_DIR}/ReactCommon/jsiexecutor"
    "${REACT_NATIVE_DIR}/ReactCommon/react/renderer/graphics/platform/android"
    "${REACT_NATIVE_DIR}/ReactCommon/react/renderer/components/text/platform/android"
)

set_target_properties(reanimated PROPERTIES LINKER_LANGUAGE CXX)

if(${CMAKE_BUILD_TYPE} MATCHES "Debug")
  set(BUILD_TYPE "debug")
else()
  set(BUILD_TYPE "release")
endif()

set_target_properties(reanimated PROPERTIES LINKER_LANGUAGE CXX)
# remove dead code sections
set_target_properties(reanimated PROPERTIES LINK_FLAGS "-Wl,--gc-sections")

# fold identical functions
if(NOT ${CMAKE_BUILD_TYPE} MATCHES "Debug")
  set_property(
    TARGET reanimated
    APPEND_STRING
    PROPERTY LINK_FLAGS ",--icf=safe")
endif()

target_link_libraries(
  reanimated
  log
  ReactAndroid::reactnative
  ReactAndroid::jsi
  fbjni::fbjni
  android
  react-native-worklets::worklets)
