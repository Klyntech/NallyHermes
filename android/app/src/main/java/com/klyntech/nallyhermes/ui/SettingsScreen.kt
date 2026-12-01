package com.klyntech.nallyhermes.ui

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.composables.icons.lucide.R as LucideR
import com.klyntech.nallyhermes.MobileApi
import com.klyntech.nallyhermes.NallyAssistant
import com.klyntech.nallyhermes.WakeWordPrefs
import com.klyntech.nallyhermes.WakeWordService
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
internal fun NallySettingsScreen(
    api: MobileApi,
    onUnlinked: () -> Unit,
    modifier: Modifier = Modifier
) {
    var busy by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf<String?>(null) }
    var identities by remember { mutableStateOf<List<MobileApi.LinkedIdentity>>(emptyList()) }
    var wakeWordEnabled by remember { mutableStateOf(false) }
    var showAppUpdates by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val scroll = rememberScrollState()
    val context = LocalContext.current

    fun startWakeWord() {
        val phrase = WakeWordService.wakePhrase(context)
        WakeWordPrefs.setEnabled(context, true)
        val ok = WakeWordService.start(context)
        wakeWordEnabled = ok && WakeWordPrefs.isEnabled(context)
        feedback = if (wakeWordEnabled) {
            "On-device $phrase is listening. Android shows its microphone indicator while an app listens for a wake word, and no ordinary app can hide it. For an indicator-free way in, set Nally as your default assistant. Listening pauses during live calls."
        } else {
            WakeWordPrefs.lastError ?: "Could not start wake word. Check microphone and notification permissions, then try again."
        }
    }

    val wakePermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        val micGranted = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val notificationsGranted = Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (micGranted && notificationsGranted) startWakeWord()
        else {
            WakeWordPrefs.setEnabled(context, false)
            wakeWordEnabled = false
            feedback = "Allow microphone and notification access to use wake word."
        }
    }

    LaunchedEffect(wakeWordEnabled) {
        if (wakeWordEnabled) {
            delay(1_000)
            if (!WakeWordPrefs.isEnabled(context)) {
                wakeWordEnabled = false
                feedback = WakeWordPrefs.lastError ?: "Wake word service stopped before listening could start."
            }
        }
    }

    LaunchedEffect(Unit) {
        try { identities = api.listIdentities() } catch (_: Exception) { }
        wakeWordEnabled = WakeWordPrefs.isEnabled(context)
        WakeWordPrefs.lastError?.let { feedback = it }
    }

    fun refreshIdentities() {
        scope.launch {
            try { identities = api.listIdentities() }
            catch (error: Exception) { feedback = error.message ?: "Could not refresh linked logins." }
        }
    }

    val googleLinked = identities.any { it.provider == "google" }
    val githubLinked = identities.any { it.provider == "github" }

    Column(
        modifier.fillMaxSize().verticalScroll(scroll).padding(horizontal = 18.dp).padding(bottom = 100.dp)
    ) {
        Text("Settings", Modifier.padding(top = 22.dp, bottom = 4.dp), style = MaterialTheme.typography.headlineLarge)
        Text(
            "Account, voice, and app preferences.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(22.dp))

        SectionLabel("App")
        SettingsGroup {
            SettingsRow(LucideR.drawable.lucide_ic_sun, "Appearance", "Dark") {
                feedback = "Nally uses its dark theme everywhere for now. A light theme is planned."
            }
            SettingsDivider()
            SettingsRow(LucideR.drawable.lucide_ic_layout_grid, "Widget", "Add from home screen") {
                feedback = "Long-press your home screen, open Widgets, and choose NallyHermes."
            }
            SettingsDivider()
            SettingsRow(LucideR.drawable.lucide_ic_download, "App updates", "Check for the latest build") {
                showAppUpdates = !showAppUpdates
            }
        }
        if (showAppUpdates) {
            Spacer(Modifier.height(10.dp))
            AppUpdatePanel()
        }

        Spacer(Modifier.height(20.dp))
        SectionLabel("Voice")
        SettingsGroup {
            SettingsRow(
                LucideR.drawable.lucide_ic_audio_lines,
                "Wake word",
                if (wakeWordEnabled) "On · say ${WakeWordService.wakePhrase(context)}" else "Off",
                trailing = if (wakeWordEnabled) "On" else "Off"
            ) {
                val next = !wakeWordEnabled
                if (next) {
                    val missing = buildList {
                        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                            add(Manifest.permission.RECORD_AUDIO)
                        }
                        if (Build.VERSION.SDK_INT >= 33 &&
                            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                        ) {
                            add(Manifest.permission.POST_NOTIFICATIONS)
                        }
                    }
                    if (missing.isEmpty()) startWakeWord()
                    else wakePermissionLauncher.launch(missing.toTypedArray())
                } else {
                    wakeWordEnabled = false
                    WakeWordPrefs.setEnabled(context, false)
                    WakeWordService.stop(context)
                    feedback = "Wake word off."
                }
            }
            SettingsDivider()
            SettingsRow(
                LucideR.drawable.lucide_ic_smartphone,
                "Default assistant",
                if (NallyAssistant.isDefaultAssistant(context)) "Nally · power button and gestures" else "Not set · opens Nally with no mic indicator",
                trailing = if (NallyAssistant.isDefaultAssistant(context)) "On" else "Set"
            ) {
                NallyAssistant.openAssistantSettings(context)
                feedback = "Choose Nally under Digital assistant app. Nally then opens straight into a call, with no microphone in use while idle."
            }
        }

        Spacer(Modifier.height(20.dp))
        SectionLabel("Account")
        SettingsGroup {
            SettingsRow(LucideR.drawable.lucide_ic_smartphone, "Telegram", "Linked · sync both ways") {
                feedback = "Telegram is your primary identity for this device."
            }
            SettingsDivider()
            SettingsRow(
                LucideR.drawable.lucide_ic_link,
                "Google",
                identities.firstOrNull { it.provider == "google" }?.email ?: if (googleLinked) "Linked" else "Not linked",
                trailing = if (googleLinked) "Unlink" else "Link"
            ) {
                if (googleLinked) {
                    scope.launch {
                        busy = true; feedback = null
                        try { api.unlinkIdentity("google"); refreshIdentities(); feedback = "Google unlinked." }
                        catch (e: Exception) { feedback = e.message ?: "Could not unlink Google." }
                        finally { busy = false }
                    }
                } else feedback = "To link Google, send /linknallyaccount to Nally in Telegram, then tap Continue with Google."
            }
            SettingsDivider()
            SettingsRow(
                LucideR.drawable.lucide_ic_link,
                "GitHub",
                identities.firstOrNull { it.provider == "github" }?.displayName
                    ?: identities.firstOrNull { it.provider == "github" }?.email
                    ?: if (githubLinked) "Linked" else "Not linked",
                trailing = if (githubLinked) "Unlink" else "Link"
            ) {
                if (githubLinked) {
                    scope.launch {
                        busy = true; feedback = null
                        try { api.unlinkIdentity("github"); refreshIdentities(); feedback = "GitHub unlinked." }
                        catch (e: Exception) { feedback = e.message ?: "Could not unlink GitHub." }
                        finally { busy = false }
                    }
                } else feedback = "To link GitHub, send /linknallyaccount to Nally in Telegram, then tap Continue with GitHub."
            }
            SettingsDivider()
            SettingsRow(
                LucideR.drawable.lucide_ic_log_out,
                "Unlink this device",
                "Sign out and clear token",
                destructive = true
            ) {
                if (busy) return@SettingsRow
                scope.launch {
                    busy = true; feedback = null
                    try { api.revoke(); onUnlinked() }
                    catch (e: Exception) { feedback = e.message ?: "Could not unlink." }
                    finally { busy = false }
                }
            }
        }

        feedback?.let {
            Spacer(Modifier.height(14.dp))
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }

        Spacer(Modifier.height(20.dp))
        SectionLabel("About")
        SettingsGroup {
            SettingsRow(LucideR.drawable.lucide_ic_settings_2, "NallyHermes Android", "Native Compose") {
                feedback = "NallyHermes for Android"
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = 6.dp, bottom = 8.dp, top = 2.dp)
    )
}

