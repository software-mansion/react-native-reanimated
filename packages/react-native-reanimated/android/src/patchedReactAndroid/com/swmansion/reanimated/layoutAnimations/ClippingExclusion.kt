package com.swmansion.reanimated.layoutAnimations

import android.view.View
import com.facebook.react.uimanager.ReactClippingViewGroupHelper

internal val setClippingExclusion: ((View, Boolean) -> Unit)? = ReactClippingViewGroupHelper::setExcludedFromClipping
