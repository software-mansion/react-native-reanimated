package com.swmansion.reanimated

import com.facebook.react.uimanager.events.Event
import java.util.concurrent.ConcurrentHashMap

// registerEventHandler's emitter tag for a handler of every view.
internal const val EVERY_VIEW = -1

// Emitter tags by every name React Native dispatches an event under, so the hook needs no JNI call or name resolution.
// Each array is replaced, never changed, so a reader on any thread sees a whole one.
internal typealias EventsWaitedFor = ConcurrentHashMap<String, IntArray>

internal fun EventsWaitedFor.setWaitedFor(
    eventName: String,
    emitterReactTag: Int,
    isWaitedFor: Boolean,
) {
    for (dispatchedEventName in dispatchedEventNames(eventName)) {
        compute(dispatchedEventName) { _, emitterTags ->
            val otherEmitterTags = emitterTags?.filter { it != emitterReactTag }.orEmpty()
            val waitingEmitterTags = if (isWaitedFor) otherEmitterTags + emitterReactTag else otherEmitterTags
            waitingEmitterTags.takeIf { it.isNotEmpty() }?.toIntArray()
        }
    }
}

// Inline on a bare map: until ART compiles the app's code, every call and field read costs the hook a lookup per event.
@Suppress("NOTHING_TO_INLINE")
internal inline fun EventsWaitedFor.isWaitedFor(event: Event<*>): Boolean {
    val emitterTags = this[event.eventName] ?: return false
    val viewTag = event.viewTag
    for (emitterTag in emitterTags) {
        if (emitterTag == EVERY_VIEW || emitterTag == viewTag) {
            return true
        }
    }
    return false
}
