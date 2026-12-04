package com.swmansion.reanimated.nativeProxy

import com.facebook.jni.HybridData
import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event
import com.swmansion.reanimated.forEachPayload

@DoNotStrip
class EventHandler {
    @field:DoNotStrip
    private val mHybridData: HybridData

    internal var nativeCallGuard: (() -> Unit) -> Unit = { it() }

    @DoNotStrip
    private constructor(hybridData: HybridData) {
        mHybridData = hybridData
    }

    internal fun handle(
        event: Event<*>,
        resolvedEventName: String,
    ) {
        event.forEachPayload { targetTag, payload ->
            handle(resolvedEventName, targetTag, payload, isInsideEventDispatch = true)
        }
    }

    internal fun handle(
        resolvedEventName: String,
        targetTag: Int,
        params: WritableMap?,
        isInsideEventDispatch: Boolean,
    ) {
        nativeCallGuard { receiveEvent(resolvedEventName, targetTag, params, isInsideEventDispatch) }
    }

    external fun receiveEvent(
        eventName: String,
        emitterReactTag: Int,
        event: WritableMap?,
        isInsideEventDispatch: Boolean,
    )
}
