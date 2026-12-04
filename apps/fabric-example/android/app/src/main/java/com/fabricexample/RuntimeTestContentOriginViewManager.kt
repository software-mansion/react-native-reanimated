package com.fabricexample

import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.ReactStylesDiffMap
import com.facebook.react.uimanager.StateWrapper
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager
import kotlin.math.roundToInt

class RuntimeTestContentOriginViewManager : ReactViewManager() {
  override fun getName() = NAME

  override fun updateState(view: ReactViewGroup, props: ReactStylesDiffMap, stateWrapper: StateWrapper): Any? {
    val offsetY = stateWrapper.stateData?.getDouble("contentOriginOffsetY") ?: 0.0
    view.scrollTo(0, -PixelUtil.toPixelFromDIP(offsetY).roundToInt())
    return null
  }

  companion object {
    const val NAME = "RuntimeTestContentOriginView"
  }
}
