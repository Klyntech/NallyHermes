package com.klyntech.nallyhermes.ui

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.composables.icons.lucide.R as LucideR
import com.klyntech.nallyhermes.MobileApi
import com.klyntech.nallyhermes.R
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val AuthCanvas = Color(0xFF07080A)
private val AuthMuted = Color(0xFF9A9E96)
private val AuthSoft = Color(0xFFB8BDB4)
private val AuthSage = Color(0xFFA3B18A)
private val AuthSageDeep = Color(0xFF7D8F69)
private val TelegramBlue = Color(0xFF2AABEE)

@Composable
internal fun NallyLoginScreen(
    busy: Boolean,
    feedback: String?,
    onLogin: () -> Unit,
    onUseCode: () -> Unit,
    onOAuthLogin: (String) -> Unit
) {
    // Calm entrance: the bloom is already alive, then the content settles in over it.
    var contentVisible by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { contentVisible = true }
    val contentAlpha by animateFloatAsState(
        targetValue = if (contentVisible) 1f else 0f,
        animationSpec = tween(700, easing = FastOutSlowInEasing),
        label = "loginContentAlpha"
    )
    val contentRise by animateFloatAsState(
        targetValue = if (contentVisible) 0f else 18f,
        animationSpec = tween(750, easing = FastOutSlowInEasing),
        label = "loginContentRise"
    )

    Box(Modifier.fillMaxSize().background(AuthCanvas)) {
        BloomLoginBackdrop()
        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 28.dp)
                .graphicsLayer {
                    alpha = contentAlpha
                    translationY = contentRise
                }
        ) {
            Spacer(Modifier.height(28.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(
                    Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(11.dp))
                        .background(Color.White.copy(alpha = 0.10f))
                        .border(1.dp, Color.White.copy(alpha = 0.18f), RoundedCornerShape(11.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    NallyIcon(LucideR.drawable.lucide_ic_sparkles, null, Color.White, Modifier.size(18.dp))
                }
                Text(
                    "NallyHermes",
                    style = MaterialTheme.typography.titleMedium,
                    color = Color.White,
                    fontWeight = FontWeight.SemiBold
                )
            }

            Spacer(Modifier.weight(1f))

            Text(
                "Think clearly.\nAct with Nally.",
                style = MaterialTheme.typography.displayMedium.copy(
                    fontSize = 36.sp,
                    lineHeight = 42.sp,
                    letterSpacing = (-0.9).sp,
                    fontWeight = FontWeight.SemiBold
                ),
                color = Color.White
            )
            Spacer(Modifier.height(14.dp))
            Text(
                "Sign in to pick up where you left off. Your conversations stay in sync across devices.",
                style = MaterialTheme.typography.bodyLarge.copy(lineHeight = 24.sp),
                color = Color.White.copy(alpha = 0.68f)
            )

            Spacer(Modifier.height(36.dp))

            val pressScale by animateFloatAsState(
                targetValue = if (busy) 0.98f else 1f,
                animationSpec = tween(180, easing = FastOutSlowInEasing),
                label = "loginCtaScale"
            )
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(56.dp)
                    .graphicsLayer { scaleX = pressScale; scaleY = pressScale }
                    .clip(CircleShape)
                    .background(Brush.horizontalGradient(listOf(TelegramBlue, Color(0xFF1B92D1))))
                    .clickable(enabled = !busy, onClick = onLogin),
                contentAlignment = Alignment.Center
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    NallyIcon(LucideR.drawable.lucide_ic_send, null, Color.White, Modifier.size(18.dp))
                    Text(
                        if (busy) "Connecting…" else "Continue with Telegram",
                        style = MaterialTheme.typography.titleSmall,
                        color = Color.White,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            feedback?.let {
                Spacer(Modifier.height(12.dp))
                Text(it, style = MaterialTheme.typography.bodySmall, color = Color(0xFFFF8A80))
            }

            Spacer(Modifier.height(22.dp))

            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f).height(1.dp).background(Color.White.copy(alpha = 0.12f)))
                Text("  or continue with  ", style = MaterialTheme.typography.labelSmall, color = AuthMuted)
                Box(Modifier.weight(1f).height(1.dp).background(Color.White.copy(alpha = 0.12f)))
            }

            Spacer(Modifier.height(16.dp))

            var providerNote by remember { mutableStateOf<String?>(null) }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                LoginProviderChip(
                    label = "Google",
                    enabled = !busy,
                    modifier = Modifier.weight(1f),
                    onClick = {
                        providerNote = "Finish signing in in your browser, then come back to Nally."
                        onOAuthLogin("google")
                    }
                ) {
                    Image(
                        painter = painterResource(R.drawable.ic_google_brand),
                        contentDescription = "Google",
                        modifier = Modifier.size(18.dp)
                    )
                }
                LoginProviderChip(
                    label = "GitHub",
                    enabled = !busy,
                    modifier = Modifier.weight(1f),
                    onClick = {
                        providerNote = "Finish signing in in your browser, then come back to Nally."
                        onOAuthLogin("github")
                    }
                ) {
                    Image(
                        painter = painterResource(R.drawable.ic_github_brand),
                        contentDescription = "GitHub",
                        colorFilter = ColorFilter.tint(Color.White),
                        modifier = Modifier.size(18.dp)
                    )
                }
                LoginProviderChip(
                    label = "Email",
                    enabled = !busy,
                    modifier = Modifier.weight(1f),
                    onClick = { providerNote = "Email sign-in is coming in a later build." }
                ) {
                    Image(
                        painter = painterResource(R.drawable.ic_email_brand),
                        contentDescription = "Email",
                        modifier = Modifier.size(18.dp)
                    )
                }
            }

            providerNote?.let {
                Spacer(Modifier.height(10.dp))
                Text(it, style = MaterialTheme.typography.bodySmall, color = AuthSoft)
            }

            Spacer(Modifier.height(16.dp))

            Text(
                "Use a one-time code instead",
                style = MaterialTheme.typography.bodyMedium,
                color = AuthSoft,
                modifier = Modifier
                    .align(Alignment.CenterHorizontally)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(enabled = !busy, onClick = onUseCode)
                    .padding(horizontal = 12.dp, vertical = 8.dp)
            )

            Spacer(Modifier.height(28.dp))

            Row(
                Modifier.align(Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                NallyIcon(LucideR.drawable.lucide_ic_shield_check, null, AuthSageDeep, Modifier.size(14.dp))
                Text(
                    "Secure · private · synced",
                    style = MaterialTheme.typography.labelSmall,
                    color = AuthMuted.copy(alpha = 0.9f)
                )
            }
            Spacer(Modifier.height(20.dp))
        }
    }
}

