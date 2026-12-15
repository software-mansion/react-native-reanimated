package com.fabricexample

import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UIManager
import com.facebook.react.bridge.UIManagerListener
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.common.annotations.UnstableReactNativeAPI
import com.facebook.react.interfaces.fabric.ReactSurface
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.PixelUtil.dpToPx
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.common.UIManagerType
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

@OptIn(UnstableReactNativeAPI::class)
@ReactModule(name = RuntimeTestsSurfaceModule.NAME)
class RuntimeTestsSurfaceModule(context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context), UIManagerListener {

  companion object {
    const val NAME = "RuntimeTestsSurface"
    private const val SURFACE_SIZE_DP = 200f
    private const val STOP_TIMEOUT_SECONDS = 5L
  }

  private val surfaces = ConcurrentHashMap<Int, ReactSurface>()
  private val pendingStarts = mutableMapOf<ReactSurface, Promise>()
  private var observedUIManager: UIManager? = null

  override fun getName() = NAME

  @ReactMethod
  fun start(componentName: String, promise: Promise) {
    UiThreadUtil.runOnUiThread { startOnUiThread(componentName, promise) }
  }

  @ReactMethod
  fun blockUIThread(durationMs: Double, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      SystemClock.sleep(durationMs.toLong())
      promise.resolve(null)
    }
  }

  private fun startOnUiThread(componentName: String, promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject("E_NO_ACTIVITY", "No activity is available.")
      return
    }
    if (observedUIManager() == null) {
      promise.reject("E_NO_UI_MANAGER", "The Fabric UI manager is not available.")
      return
    }

    val reactHost = checkNotNull((activity.application as ReactApplication).reactHost)
    val surface = reactHost.createSurface(activity, componentName, null)
    val view = checkNotNull(surface.view)
    addToWindow(activity, view)

    pendingStarts[surface] = promise
    resolveStartAtFirstChild(view)
    surface.start()
  }

  /** The attach of a root view mounts the items that came before it, and no mount report follows. */
  private fun resolveStartAtFirstChild(view: ViewGroup) {
    view.setOnHierarchyChangeListener(
      object : ViewGroup.OnHierarchyChangeListener {
        override fun onChildViewAdded(parent: View, child: View) {
          view.post { resolveMountedStarts() }
        }

        override fun onChildViewRemoved(parent: View, child: View) = Unit
      },
    )
  }

  private fun addToWindow(activity: android.app.Activity, view: ViewGroup) {
    val size = SURFACE_SIZE_DP.dpToPx().toInt()
    activity
      .findViewById<ViewGroup>(android.R.id.content)
      .addView(view, FrameLayout.LayoutParams(size, size, Gravity.BOTTOM or Gravity.START))
  }

  /** Not on the UI thread, so a test can stop a surface while the UI thread is busy. */
  @ReactMethod
  fun stop(rootTag: Double, promise: Promise) {
    val surface = surfaces.remove(rootTag.toInt())
    if (surface == null) {
      promise.reject("E_NO_SURFACE", "No surface has the root tag $rootTag.")
      return
    }
    if (!surface.isRunning) {
      promise.reject("E_NOT_RUNNING", "The surface ${surface.surfaceID} is not running.")
      return
    }

    val stopped = surface.stop()
    UiThreadUtil.runOnUiThread { removeFromWindow(surface) }
    thread(name = "RuntimeTestsSurfaceStop") {
      when {
        !stopped.waitForCompletion(STOP_TIMEOUT_SECONDS, TimeUnit.SECONDS) ->
          promise.reject("E_NO_STOP", "The surface $rootTag did not stop in $STOP_TIMEOUT_SECONDS s.")
        stopped.isFaulted() -> promise.reject("E_STOP_FAILED", stopped.getError())
        else -> promise.resolve(null)
      }
    }
  }

  private fun removeFromWindow(surface: ReactSurface) {
    surface.view?.let { view -> (view.parent as ViewGroup?)?.removeView(view) }
  }

  override fun willMountItems(uiManager: UIManager) = Unit

  override fun didMountItems(uiManager: UIManager) {
    resolveMountedStarts()
  }

  private fun resolveMountedStarts() {
    pendingStarts.entries.removeAll { (surface, promise) ->
      val hasMountedContent = (surface.view?.childCount ?: 0) > 0
      if (hasMountedContent) {
        surfaces[surface.surfaceID] = surface
        promise.resolve(surface.surfaceID)
      }
      hasMountedContent
    }
  }

  override fun didDispatchMountItems(uiManager: UIManager) = Unit

  override fun willDispatchViewUpdates(uiManager: UIManager) = Unit

  override fun didScheduleMountItems(uiManager: UIManager) = Unit

  override fun invalidate() {
    UiThreadUtil.runOnUiThread {
      observedUIManager?.removeUIManagerEventListener(this)
      observedUIManager = null
      (surfaces.values + pendingStarts.keys).forEach { surface ->
        surface.stop()
        removeFromWindow(surface)
      }
      surfaces.clear()
      pendingStarts.clear()
    }
    super.invalidate()
  }

  private fun observedUIManager(): UIManager? {
    if (observedUIManager == null) {
      observedUIManager =
        UIManagerHelper.getUIManager(reactApplicationContext, UIManagerType.FABRIC)?.also {
          it.addUIManagerEventListener(this)
        }
    }
    return observedUIManager
  }
}
