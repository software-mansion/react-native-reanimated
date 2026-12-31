package com.swmansion.reanimated.nativeAnimations

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.view.View
import android.view.animation.AnimationUtils
import android.view.animation.LinearInterpolator
import java.lang.ref.WeakReference

internal data class TrackKey(
    val surfaceId: Int,
    val tag: Int,
    val owner: Int,
    val generation: Long,
    val target: Int,
) {
    companion object {
        fun listOf(values: LongArray): List<TrackKey> =
            (values.indices step TrackEncoding.TRACK_KEY_LENGTH).map { start ->
                TrackKey(
                    values[start].toInt(),
                    values[start + 1].toInt(),
                    values[start + 2].toInt(),
                    values[start + 3],
                    values[start + 4].toInt(),
                )
            }
    }
}

/** One track on its view. Its animator plays linearly, and the timeline gives the value at each frame. */
internal class TrackPlayback(
    val key: TrackKey,
    view: View,
    val binding: TrackBinding,
    val timeline: Timeline,
    val holdsEndValue: Boolean,
    /** The track ends at the model of the view (`MountedModelMustMatchEndpoint`). */
    private val endsAtModel: Boolean,
    startValue: DoubleArray,
    animatorDurationMs: Long,
    /** The fraction at which the track starts, or null for its start. */
    private val seekFraction: Float?,
    private val writesStartValue: Boolean,
    /** Puts the animator start on the track timeline at the first animator frame, or null for a track of no time. */
    private val alignment: AnimatorAlignment?,
    /** Null for a track that is not of a layout animation. */
    private val frameLag: AnimatorFrameLag?,
    onEnd: (TrackPlayback) -> Unit,
) {
    val view = WeakReference(view)

    /** The components that the track shows now. The playback owns the array. */
    val value: DoubleArray = startValue.copyOf()

    /** The value reached the view at least once. */
    var hasApplied = false
        private set

    /**
     * False from the update of fraction 1 of a track that ends at the model: the other writers of the view own
     * the property then, and the pre-draw repair leaves it.
     */
    var ownsProperty = true
        private set

    /** The animation clock in ms of the frame of the update of fraction 1. */
    var endAnimationTimeMs = Double.NaN
        private set

    private var phase = Phase.STARTS

    val animator: ValueAnimator =
        ValueAnimator.ofFloat(0f, 1f).apply {
            interpolator = LINEAR
            duration = animatorDurationMs
            addUpdateListener(::onAnimatorUpdate)
            addListener(
                object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) = onEnd(this@TrackPlayback)
                },
            )
        }

    /** How far the frames of the running animator are behind the animation clock, in ms. */
    val runningFrameLagMs: Long
        get() = if (animator.isRunning) frameLagMs else 0L

    private val frameLagMs: Long
        get() = frameLag?.ms ?: 0L

    fun start() {
        if (writesStartValue) apply()
        seekFraction?.let(animator::setCurrentFraction)
        animator.start()
        phase = if (alignment == null) Phase.PLAYS else Phase.WAITS_FOR_FIRST_FRAME
    }

    fun reassert() {
        if (!ownsProperty) return
        val shownView = view.get() ?: return
        if (!binding.shows(shownView, value)) apply()
    }

    private fun onAnimatorUpdate(animation: ValueAnimator) {
        when (phase) {
            Phase.STARTS -> showValueAt(animation.animatedFraction)
            Phase.WAITS_FOR_FIRST_FRAME -> alignment?.let { playFirstFrame(animation, it) }
            Phase.MOVES_ANIMATOR_START -> Unit
            Phase.PLAYS -> {
                frameLag?.readFrom(animation, isFirstFrame = false)
                showValueAt(animation.animatedFraction)
            }
        }
    }

    private fun playFirstFrame(
        animation: ValueAnimator,
        alignment: AnimatorAlignment,
    ) {
        frameLag?.readFrom(animation, isFirstFrame = true)
        val animationTimeMs = AnimationUtils.currentAnimationTimeMillis()
        val firstFrame = alignment.firstFrameAt(animationTimeMs, frameLagMs, seekFraction ?: 0f)
        phase = Phase.MOVES_ANIMATOR_START
        animation.setCurrentFraction(firstFrame.animatorFraction)
        phase = Phase.PLAYS
        showValueAt(firstFrame.shownFraction)
    }

    private fun showValueAt(fraction: Float) {
        if (fraction >= 1f) endAnimationTimeMs = AnimationUtils.currentAnimationTimeMillis().toDouble()
        if (!ownsProperty) return
        timeline.fill(fraction, value)
        if (endsAtModel && fraction >= 1f) {
            ownsProperty = false
            view.get()?.let { binding.showModel(it, value) }
        } else {
            apply()
        }
    }

    private fun apply() {
        binding.apply(view.get() ?: return, value)
        hasApplied = true
    }

    private enum class Phase {
        STARTS,
        WAITS_FOR_FIRST_FRAME,

        /** `setCurrentFraction` calls the update listener again. */
        MOVES_ANIMATOR_START,
        PLAYS,
    }

    private companion object {
        val LINEAR = LinearInterpolator()
    }
}