@Composable
private fun LoginProviderChip(
    label: String,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
    icon: @Composable () -> Unit
) {
    val interaction = remember { MutableInteractionSource() }
    Column(
        modifier
            .clip(RoundedCornerShape(16.dp))
            .background(Color.White.copy(alpha = 0.08f))
            .border(1.dp, Color.White.copy(alpha = 0.14f), RoundedCornerShape(16.dp))
            .clickable(enabled = enabled, interactionSource = interaction, indication = null, onClick = onClick)
            .padding(vertical = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        icon()
        Text(
            label,
            style = MaterialTheme.typography.labelMedium,
            color = Color.White.copy(alpha = 0.9f),
            fontWeight = FontWeight.Medium
        )
    }
}

@Composable
internal fun NallyWelcomeBackScreen() {
    var showSecondLine by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(700)
        showSecondLine = true
    }
    val alpha0 by animateFloatAsState(1f, tween(900, easing = FastOutSlowInEasing), label = "welcomeLine0")
    val alpha1 by animateFloatAsState(
        if (showSecondLine) 1f else 0f, tween(900, easing = FastOutSlowInEasing), label = "welcomeLine1"
    )
    val rise1 by animateFloatAsState(
        if (showSecondLine) 0f else 14f, tween(900, easing = FastOutSlowInEasing), label = "rise1"
    )
    Box(Modifier.fillMaxSize().background(AuthCanvas), contentAlignment = Alignment.Center) {
        BloomLoginBackdrop()
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier.statusBarsPadding().navigationBarsPadding().padding(horizontal = 36.dp)
        ) {
            Text(
                "Welcome back",
                style = MaterialTheme.typography.headlineLarge.copy(fontSize = 30.sp, letterSpacing = (-0.4).sp),
                color = Color.White,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.graphicsLayer { alpha = alpha0 }
            )
            Spacer(Modifier.height(10.dp))
            Text(
                "Let’s get things sorted",
                style = MaterialTheme.typography.titleMedium,
                color = AuthSoft,
                modifier = Modifier.graphicsLayer { alpha = alpha1; translationY = rise1 }
            )
            Spacer(Modifier.height(28.dp))
            NallySpinner(Modifier.size(28.dp))
        }
    }
}

