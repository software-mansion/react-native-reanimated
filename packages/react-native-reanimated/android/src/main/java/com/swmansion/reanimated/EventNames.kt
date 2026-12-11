package com.swmansion.reanimated

internal fun resolveCustomEventName(eventName: String): String =
    if (eventName.startsWith("top")) {
        "on" + eventName.substring(3)
    } else {
        eventName
    }

// Every name React Native can dispatch an event under that resolveCustomEventName turns into this one.
internal fun dispatchedEventNames(eventName: String): List<String> =
    listOf(eventName, "top" + eventName.removePrefix("on")).filter { resolveCustomEventName(it) == eventName }
