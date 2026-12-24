package com.swmansion.reanimated.nativeAnimations

import android.animation.ValueAnimator
import android.os.Build

/**
 * From this Android version, buffer stuffing recovery moves the frame time of the animators back by one display
 * interval, and the animation clock keeps its time.
 */
private const val FRAME_TIME_OFFSET_API_LEVEL = 37

/** How far the frame time of an animator is behind the animation clock. */
internal class AnimatorFrameLag(
    initialMs: Long,
) {
    var ms = initialMs
        private set

    /** Reads the lag in a frame of [animation]. The last lag stays when the frame does not give one. */
    fun readFrom(
        animation: ValueAnimator,
        isFirstFrame: Boolean,
    ) {
        if (Build.VERSION.SDK_INT < FRAME_TIME_OFFSET_API_LEVEL) return
        ms =
            frameLagMsOf(
                playTimeMs = animation.currentPlayTime,
                fraction = animation.animatedFraction,
                durationMs = animation.duration,
                durationScale = ValueAnimator.getDurationScale(),
                isFirstFrame = isFirstFrame,
            ) ?: ms
    }
}
