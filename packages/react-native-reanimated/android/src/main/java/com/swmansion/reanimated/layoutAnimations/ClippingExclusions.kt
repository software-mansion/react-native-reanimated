package com.swmansion.reanimated.layoutAnimations

internal class ClippingExclusions(
    private val afterBatchQueued: (Runnable) -> Unit,
    private val release: (Int, Int) -> Unit,
) {
    // An active tag has no release batch. A new animation cancels the previous release.
    private val surfaces = HashMap<Int, HashMap<Int, Batch?>>()
    private var additions = HashMap<Int, HashSet<Int>>()
    private var invalidated = false

    // Only the UI thread can add or drain queued batches.
    private val queued = ArrayList<Batch>()

    @Synchronized
    fun update(
        surfaceId: Int,
        tags: IntArray,
    ) {
        if (invalidated) return
        val surface = surfaces.getOrPut(surfaceId) { HashMap() }
        var batch: Batch? = null
        for (entry in surface) {
            if (entry.value == null && tags.binarySearch(entry.key) < 0) {
                if (batch == null) batch = Batch(surfaceId)
                batch.tags.add(entry.key)
                entry.setValue(batch)
            }
        }
        if (tags.isNotEmpty()) {
            val pending = additions.getOrPut(surfaceId) { HashSet() }
            for (tag in tags) {
                surface[tag] = null
                pending.add(tag)
            }
        }
        batch?.let { retiring -> afterBatchQueued(Runnable { queued.add(retiring) }) }
    }

    @Synchronized
    fun takeAdditions(): Map<Int, Set<Int>> {
        if (additions.isEmpty()) return emptyMap()
        return additions.also { additions = HashMap() }
    }

    fun finishDispatch() {
        if (queued.isEmpty()) return
        for (batch in queued) {
            for (tag in finishBatch(batch)) release(batch.surfaceId, tag)
        }
        queued.clear()
    }

    @Synchronized
    private fun finishBatch(batch: Batch): List<Int> {
        val surface = surfaces[batch.surfaceId] ?: return emptyList()
        val pending = additions[batch.surfaceId]
        batch.tags.retainAll { tag ->
            val released = surface.remove(tag, batch)
            if (released) pending?.remove(tag)
            released
        }
        if (surface.isEmpty()) surfaces.remove(batch.surfaceId)
        return batch.tags
    }

    @Synchronized
    fun removeSurface(surfaceId: Int) {
        surfaces.remove(surfaceId)
        additions.remove(surfaceId)
    }

    @Synchronized
    fun invalidate() {
        invalidated = true
        surfaces.clear()
        additions.clear()
    }

    private class Batch(
        val surfaceId: Int,
    ) {
        val tags = ArrayList<Int>()
    }
}