@Composable
private fun SettingsGroup(content: @Composable ColumnScope.() -> Unit) {
    Surface(
        color = MaterialTheme.colorScheme.surface.copy(alpha = 0.94f),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.fillMaxWidth(), content = content)
    }
}

@Composable
private fun SettingsDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 56.dp),
        color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.35f)
    )
}

@Composable
private fun SettingsRow(
    iconRes: Int,
    title: String,
    subtitle: String? = null,
    trailing: String? = null,
    destructive: Boolean = false,
    onClick: () -> Unit
) {
    val interaction = remember { MutableInteractionSource() }
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(interactionSource = interaction, indication = null, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(
            Modifier
                .size(36.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f)),
            contentAlignment = Alignment.Center
        ) {
            NallyIcon(
                iconRes,
                null,
                if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                Modifier.size(20.dp)
            )
        }
        Column(Modifier.weight(1f)) {
            Text(
                title,
                style = MaterialTheme.typography.titleSmall,
                color = if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
            )
            if (!subtitle.isNullOrBlank()) {
                Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (!trailing.isNullOrBlank()) {
            Text(trailing, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
        } else {
            NallyIcon(
                LucideR.drawable.lucide_ic_chevron_right,
                null,
                MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f),
                Modifier.size(18.dp)
            )
        }
    }
}
