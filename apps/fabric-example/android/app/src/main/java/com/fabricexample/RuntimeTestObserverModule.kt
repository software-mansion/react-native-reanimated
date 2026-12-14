package com.fabricexample

import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableArray
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import com.facebook.react.uimanager.IllegalViewOperationException
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.common.UIManagerType
import com.facebook.react.uimanager.events.TouchEvent
import com.facebook.react.uimanager.events.TouchEventCoalescingKeyHelper
import com.facebook.react.uimanager.events.TouchEventType
import com.facebook.react.views.textinput.ReactEditText
import java.util.Locale
import kotlin.math.cos
import kotlin.math.sin

class RuntimeTestObserverModule(context: ReactApplicationContext) :
  NativeRuntimeTestObserverSpec(context),
  HeadlessJsTaskEventListener {
  private var observesHeadlessTasks = false
  private var isInvalidated = false
  private val finishedHeadlessTasks = mutableSetOf<Int>()
  private val headlessTaskFinishWaiters = mutableMapOf<Int, Promise>()

  override fun getName() = NAME

  override fun invalidate() {
    UiThreadUtil.runOnUiThread {
      isInvalidated = true
      if (observesHeadlessTasks) {
        observesHeadlessTasks = false
        HeadlessJsTaskContext.getInstance(reactApplicationContext).removeTaskEventListener(this)
      }
      finishedHeadlessTasks.clear()
      headlessTaskFinishWaiters.clear()
    }
    super.invalidate()
  }

  override fun emitTouchStart(tag: Double, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val view = mountedView(tag)
      val dispatcher = UIManagerHelper.getEventDispatcher(reactApplicationContext)
      if (view == null || dispatcher == null) {
        promise.reject("E_TARGET", "No mounted touch target")
        return@runOnUiThread
      }
      val surfaceId = UIManagerHelper.getSurfaceId(view)
      val start = SystemClock.uptimeMillis()
      val keys = TouchEventCoalescingKeyHelper()
      fun dispatch(type: TouchEventType, action: Int) {
        val event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, 1f, 1f, 0)
        try {
          dispatcher.dispatchEvent(TouchEvent.obtain(surfaceId, view.id, type, event, start, 1f, 1f, keys))
        } finally {
          event.recycle()
        }
      }
      dispatch(TouchEventType.START, MotionEvent.ACTION_DOWN)
      dispatch(TouchEventType.CANCEL, MotionEvent.ACTION_CANCEL)
      promise.resolve(null)
    }
  }

  override fun emitScreenTransitionProgress(
    tag: Double,
    progress: Double,
    closing: Boolean,
    goingForward: Boolean,
    promise: Promise
  ) {
    promise.reject("E_PLATFORM", "Screen progress tests require iOS")
  }

  override fun emitScreenGestureCancel(tag: Double, promise: Promise) {
    promise.reject("E_PLATFORM", "Screen progress tests require iOS")
  }

  override fun observeParent(tag: Double, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      promise.resolve((mountedView(tag)?.parent as? View)?.id?.takeIf { it > 0 })
    }
  }

  override fun observeLocationOnScreen(tag: Double, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val view = mountedView(tag)
      if (view == null) {
        promise.resolve(null)
        return@runOnUiThread
      }
      val origin = untransformedOriginOnScreen(view)
      val observation = Arguments.createMap()
      observation.putDouble("x", PixelUtil.toDIPFromPixel(origin[0]).toDouble())
      observation.putDouble("y", PixelUtil.toDIPFromPixel(origin[1]).toDouble())
      promise.resolve(observation)
    }
  }

  override fun observeTransform(tag: Double, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val view = mountedView(tag)
      if (view == null) {
        promise.resolve(null)
        return@runOnUiThread
      }
      val observation = Arguments.createMap()
      observation.putDouble("width", PixelUtil.toDIPFromPixel(view.width.toFloat()).toDouble())
      observation.putDouble("translateX", PixelUtil.toDIPFromPixel(view.translationX).toDouble())
      observation.putArray("matrix", affineMatrix(view))
      promise.resolve(observation)
    }
  }

  override fun observeTextInput(tag: Double, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val view = mountedView(tag)
      if (view !is ReactEditText) {
        promise.resolve(null)
        return@runOnUiThread
      }
      val observation = Arguments.createMap()
      observation.putString("accessibilityLabel", view.contentDescription?.toString())
      val setterCalls = RuntimeTestTextInputManager.labelSetterCalls(view)
      if (setterCalls == null) observation.putNull("labelSetterCalls")
      else observation.putInt("labelSetterCalls", setterCalls)
      observation.putString("placeholderTextColor", String.format(
        Locale.ROOT, "#%06x%02x", view.currentHintTextColor and 0xffffff, view.currentHintTextColor ushr 24
      ))
      promise.resolve(observation)
    }
  }

  override fun translateNativeParent(tag: Double, y: Double, presentedY: Double, promise: Promise) {
    promise.reject("E_PLATFORM", "Native parent tests require iOS")
  }

  override fun startFrameRecording(tags: ReadableArray, promise: Promise) {
    promise.resolve(null)
  }

  override fun takeFrameRecording(promise: Promise) {
    promise.resolve(null)
  }

  override fun startUnmountRecording(promise: Promise) {
    promise.resolve(null)
  }

  override fun takeUnmountRecording(promise: Promise) {
    promise.resolve(null)
  }

  override fun pauseHost(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject("E_ACTIVITY", "No React Activity to pause")
      return
    }
    UiThreadUtil.runOnUiThread {
      HostPauseActivity.onResumed = { promise.resolve(null) }
      activity.startActivity(Intent(activity, HostPauseActivity::class.java))
    }
  }

  override fun resumeHost(promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val cover = HostPauseActivity.current
      if (cover == null) {
        promise.reject("E_ACTIVITY", "The host is not paused by pauseHost")
        return@runOnUiThread
      }
      reactApplicationContext.addLifecycleEventListener(
        object : LifecycleEventListener {
          override fun onHostResume() {
            reactApplicationContext.removeLifecycleEventListener(this)
            promise.resolve(null)
          }

          override fun onHostPause() {}

          override fun onHostDestroy() {}
        }
      )
      cover.finish()
    }
  }

  override fun startHeadlessTask(taskKey: String, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      if (isInvalidated) {
        promise.reject("E_INVALIDATED", "The React instance is gone")
        return@runOnUiThread
      }
      val headlessJsTaskContext = HeadlessJsTaskContext.getInstance(reactApplicationContext)
      if (!observesHeadlessTasks) {
        observesHeadlessTasks = true
        headlessJsTaskContext.addTaskEventListener(this)
      }
      val taskId =
        headlessJsTaskContext
          .startTask(HeadlessJsTaskConfig(taskKey, Arguments.createMap(), HEADLESS_TASK_TIMEOUT_MS, true))
      promise.resolve(taskId)
    }
  }

  override fun waitForHeadlessTaskFinish(taskId: Double, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      if (finishedHeadlessTasks.remove(taskId.toInt())) {
        promise.resolve(null)
      } else {
        headlessTaskFinishWaiters[taskId.toInt()] = promise
      }
    }
  }

  override fun delay(milliseconds: Double, promise: Promise) {
    Handler(Looper.getMainLooper()).postDelayed({ promise.resolve(null) }, milliseconds.toLong())
  }

  override fun hasCurrentActivity(promise: Promise) {
    promise.resolve(reactApplicationContext.hasCurrentActivity())
  }

  override fun onHeadlessJsTaskStart(taskId: Int) {}

  override fun onHeadlessJsTaskFinish(taskId: Int) {
    UiThreadUtil.runOnUiThread {
      val waiter = headlessTaskFinishWaiters.remove(taskId)
      if (waiter == null) {
        finishedHeadlessTasks.add(taskId)
      } else {
        waiter.resolve(null)
      }
    }
  }

  private fun mountedView(tag: Double): View? {
    val view =
      try {
        UIManagerHelper.getUIManager(reactApplicationContext, UIManagerType.FABRIC)?.resolveView(tag.toInt())
      } catch (_: IllegalViewOperationException) {
        null
      }
    return view?.takeIf { it.isAttachedToWindow }
  }

  // The transforms of the ancestors apply to the origin, and the transform of the view does not.
  private fun untransformedOriginOnScreen(view: View): FloatArray {
    val point = floatArrayOf(view.left.toFloat(), view.top.toFloat())
    var parent = view.parent as? View
    while (parent != null) {
      point[0] -= parent.scrollX
      point[1] -= parent.scrollY
      parent.matrix.mapPoints(point)
      point[0] += parent.left
      point[1] += parent.top
      parent = parent.parent as? View
    }
    val window = IntArray(2)
    view.rootView.getLocationOnScreen(window)
    return floatArrayOf(point[0] + window[0], point[1] + window[1])
  }

  // React Native splits a 2D transform into these view properties, so they give the 4x4 matrix of React Native back.
  private fun affineMatrix(view: View): WritableArray {
    val rotation = Math.toRadians(view.rotation.toDouble())
    val cos = cos(rotation)
    val sin = sin(rotation)
    val cells = doubleArrayOf(
      view.scaleX * cos, view.scaleX * sin, 0.0, 0.0,
      -view.scaleY * sin, view.scaleY * cos, 0.0, 0.0,
      0.0, 0.0, 1.0, 0.0,
      PixelUtil.toDIPFromPixel(view.translationX).toDouble(), PixelUtil.toDIPFromPixel(view.translationY).toDouble(), 0.0, 1.0,
    )
    return Arguments.createArray().apply { cells.forEach { pushDouble(it) } }
  }

  companion object {
    const val NAME = "RuntimeTestObserver"
    private const val HEADLESS_TASK_TIMEOUT_MS = 10000L
  }
}
