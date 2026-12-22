package com.swmansion.worklets

import android.annotation.SuppressLint
import android.content.res.AssetManager
import com.facebook.jni.HybridData
import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.proguard.annotations.DoNotStripAny
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.devsupport.interfaces.DevSupportManager
import java.io.File

/** A wrapper around a JavaScript bundle that is backed by a native C++ object. */
@Suppress("KotlinJniMissingFunction")
@SuppressLint("MissingNativeLoadLibrary")
@DoNotStripAny
class ScriptBufferWrapper(
    uri: String?,
    context: ReactApplicationContext,
) {
    @field:DoNotStrip
    private val mHybridData: HybridData

    init {
        checkNotNull(uri) {
            "[Worklets] No script URL provided. Make sure the packager is running or you have " +
                "embedded a JS bundle in your application bundle."
        }

        val filePrefix = "file://"
        val absPathPrefix = "/"
        val assetsPrefix = "assets://"

        mHybridData =
            when {
                uri.startsWith(filePrefix) -> {
                    val fileName = uri.substring(filePrefix.length)
                    initHybridFromFile(fileName, fileName)
                }
                uri.startsWith(assetsPrefix) -> {
                    val assetURL = uri.substring(assetsPrefix.length)
                    initHybridFromAssets(context.assets, assetURL)
                }
                uri.startsWith(absPathPrefix) -> {
                    initHybridFromFile(uri, uri)
                }
                else -> {
                    val bundleFile =
                        checkNotNull(reactNativeDownloadedBundleFile(context)) {
                            "[Worklets] React Native didn't provide the file of the JavaScript bundle that it " +
                                "downloaded from $uri. See `https://docs.swmansion.com/react-native-worklets/docs/" +
                                "guides/troubleshooting#downloaded-bundle-file-not-found` for more details."
                        }
                    initHybridFromFile(bundleFile.absolutePath, uri)
                }
            }
    }

    private external fun initHybridFromAssets(
        assetManager: AssetManager,
        assetURL: String,
    ): HybridData

    private external fun initHybridFromFile(
        fileName: String,
        sourceURL: String,
    ): HybridData

    companion object {
        private fun reactNativeDownloadedBundleFile(context: ReactApplicationContext): File? {
            val devSupportManager =
                try {
                    context.javaClass.getMethod("getDevSupportManager").invoke(context) as? DevSupportManager
                } catch (_: ReflectiveOperationException) {
                    null
                }
            return devSupportManager
                ?.downloadedJSBundleFile
                ?.let(::File)
                ?.takeIf { it.exists() }
        }
    }
}
