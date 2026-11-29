package com.klyntech.nallyhermes

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.composables.icons.lucide.R as LucideR
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Shared click targets and status for all Nally home-screen widgets. */
internal object NallyWidgetClicks {
    fun openApp(context: Context, requestCode: Int): PendingIntent =
        PendingIntent.getActivity(
            context, requestCode,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

    fun openVoice(context: Context, requestCode: Int, autoStart: Boolean = true): PendingIntent =
        PendingIntent.getActivity(
            context, requestCode,
            Intent(context, MainActivity::class.java).apply {
                action = WakeWordService.ACTION_OPEN_VOICE
                putExtra(WakeWordService.EXTRA_OPEN_VOICE, true)
                putExtra(WakeWordService.EXTRA_AUTO_START, autoStart)
                addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

    fun statusLabel(context: Context): String =
        if (WakeWordPrefs.voiceCallActive) "In call" else "Ready"

    fun wakeLabel(context: Context): String =
        if (WakeWordPrefs.isEnabled(context)) "Wake on" else "Wake off"
}

/** A — Voice card with Talk, Chat, and Settings actions. */
open class NallyWidgetVoiceProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) {
            val views = RemoteViews(context.packageName, R.layout.widget_nally_voice)
            views.setTextViewText(R.id.widget_status, NallyWidgetClicks.statusLabel(context))
            views.setImageViewResource(R.id.widget_voice_btn, LucideR.drawable.lucide_ic_mic)
            views.setOnClickPendingIntent(R.id.widget_root, NallyWidgetClicks.openApp(context, 10 + id))
            views.setOnClickPendingIntent(R.id.widget_voice_btn, NallyWidgetClicks.openVoice(context, 20 + id))
            views.setOnClickPendingIntent(R.id.widget_chat_btn, NallyWidgetClicks.openApp(context, 30 + id))
            views.setOnClickPendingIntent(R.id.widget_settings_btn, NallyWidgetClicks.openApp(context, 40 + id))
            appWidgetManager.updateAppWidget(id, views)
        }
    }
}

/** B — Compact Talk/Chat control pad. */
class NallyWidgetPadProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) {
            val views = RemoteViews(context.packageName, R.layout.widget_nally_pad)
            views.setImageViewResource(R.id.widget_voice_icon, LucideR.drawable.lucide_ic_mic)
            views.setImageViewResource(R.id.widget_chat_icon, LucideR.drawable.lucide_ic_message_circle)
            views.setOnClickPendingIntent(R.id.widget_root, NallyWidgetClicks.openApp(context, 50 + id))
            views.setOnClickPendingIntent(R.id.widget_voice_btn, NallyWidgetClicks.openVoice(context, 60 + id))
            views.setOnClickPendingIntent(R.id.widget_chat_btn, NallyWidgetClicks.openApp(context, 70 + id))
            appWidgetManager.updateAppWidget(id, views)
        }
    }
}

/** C — Status strip showing wake state and a Talk action. */
class NallyWidgetStatusProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) {
            val views = RemoteViews(context.packageName, R.layout.widget_nally_status)
            views.setTextViewText(R.id.widget_status, NallyWidgetClicks.statusLabel(context))
            views.setTextViewText(R.id.widget_substatus, NallyWidgetClicks.wakeLabel(context))
            views.setOnClickPendingIntent(R.id.widget_root, NallyWidgetClicks.openApp(context, 80 + id))
            views.setOnClickPendingIntent(R.id.widget_voice_btn, NallyWidgetClicks.openVoice(context, 90 + id))
            appWidgetManager.updateAppWidget(id, views)
        }
    }
}

/** D — Conversation card with the latest synchronized Nally response. */
class NallyWidgetConversationProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        updateWidgets(context, appWidgetManager, appWidgetIds, fetch = true)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action != ACTION_REFRESH) return
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, NallyWidgetConversationProvider::class.java))
        updateWidgets(context, manager, ids, fetch = true)
    }

    private fun updateWidgets(
        context: Context,
        manager: AppWidgetManager,
        ids: IntArray,
        fetch: Boolean
    ) {
        if (ids.isEmpty()) return
        ids.forEach { id ->
            val views = baseViews(context, id)
            if (fetch) views.setTextViewText(R.id.widget_sync_status, "Syncing…")
            manager.updateAppWidget(id, views)
        }

        if (!fetch) return
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                val api = MobileApi(context.applicationContext)
                if (!api.isPaired) {
                    updateText(context, ids, "Pair Nally in the app to sync messages.", "Not paired")
                } else {
                    val snapshot = api.fetchMessages(0L)
                    val messages = snapshot.messages.filter {
                        it.role.equals("user", true) || it.role.equals("assistant", true)
                    }
                    val latest = messages.lastOrNull()
                    val label = if (latest?.role.equals("assistant", true)) "Latest from Nally" else "Latest message"
                    updateText(context, ids, latest?.text?.compactForWidget() ?: "Open Nally to start a conversation.", label)
                }
            } catch (_: Exception) {
                updateText(context, ids, "Tap Refresh to try again.", "Sync unavailable")
            } finally {
                pending.finish()
            }
        }
    }

    private fun baseViews(context: Context, id: Int): RemoteViews = RemoteViews(
        context.packageName,
        R.layout.widget_nally_conversation
    ).apply {
        setImageViewResource(R.id.widget_refresh_btn, LucideR.drawable.lucide_ic_refresh_cw)
        setOnClickPendingIntent(R.id.widget_root, NallyWidgetClicks.openApp(context, 100 + id))
        setOnClickPendingIntent(R.id.widget_voice_btn, NallyWidgetClicks.openVoice(context, 110 + id))
        setOnClickPendingIntent(R.id.widget_chat_btn, NallyWidgetClicks.openApp(context, 120 + id))
        setOnClickPendingIntent(R.id.widget_refresh_btn, refresh(context, 130 + id))
    }

    private fun updateText(context: Context, ids: IntArray, message: String, label: String) {
        val manager = AppWidgetManager.getInstance(context)
        ids.forEach { id ->
            val views = baseViews(context, id)
            views.setTextViewText(R.id.widget_latest_label, label)
            views.setTextViewText(R.id.widget_latest_message, message)
            views.setTextViewText(R.id.widget_sync_status, "Synced")
            manager.updateAppWidget(id, views)
        }
    }

    private fun refresh(context: Context, requestCode: Int): PendingIntent = PendingIntent.getBroadcast(
        context,
        requestCode,
        Intent(context, NallyWidgetConversationProvider::class.java).setAction(ACTION_REFRESH),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    private fun String.compactForWidget(): String = trim().replace(Regex("\\s+"), " ").let {
        if (it.length <= 220) it else it.take(217).trimEnd() + "…"
    }

    companion object {
        const val ACTION_REFRESH = "com.klyntech.nallyhermes.action.REFRESH_CONVERSATION_WIDGET"
    }
}

/** Legacy alias so existing home-screen instances keep working. */
class NallyWidgetProvider : NallyWidgetVoiceProvider()