@Composable
internal fun NallySyncScreen() {
    val headlines = remember {
        listOf(
            "Syncing your conversations…",
            "Pulling your latest messages…",
            "Securing your session…",
            "Almost there…"
        )
    }
    var index by remember { mutableStateOf(0) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(2_800)
            index = (index + 1) % headlines.size
        }
    }
    Box(Modifier.fillMaxSize().background(AuthCanvas), contentAlignment = Alignment.Center) {
        BloomLoginBackdrop()
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier.statusBarsPadding().navigationBarsPadding().padding(horizontal = 36.dp)
        ) {
            NallySpinner(Modifier.size(56.dp))
            Spacer(Modifier.height(28.dp))
            Text(
                headlines[index],
                style = MaterialTheme.typography.titleLarge,
                color = Color.White,
                fontWeight = FontWeight.SemiBold
            )
            Spacer(Modifier.height(10.dp))
            Text(
                "This only takes a moment. You’ll land in your chat automatically.",
                style = MaterialTheme.typography.bodyMedium,
                color = Color.White.copy(alpha = 0.62f)
            )
        }
    }
}

@Composable
private fun NallySpinner(modifier: Modifier = Modifier) {
    val transition = rememberInfiniteTransition(label = "spinner")
    val rotation by transition.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(tween(1_050, easing = LinearEasing), RepeatMode.Restart),
        label = "spin"
    )
    val accent = MaterialTheme.colorScheme.primary
    Canvas(modifier) {
        val stroke = size.minDimension * 0.09f
        val inset = stroke / 2f
        val arcSize = Size(size.width - stroke, size.height - stroke)
        val topLeft = Offset(inset, inset)
        drawArc(
            color = Color.White.copy(alpha = 0.12f), startAngle = 0f, sweepAngle = 360f, useCenter = false,
            topLeft = topLeft, size = arcSize, style = Stroke(width = stroke, cap = StrokeCap.Round)
        )
        drawArc(
            color = accent, startAngle = rotation, sweepAngle = 88f, useCenter = false,
            topLeft = topLeft, size = arcSize, style = Stroke(width = stroke, cap = StrokeCap.Round)
        )
        drawArc(
            color = accent.copy(alpha = 0.28f), startAngle = rotation - 42f, sweepAngle = 36f, useCenter = false,
            topLeft = topLeft, size = arcSize, style = Stroke(width = stroke * 0.85f, cap = StrokeCap.Round)
        )
    }
}

@Composable
internal fun NallyPairingScreen(
    api: MobileApi,
    busy: Boolean,
    feedback: String?,
    onBusyChange: (Boolean) -> Unit,
    onFeedback: (String?) -> Unit,
    onConnected: () -> Unit,
    onBack: () -> Unit
) {
    var pairingCode by rememberSaveable { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    Box(Modifier.fillMaxSize().background(AuthCanvas)) {
        BloomLoginBackdrop()
        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .imePadding()
                .navigationBarsPadding()
                .padding(horizontal = 25.dp, vertical = 22.dp),
            verticalArrangement = Arrangement.Center
        ) {
            TextButton(onClick = onBack) { Text("‹  Back to sign in", color = Color.White.copy(alpha = 0.85f)) }
            Spacer(Modifier.height(15.dp))
            Text(
                "Connect with a\none-time code",
                style = MaterialTheme.typography.headlineLarge,
                color = Color.White
            )
            Spacer(Modifier.height(10.dp))
            Text(
                "In your private NallyHermes Telegram chat, send /mobile. Enter the code here within five minutes.",
                style = MaterialTheme.typography.bodyMedium,
                color = Color.White.copy(alpha = 0.68f)
            )
            Spacer(Modifier.height(23.dp))
            OutlinedTextField(
                value = pairingCode,
                onValueChange = { pairingCode = it.filter(Char::isDigit).take(10) },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("10-digit code") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done)
            )
            Spacer(Modifier.height(12.dp))
            Button(
                onClick = {
                    scope.launch {
                        onBusyChange(true)
                        onFeedback(null)
                        try {
                            api.pair(pairingCode)
                            pairingCode = ""
                            onConnected()
                        } catch (error: Exception) {
                            onFeedback(error.message ?: "Pairing could not be completed. Please try again.")
                        } finally {
                            onBusyChange(false)
                        }
                    }
                },
                enabled = pairingCode.length == 10 && !busy,
                modifier = Modifier.fillMaxWidth().height(52.dp)
            ) { Text(if (busy) "Connecting…" else "Connect securely") }
            feedback?.let {
                Spacer(Modifier.height(11.dp))
                Text(it, style = MaterialTheme.typography.bodySmall, color = Color(0xFFFF8A80))
            }
            Spacer(Modifier.height(13.dp))
            Text(
                "The code works once. Your messages sync with the same private chat.",
                style = MaterialTheme.typography.labelSmall,
                color = Color.White.copy(alpha = 0.55f)
            )
        }
    }
}
