require "json"
require_relative './scripts/worklets_utils'

package = JSON.parse(File.read(File.join(__dir__, "package.json")))
worklets_config = WorkletsUtils.find_config()
WorkletsUtils.assert_minimal_react_native_version(worklets_config)

ios_min_version = min_ios_version_supported
macos_min_version = defined?(min_macos_version_supported) ? min_macos_version_supported : '10.14'

# Directory in which data for further processing for clangd will be stored.
compilation_metadata_dir = "CompilationDatabase"
# We want generate the metadata only within the monorepo of Reanimated.
compilation_metadata_generation_flag = worklets_config[:is_reanimated_example_app] ? "-gen-cdb-fragment-path #{compilation_metadata_dir}" : ''


feature_flags = worklets_config[:feature_flags_flag]
diagnostics_path = File.join(__dir__, 'apple/worklets/apple/Diagnostics.h')
if worklets_config[:is_reanimated_example_app] && !File.exist?(diagnostics_path)
  raise '[Worklets] IS_REANIMATED_EXAMPLE_APP is only supported by the repository example apps.'
end
example_flag = worklets_config[:is_reanimated_example_app] ? '-DIS_REANIMATED_EXAMPLE_APP' : ''
version_flag = "-DWORKLETS_VERSION=#{package['version']}"
worklets_profiling_flag = ENV['IS_WORKLETS_PROFILING'] ? '-DWORKLETS_PROFILING' : ''
hermes_v1_flag = ENV['RCT_HERMES_V1_ENABLED'] == '1' ? '-DHERMES_V1_ENABLED' : ''
deprecation_flag = worklets_config[:is_reanimated_example_app] ? '-Werror=deprecated-declarations' : ''

# React Native doesn't expose these flags, but not having them
# can lead to runtime errors due to ABI mismatches.
# There's also
#   HERMESVM_PROFILER_OPCODE
#   HERMESVM_PROFILER_BB
# which shouldn't be defined in standard setups.
hermes_debug_hidden_flags = 'HERMES_ENABLE_DEBUGGER=1'

Pod::Spec.new do |s|
  s.name         = "RNWorklets"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = "https://github.com/software-mansion/react-native-reanimated"
  s.license      = package["license"]
  s.authors      = { "author" => "author@domain.com" }
  s.platforms    = { :ios => ios_min_version, :tvos => ios_min_version, :osx => macos_min_version, :visionos => "1.0" }
  s.source       = { :git => "https://github.com/software-mansion/react-native-reanimated.git", :tag => "#{s.version}" }

  s.header_dir = "worklets"
  s.resource_bundles = { 'RNWorklets_privacy' => 'apple/PrivacyInfo.xcprivacy' }

  s.subspec "common" do |ss|
    ss.source_files = "Common/cpp/worklets/**/*.{cpp,h}"
    ss.public_header_files = "Common/cpp/worklets/**/*.h"
    ss.header_mappings_dir = "Common/cpp/worklets"
  end

  s.subspec "apple" do |ss|
    ss.source_files = "apple/worklets/**/*.{mm,h,m}"
    ss.public_header_files = "apple/worklets/**/*.h"
    ss.header_mappings_dir = "apple/worklets"
  end

  # Use install_modules_dependencies helper to install the dependencies.
  # See https://github.com/facebook/react-native/blob/c925872e72d2422be46670777bfa2111e13c9e4c/packages/react-native/scripts/cocoapods/new_architecture.rb#L71.
  install_modules_dependencies(s)

  s.dependency 'React-jsi'
  s.dependency 'React-hermes'
  s.pod_target_xcconfig = {
    "USE_HEADERMAP" => "YES",
    "DEFINES_MODULE" => "YES",
    "HEADER_SEARCH_PATHS" => [
      '"$(PODS_TARGET_SRCROOT)/ReactCommon"',
      '"$(PODS_TARGET_SRCROOT)"',
      '"$(PODS_ROOT)/RCT-Folly"',
      '"$(PODS_ROOT)/boost"',
      '"$(PODS_ROOT)/boost-for-react-native"',
      '"$(PODS_ROOT)/DoubleConversion"',
      '"$(PODS_ROOT)/Headers/Private/React-Core"',
      '"$(PODS_ROOT)/Headers/Private/Yoga"',
      '"$(PODS_CONFIGURATION_BUILD_DIR)/React-utils/React_utils.framework/Headers/react/utils/platform/ios"',
    ].join(' '),
    "FRAMEWORK_SEARCH_PATHS" => '"${PODS_CONFIGURATION_BUILD_DIR}/React-hermes"',
    "CLANG_CXX_LANGUAGE_STANDARD" => "c++20",
    "GCC_PREPROCESSOR_DEFINITIONS[config=*Debug*]" => "$(inherited) RN_ALLOW_FRAMEWORKS=1 #{hermes_debug_hidden_flags}",
    "GCC_PREPROCESSOR_DEFINITIONS[config=*Release*]" => "$(inherited) RN_ALLOW_FRAMEWORKS=1",
    "OTHER_CFLAGS" => "$(inherited) #{example_flag} #{feature_flags} #{version_flag} #{compilation_metadata_generation_flag} #{worklets_profiling_flag} #{hermes_v1_flag}",
  }
  s.compiler_flags = "#{deprecation_flag} " \
    '-DWORKLETS_STABLE_API_TARGET=\"0.14.0\"'
  s.xcconfig = {
    "HEADER_SEARCH_PATHS" => [
      '"$(PODS_ROOT)/boost"',
      '"$(PODS_ROOT)/boost-for-react-native"',
      '"$(PODS_ROOT)/glog"',
      '"$(PODS_ROOT)/RCT-Folly"',
      '"$(PODS_ROOT)/Headers/Public/React-hermes"',
      '"$(PODS_ROOT)/Headers/Public/hermes-engine"',
      # for static frameworks
      "\"$(PODS_ROOT)/#{worklets_config[:react_native_common_dir]}\"",
      "\"$(PODS_ROOT)/#{worklets_config[:react_native_common_dir]}/jsitooling\"",
    ].join(' '),
  }
  
end
