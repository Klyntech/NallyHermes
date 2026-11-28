package com.klyntech.nallyhermes.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.klyntech.nallyhermes.AppUpdateInfo
import com.klyntech.nallyhermes.AppUpdater
import kotlinx.coroutines.launch
import java.io.File

@Composable
internal fun AppUpdatePanel(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val updater = remember { AppUpdater(context) }
    val scope = rememberCoroutineScope()
    var update by remember { mutableStateOf<AppUpdateInfo?>(null) }
    var downloadedApk by remember { mutableStateOf<File?>(null) }
    var busy by remember { mutableStateOf(false) }
    var progress by remember { mutableStateOf<Float?>(null) }
    var message by remember { mutableStateOf("Checking for updates…") }

    fun check() {
        if (busy) return
        scope.launch {
            busy = true
            progress = null
            message = "Checking for updates…"
            try {
                update = updater.checkForUpdate()
                downloadedApk = null
                message = if (update == null) "You’re up to date." else "An update is ready to install."
            } catch (error: Exception) {
                message = error.message ?: "Could not check for updates."
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(Unit) { check() }

    fun downloadAndInstall() {
        val available = update ?: return
        scope.launch {
            busy = true
            try {
                val apk = downloadedApk ?: run {
                    message = "Downloading ${available.versionName}…"
                    updater.download(available) { downloaded, total ->
                        progress = total?.let { downloaded.toFloat() / it }
                    }
                }
                downloadedApk = apk
                progress = 1f
                if (updater.canInstallPackages()) {
                    updater.install(apk)
                    message = "Android’s installer opened. Approve the update to finish."
                } else {
                    message = "Allow NallyHermes to install updates, then tap Install again."
                    updater.openInstallPermissionSettings()
                }
            } catch (error: Exception) {
                message = error.message ?: "Could not download the update."
            } finally {
                busy = false
            }
        }
    }

    Surface(modifier = modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.42f)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("App Updates", style = MaterialTheme.typography.titleMedium)
            Text("Installed version ${updater.installedVersionName()}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(message, style = MaterialTheme.typography.bodyMedium)
            update?.let { available ->
                Text("Version ${available.versionName}", style = MaterialTheme.typography.titleSmall)
                Text(available.releaseNotes, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                available.sizeBytes?.let { Text(formatBytes(it), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            progress?.let { LinearProgressIndicator(progress = { it }, modifier = Modifier.fillMaxWidth()) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = ::check, enabled = !busy) {
                    if (busy && update == null) CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.padding(end = 8.dp))
                    Text("Check again")
                }
                if (update != null) {
                    Button(onClick = ::downloadAndInstall, enabled = !busy) {
                        Text(if (downloadedApk != null && !updater.canInstallPackages()) "Allow install" else "Download and install")
                    }
                }
            }
        }
    }
}

private fun formatBytes(bytes: Long): String = when {
    bytes >= 1024 * 1024 -> "%.1f MB".format(bytes / 1024f / 1024f)
    bytes >= 1024 -> "%.0f KB".format(bytes / 1024f)
    else -> "$bytes bytes"
}
