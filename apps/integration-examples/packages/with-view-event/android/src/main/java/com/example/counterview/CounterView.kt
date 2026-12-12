package com.example.counterview

import android.view.View
import com.facebook.react.bridge.Arguments
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event

class CounterView(
    private val reactContext: ThemedReactContext,
) : View(reactContext) {
    private var count = 0
    private val tick =
        object : Runnable {
            override fun run() {
                emitCount()
                postDelayed(this, 16)
            }
        }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        post(tick)
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(tick)
        super.onDetachedFromWindow()
    }

    private fun emitCount() {
        count += 1
        UIManagerHelper
            .getEventDispatcherForReactTag(reactContext, id)
            ?.dispatchEvent(CountEvent(UIManagerHelper.getSurfaceId(reactContext), id, count))
    }

    private class CountEvent(
        surfaceId: Int,
        viewId: Int,
        private val count: Int,
    ) : Event<CountEvent>(surfaceId, viewId) {
        override fun getEventName() = "onCount"

        override fun getEventData() = Arguments.createMap().apply { putInt("count", count) }
    }
}
