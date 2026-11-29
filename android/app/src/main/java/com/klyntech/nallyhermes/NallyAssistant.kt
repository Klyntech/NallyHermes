package com.klyntech.nallyhermes

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Rect
import android.graphics.Region
import android.os.Bundle
import android.provider.Settings
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.speech.RecognitionService
import android.speech.SpeechRecognizer
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.SavedStateRegistry
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.IntRect
import com.klyntech.nallyhermes.ui.AssistantOverlay
import com.klyntech.nallyhermes.ui.VoiceCallManager
import com.klyntech.nallyhermes.ui.theme.NallyHermesTheme

/**
 * Registers Nally as a selectable Digital assistant app. The assistant gesture is rendered in the
 * system assistant window, so it stays over the current app instead of redirecting to MainActivity.
 */
object NallyAssistant {
    private const val TAG = "NallyAssistant"

    fun isDefaultAssistant(context: Context): Boolean = try {
        VoiceInteractionService.isActiveService(
            context,
            ComponentName(context, NallyVoiceInteractionService::class.java)
        )
    } catch (_: Exception) {
        false
    }

    /** Asks the system to show the assistant session. Returns false when Nally is not the assistant. */
    fun showFromWake(context: Context): Boolean {
        val service = NallyVoiceInteractionService.instance ?: return false
        if (!isDefaultAssistant(context)) return false
        return try {
            service.showSession(Bundle(), VoiceInteractionSession.SHOW_WITH_ASSIST)
            true
        } catch (error: Exception) {
            Log.w(TAG, "showSession failed", error)
            false
        }
    }

    fun openAssistantSettings(context: Context) {
        try {
            context.startActivity(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (error: Exception) {
            Log.w(TAG, "Could not open assistant settings", error)
        }
    }
}

class NallyVoiceInteractionService : VoiceInteractionService() {
    override fun onReady() {
        super.onReady()
        instance = this
    }

    override fun onShutdown() {
        if (instance === this) instance = null
        super.onShutdown()
    }

    companion object {
        @Volatile
        var instance: NallyVoiceInteractionService? = null
    }
}

class NallyVoiceInteractionSessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession = NallyVoiceInteractionSession(this)
}

/** A movable orb and bottom message panel rendered inside Android's trusted assistant window. */
class NallyVoiceInteractionSession(context: Context) :
    VoiceInteractionSession(context),
    LifecycleOwner,
    androidx.savedstate.SavedStateRegistryOwner {
    private var touchableRects: List<Rect> = emptyList()
    private val lifecycleRegistry = LifecycleRegistry(this)
    private val savedStateController = SavedStateRegistryController.create(this)

    override val lifecycle: Lifecycle get() = lifecycleRegistry
    override val savedStateRegistry: SavedStateRegistry get() = savedStateController.savedStateRegistry

    override fun onCreate() {
        super.onCreate()
        savedStateController.performAttach()
        savedStateController.performRestore(null)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_CREATE)
        getWindow().window?.apply {
            setDimAmount(0f)
            clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            setBackgroundDrawableResource(android.R.color.transparent)
            setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
            attributes = attributes.apply {
                gravity = Gravity.TOP or Gravity.START
                width = WindowManager.LayoutParams.MATCH_PARENT
                height = WindowManager.LayoutParams.MATCH_PARENT
            }
        }
    }

    override fun onCreateContentView(): View {
        return ComposeView(context).apply {
            setViewTreeLifecycleOwner(this@NallyVoiceInteractionSession)
            setViewTreeSavedStateRegistryOwner(this@NallyVoiceInteractionSession)
            setContent {
                NallyHermesTheme {
                    AssistantOverlay(
                        api = MobileApi(context),
                        onTouchBoundsChanged = ::updateTouchableRects,
                        onDismiss = { hide() }
                    )
                }
            }
        }
    }

    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_START)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_RESUME)
        runCatching { VoiceCallManager.start(MobileApi(context), context) }
            .onFailure { error ->
                Log.e("NallyAssistant", "Could not start assistant call", error)
                hide()
            }
    }

    override fun onHide() {
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_PAUSE)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_STOP)
        super.onHide()
    }

    override fun onDestroy() {
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_DESTROY)
        super.onDestroy()
    }

    override fun onComputeInsets(outInsets: Insets) {
        super.onComputeInsets(outInsets)
        if (touchableRects.isEmpty()) {
            outInsets.touchableInsets = Insets.TOUCHABLE_INSETS_FRAME
            return
        }
        outInsets.touchableRegion.setEmpty()
        touchableRects.forEach { rect ->
            outInsets.touchableRegion.op(rect, Region.Op.UNION)
        }
        outInsets.touchableInsets = Insets.TOUCHABLE_INSETS_REGION
    }

    private fun updateTouchableRects(rects: List<IntRect>) {
        touchableRects = rects.map { Rect(it.left, it.top, it.right, it.bottom) }
        getWindow().window?.decorView?.requestLayout()
    }
}

/** The assistant metadata requires a recognition service. Nally does not offer dictation. */
class NallyRecognitionService : RecognitionService() {
    override fun onStartListening(recognizerIntent: Intent?, listener: Callback?) {
        try { listener?.error(SpeechRecognizer.ERROR_CLIENT) } catch (_: Exception) { }
    }

    override fun onCancel(listener: Callback?) = Unit

    override fun onStopListening(listener: Callback?) = Unit
}
