package com.swmansion.reanimated

import com.facebook.react.uimanager.events.Event
import java.util.Arrays
import java.util.concurrent.ConcurrentHashMap

// registerEventHandler's emitter tag for a handler of every view.
private const val EVERY_VIEW = -1

// The event hook asks this copy of the C++ registry, keyed by the names React Native dispatches events under, so it
// neither crosses JNI nor resolves a name.
internal class EventsWaitedFor {
    // Each array of sorted emitter tags is replaced, never changed, so a reader on any thread sees a whole one.
    private val emitterTagsByDispatchedEventName = ConcurrentHashMap<String, IntArray>()

    fun set(
        eventName: String,
        emitterReactTag: Int,
        isWaitedFor: Boolean,
    ) {
        for (dispatchedEventName in dispatchedEventNames(eventName)) {
            emitterTagsByDispatchedEventName.compute(dispatchedEventName) { _, emitterTags ->
                val tags = emitterTags ?: IntArray(0)
                val index = Arrays.binarySearch(tags, emitterReactTag)
                when {
                    isWaitedFor && index < 0 -> (tags + emitterReactTag).apply { sort() }
                    !isWaitedFor && index >= 0 ->
                        (tags.copyOfRange(0, index) + tags.copyOfRange(index + 1, tags.size)).takeIf { it.isNotEmpty() }
                    else -> emitterTags
                }
            }
        }
    }

    fun isWaitedFor(event: Event<*>): Boolean {
        val emitterTags = emitterTagsByDispatchedEventName[event.eventName] ?: return false
        return Arrays.binarySearch(emitterTags, EVERY_VIEW) >= 0 || Arrays.binarySearch(emitterTags, event.viewTag) >= 0
    }
}
