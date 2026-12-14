package com.swmansion.reanimated.layoutAnimations

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ClippingExclusionsTest {
    private val callbacks = ArrayDeque<Runnable>()
    private val released = mutableListOf<Pair<Int, Int>>()
    private val exclusions =
        ClippingExclusions(callbacks::addLast) { surfaceId, tag -> released.add(surfaceId to tag) }

    @Test
    fun unrelatedDispatchCannotReleaseTheFinalFrame() {
        exclusions.update(1, intArrayOf(2, 4))
        assertEquals(setOf(2, 4), exclusions.takeAdditions()[1])
        exclusions.update(1, intArrayOf(4))
        exclusions.finishDispatch()
        assertTrue(released.isEmpty())

        callbacks.removeFirst().run()
        assertTrue(released.isEmpty())
        exclusions.finishDispatch()
        assertEquals(listOf(1 to 2), released)
    }

    @Test
    fun restartingAnAnimationCancelsOnlyItsOwnRelease() {
        exclusions.update(1, intArrayOf(2, 4))
        exclusions.update(1, intArrayOf())
        exclusions.update(1, intArrayOf(2))
        exclusions.update(1, intArrayOf())
        callbacks.removeFirst().run()
        exclusions.finishDispatch()
        assertEquals(listOf(1 to 4), released)
        callbacks.removeFirst().run()
        exclusions.finishDispatch()
        assertEquals(listOf(1 to 4, 1 to 2), released)
        assertTrue(exclusions.takeAdditions()[1].isNullOrEmpty())
    }

    @Test
    fun aStaleBatchCannotReleaseAReusedSurface() {
        exclusions.update(1, intArrayOf(2))
        exclusions.update(1, intArrayOf())
        exclusions.removeSurface(1)
        exclusions.update(1, intArrayOf(2))
        callbacks.removeFirst().run()
        exclusions.finishDispatch()
        assertTrue(released.isEmpty())
        assertEquals(setOf(2), exclusions.takeAdditions()[1])
    }

    @Test
    fun invalidationDiscardsPendingUpdates() {
        exclusions.update(1, intArrayOf(2))
        exclusions.update(1, intArrayOf())
        exclusions.invalidate()
        callbacks.removeFirst().run()
        exclusions.update(1, intArrayOf(4))
        exclusions.finishDispatch()
        assertTrue(released.isEmpty())
        assertTrue(exclusions.takeAdditions().isEmpty())
    }
}
