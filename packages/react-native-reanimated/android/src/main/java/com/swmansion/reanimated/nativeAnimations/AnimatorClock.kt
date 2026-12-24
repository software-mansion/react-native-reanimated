package com.swmansion.reanimated.nativeAnimations

import kotlin.math.roundToLong

/** The animator of a track plays [animatedMs] of Reanimated's clock from [startTimestampMs]. */
internal class AnimatorAlignment(
    private val startTimestampMs: Double,
    private val animatedMs: Double,
    private val animationTimestampOf: (Long) -> Long,
) {
    fun fractionAt(timestampMs: Double): Float = ((timestampMs - startTimestampMs) / animatedMs).toFloat().coerceIn(0f, 1f)

    /**
     * The first animator frame, at the animation clock [animationTimeMs], of a track whose view shows
     * [startFraction]. The view gets no value before that fraction.
     */
    fun firstFrameAt(
        animationTimeMs: Long,
        frameLagMs: Long,
        startFraction: Float,
    ): FirstAnimatorFrame {
        val animatorFraction = fractionAtAnimationTime(animationTimeMs)
        val frameFraction = fractionAtAnimationTime(animationTimeMs - frameLagMs)
        return FirstAnimatorFrame(
            animatorFraction = animatorFraction,
            shownFraction = frameFraction.coerceAtLeast(startFraction).coerceAtMost(animatorFraction),
        )
    }

    private fun fractionAtAnimationTime(timeMs: Long): Float = fractionAt(animationTimestampOf(timeMs).toDouble())
}

/**
 * The seek of a running animator uses the animation clock, and its next frames use the frame time. So the seek
 * gets the fraction at the animation clock, and the view gets the fraction at the frame time.
 */
internal class FirstAnimatorFrame(
    val animatorFraction: Float,
    val shownFraction: Float,
)

/**
 * How far the frame time of an animator frame is behind the animation clock, in ms, or null when the platform
 * can have clamped [fraction]. The first frame sets the animator start from its own frame time, so its fraction
 * of 0 is exact.
 */
internal fun frameLagMsOf(
    playTimeMs: Long,
    fraction: Float,
    durationMs: Long,
    durationScale: Float,
    isFirstFrame: Boolean,
): Long? {
    if (fraction >= 1f || (fraction <= 0f && !isFirstFrame)) return null
    val animationClockMs = playTimeMs.toDouble() * durationScale
    val frameClockMs = fraction.toDouble() * (durationMs * durationScale).toLong()
    return (animationClockMs - frameClockMs).roundToLong().coerceAtLeast(0L)
}
