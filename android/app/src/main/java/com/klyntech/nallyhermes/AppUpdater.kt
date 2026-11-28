package com.klyntech.nallyhermes

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.IOException

internal data class AppUpdateInfo(
    val versionCode: Long,
    val versionName: String,
    val apkUrl: String,
    val releaseNotes: String,
    val publishedAt: String? = null,
    val sizeBytes: Long? = null
)

internal class AppUpdater(context: Context) {
    private val appContext = context.applicationContext
    private val http = OkHttpClient()

    suspend fun checkForUpdate(): AppUpdateInfo? = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(BuildConfig.UPDATE_MANIFEST_URL)
            .header("Accept", "application/json")
            .build()
        http.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw IOException("Update check failed (${response.code})")
            val body = response.body?.string() ?: throw IOException("Update manifest was empty")
            val json = JSONObject(body)
            val remote = AppUpdateInfo(
                versionCode = json.getLong("versionCode"),
                versionName = json.optString("versionName", "Unknown"),
                apkUrl = json.getString("apkUrl"),
                releaseNotes = json.optString("releaseNotes", "Bug fixes and improvements."),
                publishedAt = json.optString("publishedAt").takeIf { it.isNotBlank() },
                sizeBytes = json.optLong("sizeBytes").takeIf { it > 0L }
            )
            if (remote.versionCode > installedVersionCode()) remote else null
        }
    }

    suspend fun download(
        update: AppUpdateInfo,
        onProgress: (downloaded: Long, total: Long?) -> Unit = { _, _ -> }
    ): File = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(update.apkUrl).build()
        val destination = File(appContext.cacheDir, "updates/nallyhermes-${update.versionCode}.apk")
        destination.parentFile?.mkdirs()
        http.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw IOException("APK download failed (${response.code})")
            val body = response.body ?: throw IOException("APK download was empty")
            val total = body.contentLength().takeIf { it > 0L }
            var downloaded = 0L
            body.byteStream().use { input ->
                destination.outputStream().use { output ->
                    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                        downloaded += read
                        onProgress(downloaded, total)
                    }
                }
            }
        }
        destination
    }

    fun install(apk: File) {
        val uri = FileProvider.getUriForFile(
            appContext,
            "${BuildConfig.APPLICATION_ID}.fileprovider",
            apk
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        appContext.startActivity(intent)
    }

    fun canInstallPackages(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || appContext.packageManager.canRequestPackageInstalls()

    fun openInstallPermissionSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            appContext.startActivity(
                Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${appContext.packageName}")
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        }
    }

    fun installedVersionName(): String = appContext.packageManager
        .getPackageInfo(appContext.packageName, 0).versionName.orEmpty()

    private fun installedVersionCode(): Long {
        val info = appContext.packageManager.getPackageInfo(appContext.packageName, 0)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
    }
}
