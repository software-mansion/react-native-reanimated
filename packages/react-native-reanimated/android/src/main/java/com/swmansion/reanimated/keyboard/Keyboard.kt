package com.swmansion.reanimated.keyboard

import androidx.core.view.WindowInsetsCompat
import com.facebook.react.uimanager.PixelUtil

class Keyboard {
    private var mState = KeyboardState.UNKNOWN
    private var mHeight = 0
    private var mActiveTransitionCounter = 0
    private var mIsAnimationPrepared = false

    companion object {
        private val CONTENT_TYPE_MASK = WindowInsetsCompat.Type.ime()
        private val SYSTEM_BAR_TYPE_MASK = WindowInsetsCompat.Type.systemBars()
    }

    fun getState(): KeyboardState = mState

    fun getHeight(): Int = mHeight

    /** Whether an IME animation is about to start or running, so its callbacks report the change. */
    fun isAnimating(): Boolean = mIsAnimationPrepared || mActiveTransitionCounter > 0

    fun heightOf(
        insets: WindowInsetsCompat,
        isNavigationBarTranslucent: Boolean,
    ): Int {
        val contentBottomInset = insets.getInsets(CONTENT_TYPE_MASK).bottom
        val systemBarBottomInset =
            if (isNavigationBarTranslucent) 0 else insets.getInsets(SYSTEM_BAR_TYPE_MASK).bottom
        val keyboardHeightDip = contentBottomInset - systemBarBottomInset
        return PixelUtil.toDIPFromPixel(Math.max(0, keyboardHeightDip).toFloat()).toInt()
    }

    /**
     * Applies an IME inset change that no animation reports, for example Gboard switching between
     * docked and floating while it stays open. Returns whether the state or height changed.
     */
    fun updateWithoutAnimation(
        insets: WindowInsetsCompat,
        isNavigationBarTranslucent: Boolean,
    ): Boolean {
        if (isAnimating()) {
            return false
        }
        if (!insets.isVisible(CONTENT_TYPE_MASK)) {
            if (mState != KeyboardState.OPEN) {
                return false
            }
            mState = KeyboardState.CLOSED
            mHeight = 0
            return true
        }
        val keyboardHeight = heightOf(insets, isNavigationBarTranslucent)
        if (mState == KeyboardState.OPEN && mHeight == keyboardHeight) {
            return false
        }
        mState = KeyboardState.OPEN
        mHeight = keyboardHeight
        return true
    }

    fun updateHeight(
        insets: WindowInsetsCompat,
        isNavigationBarTranslucent: Boolean,
    ) {
        val keyboardHeight = heightOf(insets, isNavigationBarTranslucent)
        if (keyboardHeight <= 0 && mState == KeyboardState.OPEN) {
      /*
      When the keyboard is being canceling, for one frame the insets show a keyboard height of 0,
      causing a jump of the keyboard. We can avoid it by ignoring that frame and calling
      the listeners on the following frame.
       */
            return
        }
        mHeight = keyboardHeight
    }

    /**
     * Forgets animations from an earlier observation. Its callback is gone, so their start or end
     * may never arrive.
     */
    fun resetAnimationState() {
        mIsAnimationPrepared = false
        mActiveTransitionCounter = 0
    }

    fun onAnimationPrepare() {
        mIsAnimationPrepared = true
    }

    fun onAnimationStart() {
        mIsAnimationPrepared = false
        if (mActiveTransitionCounter > 0) {
            mState = if (mState == KeyboardState.OPENING) KeyboardState.CLOSING else KeyboardState.OPENING
        } else {
            // A floating keyboard is open with a height of 0.
            mState = if (mHeight <= 0 && mState != KeyboardState.OPEN) KeyboardState.OPENING else KeyboardState.CLOSING
        }
        mActiveTransitionCounter++
    }

    fun onAnimationEnd() {
        mIsAnimationPrepared = false
        mActiveTransitionCounter--
        if (mActiveTransitionCounter == 0) {
            mState = if (mHeight <= 0) KeyboardState.CLOSED else KeyboardState.OPEN
        }
    }
}
