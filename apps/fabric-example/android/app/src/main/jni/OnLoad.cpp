#include <DefaultComponentsRegistry.h>
#include <DefaultTurboModuleManagerDelegate.h>
#include <FBReactNativeSpec.h>
#include <React/ComponentRegistry.h>
#include <RuntimeTestContentOriginView.h>
#include <RuntimeTestObserverSpec.h>
#include <autolinking.h>
#include <fbjni/fbjni.h>

namespace facebook::react {

void registerComponents(std::shared_ptr<const ComponentDescriptorProviderRegistry> registry) {
  registry->add(concreteComponentDescriptorProvider<RuntimeTestContentOriginViewComponentDescriptor>());
  autolinking_registerProviders(registry);
}

std::shared_ptr<TurboModule> cxxModuleProvider(const std::string &name, const std::shared_ptr<CallInvoker> &jsInvoker) {
  return autolinking_cxxModuleProvider(name, jsInvoker);
}

std::shared_ptr<TurboModule> javaModuleProvider(const std::string &name, const JavaTurboModule::InitParams &params) {
  if (auto module = RuntimeTestObserverSpec_ModuleProvider(name, params)) {
    return module;
  }
  if (auto module = FBReactNativeSpec_ModuleProvider(name, params)) {
    return module;
  }
  return autolinking_ModuleProvider(name, params);
}

} // namespace facebook::react

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *vm, void *) {
  return facebook::jni::initialize(vm, [] {
    facebook::react::DefaultTurboModuleManagerDelegate::cxxModuleProvider = &facebook::react::cxxModuleProvider;
    facebook::react::DefaultTurboModuleManagerDelegate::javaModuleProvider = &facebook::react::javaModuleProvider;
    facebook::react::DefaultComponentsRegistry::registerComponentDescriptorsFromEntryPoint =
        &facebook::react::registerComponents;
  });
}
