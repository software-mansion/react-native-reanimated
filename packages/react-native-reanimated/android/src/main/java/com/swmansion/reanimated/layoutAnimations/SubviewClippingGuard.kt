package com.swmansion.reanimated.layoutAnimations

import android.view.View
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.fabric.FabricUIManager
import com.facebook.react.uimanager.IllegalViewOperationException

internal class SubviewClippingGuard(
    private val fabricUIManager: FabricUIManager,
    private val setExcluded: (View, Boolean) -> Unit,
) {
    private val lock = Any()
    private var invalidated = false
    private var pending = HashMap<Int, Update>()

    // Only the UI thread can read or change these maps.
    private val excludedViews = HashMap<Int, HashMap<Int, View>>()
    private val mounting = HashMap<Int, IntArray>()
    private var dispatching = false

    fun updateClippingExclusions(
        surfaceId: Int,
        tags: IntArray?,
    ) {
        synchronized(lock) {
            if (invalidated) return
            if (tags != null) {
                val update = pending.getOrPut(surfaceId) { Update() }
                update.latest = tags
                tags.toCollection(update.additions)
                return
            }
            pending.remove(surfaceId)
        }
        UiThreadUtil.runOnUiThread {
            mounting.remove(surfaceId)
            excludedViews.remove(surfaceId)?.forEach { (tag, view) -> clear(tag, view) }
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
        val updates =
            synchronized(lock) {
                if (pending.isEmpty()) return
                pending.also { pending = HashMap() }
            }
        for ((surfaceId, update) in updates) {
            mounting[surfaceId] = update.latest
            val views = excludedViews.getOrPut(surfaceId) { HashMap() }
            // One dispatch can contain several pulls. Keep all their tags until the dispatch ends.
            for (tag in update.additions) exclude(views, tag)
        }
    }

    fun finishMount() {
        dispatching = false
        if (mounting.isEmpty()) return
        for ((surfaceId, tags) in mounting) {
            val views = excludedViews[surfaceId] ?: continue
            views.entries.removeAll { (tag, view) ->
                if (view.id == tag && tags.binarySearch(tag) >= 0) {
                    false
                } else {
                    clear(tag, view)
                    true
                }
            }
            for (tag in tags) exclude(views, tag)
            if (views.isEmpty()) excludedViews.remove(surfaceId)
        }
        mounting.clear()
    }

    fun invalidate() {
        synchronized(lock) {
            invalidated = true
            pending.clear()
        }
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

    private class Update {
        val additions = HashSet<Int>()
        var latest = IntArray(0)
    }
}
