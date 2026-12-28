package com.swmansion.reanimated.keyboard

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.facebook.react.bridge.ReactApplicationContext
import java.lang.ref.WeakReference

class WindowsInsetsManager(
    private val mReactContext: WeakReference<ReactApplicationContext>,
    private val mKeyboard: Keyboard,
    private val mNotifyAboutKeyboardChange: NotifyAboutKeyboardChangeFunction,
) {
    private var mIsStatusBarTranslucent = false
    private var mIsNavigationBarTranslucent = false

    // Changes when observation starts or stops, so an update posted earlier can tell it's stale.
    private var mObservationId = 0

    private val missingContextErrorMsg = "Unable to get reference to react activity"

    private fun getCurrentActivity(): Activity? = mReactContext.get()?.currentActivity

    fun startObservingChanges(
        keyboardAnimationCallback: KeyboardAnimationCallback,
        isStatusBarTranslucent: Boolean,
        isNavigationBarTranslucent: Boolean,
    ) {
        mIsStatusBarTranslucent = isStatusBarTranslucent
        mIsNavigationBarTranslucent = isNavigationBarTranslucent
        mObservationId++
        mKeyboard.resetAnimationState()
        updateWindowDecor(false)

        val currentActivity = getCurrentActivity()
        if (currentActivity == null) {
            Log.e("Reanimated", missingContextErrorMsg)
            return
        }

        val rootView = currentActivity.window.decorView
        ViewCompat.setOnApplyWindowInsetsListener(rootView, ::onApplyWindowInsetsListener)
        ViewCompat.setWindowInsetsAnimationCallback(rootView, keyboardAnimationCallback)
    }

    fun stopObservingChanges() {
        mObservationId++
        mKeyboard.resetAnimationState()
        updateWindowDecor(!mIsStatusBarTranslucent && !mIsNavigationBarTranslucent)
        updateInsets(0, 0)

        val currentActivity = getCurrentActivity()
        if (currentActivity == null) {
            Log.e("Reanimated", missingContextErrorMsg)
            return
        }

        val rootView = currentActivity.window.decorView
        ViewCompat.setWindowInsetsAnimationCallback(rootView, null)
        ViewCompat.setOnApplyWindowInsetsListener(rootView, null)
    }

    private fun updateWindowDecor(decorFitsSystemWindow: Boolean) {
        Handler(Looper.getMainLooper()).post {
            val currentActivity = getCurrentActivity()
            if (currentActivity == null) {
                Log.e("Reanimated", missingContextErrorMsg)
                return@post
            }
            WindowCompat.setDecorFitsSystemWindows(currentActivity.window, decorFitsSystemWindow)
        }
    }

    private fun onApplyWindowInsetsListener(
        view: View,
        insets: WindowInsetsCompat,
    ): WindowInsetsCompat {
        val defaultInsets = ViewCompat.onApplyWindowInsets(view, insets)
        // While an IME animation is about to start or running, its callback reports the change.
        if (!mKeyboard.isAnimating()) {
            val isOpen = mKeyboard.getState() == KeyboardState.OPEN
            if (isOpen && mKeyboard.heightOf(insets, mIsNavigationBarTranslucent) <= 0) {
                // For one frame, a cancelled keyboard animation can show a height of 0.
                // Apply it only if it is still 0, with no animation, on the next frame.
                val observationId = mObservationId
                view.postOnAnimation { applyInsetsWithoutAnimation(view, observationId) }
            } else {
                applyInsets(insets)
            }
        }
        setWindowInsets(defaultInsets)
        return defaultInsets
    }

    private fun applyInsetsWithoutAnimation(
        view: View,
        observationId: Int,
    ) {
        if (observationId != mObservationId || mKeyboard.isAnimating()) {
            return
        }
        val insets = ViewCompat.getRootWindowInsets(view) ?: return
        applyInsets(insets)
    }

    private fun applyInsets(insets: WindowInsetsCompat) {
        val changed = mKeyboard.updateWithoutAnimation(insets, mIsNavigationBarTranslucent)
        // While the keyboard is open, listeners hear about every inset change, as before, so a
        // hook added while it is open gets the current state.
        if (changed || mKeyboard.getState() == KeyboardState.OPEN) {
            mNotifyAboutKeyboardChange.call()
        }
    }

    private fun setWindowInsets(insets: WindowInsetsCompat) {
        val systemBarsTypeMask = WindowInsetsCompat.Type.systemBars()
        val paddingTop = insets.getInsets(systemBarsTypeMask).top
        val paddingBottom = insets.getInsets(systemBarsTypeMask).bottom
        updateInsets(paddingTop, paddingBottom)
    }

    private fun updateInsets(
        paddingTop: Int,
        paddingBottom: Int,
    ) {
        Handler(Looper.getMainLooper()).post {
            val params = getLayoutParams(paddingTop, paddingBottom)
            val actionBarId = androidx.appcompat.R.id.action_bar_root

            val currentActivity = getCurrentActivity()
            if (currentActivity == null) {
                Log.e("Reanimated", missingContextErrorMsg)
                return@post
            }

            val actionBarRootView = currentActivity.window.decorView.findViewById<View>(actionBarId)
            actionBarRootView.layoutParams = params
        }
    }

    private fun getLayoutParams(
        paddingTop: Int,
        paddingBottom: Int,
    ): FrameLayout.LayoutParams {
        val matchParentFlag = FrameLayout.LayoutParams.MATCH_PARENT
        val params = FrameLayout.LayoutParams(matchParentFlag, matchParentFlag)
        params.setMargins(
            0,
            if (mIsStatusBarTranslucent) 0 else paddingTop,
            0,
            if (mIsNavigationBarTranslucent) 0 else paddingBottom,
        )
        return params
    }
}
