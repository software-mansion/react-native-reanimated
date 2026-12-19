package com.swmansion.reanimated

import com.facebook.react.uimanager.events.Event
import java.util.concurrent.ConcurrentHashMap

// registerEventHandler's emitter tag for a handler of every view.
internal const val EVERY_VIEW = -1

// Emitter tags by every name React Native dispatches an event under, so the hook needs no JNI call or name resolution.
// Each array is sorted, and replaced rather than changed, so a reader on any thread sees a whole one.
internal typealias EventsWaitedFor = ConcurrentHashMap<String, IntArray>

internal fun EventsWaitedFor.setWaitedFor(
    eventName: String,
    emitterReactTag: Int,
    isWaitedFor: Boolean,
) {
    for (dispatchedEventName in dispatchedEventNames(eventName)) {
        compute(dispatchedEventName) { _, emitterTags ->
            val otherEmitterTags = emitterTags?.without(emitterReactTag) ?: intArrayOf()
            if (isWaitedFor) {
                (otherEmitterTags + emitterReactTag).apply { sort() }
            } else {
                otherEmitterTags.takeIf { it.isNotEmpty() }
            }
        }
    }
}

private fun IntArray.without(element: Int): IntArray {
    val index = indexOf(element)
    return if (index < 0) this else copyOfRange(0, index) + copyOfRange(index + 1, size)
}

// Inline, on a bare map and with the search written out: until ART compiles the app's code, every call and field read
// costs the hook a lookup per event.
@Suppress("NOTHING_TO_INLINE")
internal inline fun EventsWaitedFor.isWaitedFor(event: Event<*>): Boolean {
    val emitterTags = this[event.eventName] ?: return false
    // View tags are positive, so a handler of every view sorts first.
    if (emitterTags[0] == EVERY_VIEW) {
        return true
    }
    val viewTag = event.viewTag
    var low = 0
    var high = emitterTags.size - 1
    while (low <= high) {
        val middle = (low + high) ushr 1
        val emitterTag = emitterTags[middle]
        when {
            emitterTag < viewTag -> low = middle + 1
            emitterTag > viewTag -> high = middle - 1
            else -> return true
        }
    }
    return false
}
