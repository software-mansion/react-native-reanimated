-keep class com.swmansion.worklets.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }
-keep class com.facebook.react.fabric.** { *; }
-keepclassmembers class com.facebook.react.runtime.BridgelessReactContext {
    public *** getDevSupportManager();
}
