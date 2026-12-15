package com.swmansion.reanimated.layoutAnimations

import android.view.View
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.fabric.FabricUIManager
import com.facebook.react.uimanager.IllegalViewOperationException

internal class SubviewClippingGuard(
    private val context: ReactApplicationContext,
    private val fabricUIManager: FabricUIManager,
    private val setExcluded: (View, Boolean) -> Unit,
) {
    private val exclusions = ClippingExclusions(::afterBatchQueued, ::release)

    // Only the UI thread can read or change these maps.
    private val excludedViews = HashMap<Int, HashMap<Int, View>>()
    private val mounting = HashMap<Int, HashSet<Int>>()
    private var dispatching = false

    fun updateClippingExclusions(
        surfaceId: Int,
        tags: IntArray?,
    ) {
        if (tags != null) {
            exclusions.update(surfaceId, tags)
            return
        }
        exclusions.removeSurface(surfaceId)
        UiThreadUtil.runOnUiThread {
            mounting.remove(surfaceId)
            excludedViews.remove(surfaceId)?.forEach { (tag, view) -> clear(tag, view) }
        }
    }

    private fun afterBatchQueued(queued: Runnable) {
        // Fabric queues the batch after the pull. A dispatch already in progress has its own list of items.
        if (UiThreadUtil.isOnUiThread()) {
            UiThreadUtil.runOnUiThread(queued)
        } else {
            context.runOnJSQueueThread { UiThreadUtil.runOnUiThread(queued) }
        }
    }

    fun beginMount() {
        dispatching = true
        applyExclusions()
    }

    fun onBatchScheduled() {
        if (UiThreadUtil.isOnUiThread() && dispatching) applyExclusions()
    }

    private fun applyExclusions() {
        for ((surfaceId, tags) in exclusions.takeAdditions()) {
            mounting.getOrPut(surfaceId) { HashSet() }.addAll(tags)
            val views = excludedViews.getOrPut(surfaceId) { HashMap() }
            for (tag in tags) exclude(views, tag)
        }
    }

    fun finishMount() {
        dispatching = false
        if (mounting.isEmpty()) return
        for ((surfaceId, tags) in mounting) {
            val views = excludedViews[surfaceId] ?: continue
            for (tag in tags) exclude(views, tag)
            if (views.isEmpty()) excludedViews.remove(surfaceId)
        }
        mounting.clear()
    }

    fun finishDispatch() = exclusions.finishDispatch()

    private fun release(
        surfaceId: Int,
        tag: Int,
    ) {
        val views = excludedViews[surfaceId] ?: return
        views.remove(tag)?.let { clear(tag, it) }
        if (views.isEmpty()) excludedViews.remove(surfaceId)
    }

    fun invalidate() {
        exclusions.invalidate()
        UiThreadUtil.runOnUiThread {
            mounting.clear()
            for (views in excludedViews.values) {
                views.forEach { (tag, view) -> clear(tag, view) }
            }
            excludedViews.clear()
        }
    }

    private fun exclude(
        views: HashMap<Int, View>,
        tag: Int,
    ) {
        if (views[tag]?.id == tag) return
        val view =
            try {
                fabricUIManager.resolveView(tag)
            } catch (e: IllegalViewOperationException) {
                null
            } ?: return
        if (view.id != tag) return
        setExcluded(view, true)
        views[tag] = view
    }

    private fun clear(
        tag: Int,
        view: View,
    ) {
        if (view.id == tag) setExcluded(view, false)
    }
}
