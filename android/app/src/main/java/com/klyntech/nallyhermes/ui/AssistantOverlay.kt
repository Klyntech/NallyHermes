package com.klyntech.nallyhermes.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Send
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInParent
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.klyntech.nallyhermes.MobileApi
import kotlinx.coroutines.launch
import java.util.UUID

private val OverlayBackground = Color(0xF20D0E10)
private val OverlaySurface = Color(0xF21B1D21)
private val OverlayBorder = Color(0xFF343943)
private val OverlayText = Color(0xFFECEBE6)
private val OverlayHint = Color(0xFF969CA6)

/** Compact assistant UI hosted by VoiceInteractionSession. */
@Composable
internal fun AssistantOverlay(
    api: MobileApi,
    onTouchBoundsChanged: (List<IntRect>) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    var expanded by remember { mutableStateOf(false) }
    var draft by remember { mutableStateOf("") }
    var sentNotice by remember { mutableStateOf<String?>(null) }
    var orbX by remember { mutableFloatStateOf(Float.NaN) }
    var orbY by remember { mutableFloatStateOf(Float.NaN) }
    var containerSize by remember { mutableStateOf(IntSize.Zero) }
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val orbSizePx = with(density) { 120.dp.toPx() }
    val edgeMarginPx = with(density) { 16.dp.toPx() }
    val state = VoiceCallManager.state
    val level = VoiceCallManager.audioLevel
    val muted = VoiceCallManager.muted

    LaunchedEffect(containerSize, orbX, orbY) {
        if (containerSize == IntSize.Zero) return@LaunchedEffect
        val x = if (orbX.isNaN()) containerSize.width - orbSizePx - edgeMarginPx else orbX
        val y = if (orbY.isNaN()) containerSize.height * 0.42f else orbY
        val maxX = (containerSize.width - orbSizePx - edgeMarginPx).coerceAtLeast(edgeMarginPx)
        val maxY = (containerSize.height - orbSizePx - edgeMarginPx).coerceAtLeast(edgeMarginPx)
        if (orbX.isNaN()) orbX = x.coerceIn(edgeMarginPx, maxX)
        if (orbY.isNaN()) orbY = y.coerceIn(edgeMarginPx, maxY)
    }

    Box(
        modifier
            .imePadding()
            .onGloballyPositioned { containerSize = it.size }
    ) {
        if (expanded) {
            Column(
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp))
                    .background(OverlayBackground)
                    .border(1.dp, OverlayBorder, RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp))
                    .navigationBarsPadding()
                    .padding(start = 18.dp, end = 18.dp, top = 14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(
                    Modifier
                        .align(Alignment.CenterHorizontally)
                        .size(width = 42.dp, height = 4.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(OverlayHint.copy(alpha = 0.65f))
                )
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text("Nally", color = OverlayText, fontSize = 18.sp)
                        Text(assistantStatus(state), color = OverlayHint, fontSize = 12.sp)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        IconButton(onClick = { VoiceCallManager.toggleMute() }) {
                            Icon(
                                if (muted) Icons.Filled.MicOff else Icons.Filled.Mic,
                                contentDescription = if (muted) "Unmute microphone" else "Mute microphone",
                                tint = if (muted) Color(0xFFE07A6A) else OverlayText
                            )
                        }
                        IconButton(onClick = { expanded = false }) {
                            Icon(Icons.Filled.KeyboardArrowDown, "Minimize Nally", tint = OverlayText)
                        }
                    }
                }
                if (!sentNotice.isNullOrBlank()) {
                    Text(sentNotice.orEmpty(), color = OverlayHint, fontSize = 12.sp)
                }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(18.dp))
                        .background(OverlaySurface)
                        .border(1.dp, OverlayBorder, RoundedCornerShape(18.dp))
                        .padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    BasicTextField(
                        value = draft,
                        onValueChange = { draft = it; sentNotice = null },
                        modifier = Modifier.weight(1f).padding(vertical = 10.dp),
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        textStyle = TextStyle(color = OverlayText, fontSize = 16.sp),
                        decorationBox = { inner ->
                            if (draft.isBlank()) Text("Message Nally…", color = OverlayHint, fontSize = 16.sp)
                            inner()
                        }
                    )
                    IconButton(
                        onClick = {
                            val message = draft.trim()
                            if (message.isEmpty()) return@IconButton
                            draft = ""
                            sentNotice = "Sending…"
                            scope.launch {
                                runCatching {
                                    api.sendMessage(UUID.randomUUID().toString(), message)
                                }.onSuccess {
                                    sentNotice = "Sent to Nally"
                                }.onFailure {
                                    sentNotice = it.message ?: "Message could not be sent"
                                }
                            }
                        }
                    ) {
                        Icon(Icons.Filled.Send, "Send message", tint = OverlayText)
                    }
                }
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Tap the orb to minimize", color = OverlayHint, fontSize = 12.sp)
                    Text(
                        "End",
                        color = Color(0xFFE07A6A),
                        fontSize = 13.sp,
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color(0x331F1513))
                            .clickable { VoiceCallManager.end(); onDismiss() }
                            .padding(horizontal = 14.dp, vertical = 8.dp)
                    )
                }
                Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
            }
        }

        val maxX = (containerSize.width - orbSizePx - edgeMarginPx).coerceAtLeast(edgeMarginPx)
        val maxY = (containerSize.height - orbSizePx - edgeMarginPx).coerceAtLeast(edgeMarginPx)
        val currentX = (if (orbX.isNaN()) edgeMarginPx else orbX).coerceIn(edgeMarginPx, maxX)
        val currentY = (if (orbY.isNaN()) edgeMarginPx else orbY).coerceIn(edgeMarginPx, maxY)
        Box(
            Modifier
                .offset { IntOffset(currentX.toInt(), currentY.toInt()) }
                .size(120.dp)
                .onGloballyPositioned { coordinates ->
                    val orb = coordinates.boundsInParent()
                    val orbRect = IntRect(orb.left.toInt(), orb.top.toInt(), orb.right.toInt(), orb.bottom.toInt())
                    val panelRect = IntRect(0, (containerSize.height * 0.62f).toInt(), containerSize.width, containerSize.height)
                    onTouchBoundsChanged(if (expanded) listOf(orbRect, panelRect) else listOf(orbRect))
                }
                .pointerInput(containerSize) {
                    detectDragGestures(
                        onDragEnd = {
                            val x = currentX.coerceIn(edgeMarginPx, maxX)
                            orbX = if (x < containerSize.width / 2f) edgeMarginPx else maxX
                            orbY = currentY.coerceIn(edgeMarginPx, maxY)
                        },
                        onDrag = { change, dragAmount ->
                            change.consume()
                            orbX = (if (orbX.isNaN()) currentX else orbX) + dragAmount.x
                            orbY = (if (orbY.isNaN()) currentY else orbY) + dragAmount.y
                        }
                    )
                }
                .clickable { expanded = !expanded }
        ) {
            AssistantOrb(state, level)
        }
    }
}

private fun assistantStatus(state: VoiceUiState): String = when (state) {
    VoiceUiState.Speaking -> "Speaking"
    VoiceUiState.Thinking, VoiceUiState.Tool -> "Thinking"
    VoiceUiState.Connecting -> "Connecting…"
    VoiceUiState.Reconnecting -> "Reconnecting…"
    VoiceUiState.Denied -> "Microphone access needed"
    else -> "Listening"
}

@Composable
private fun AssistantOrb(state: VoiceUiState, level: Float) {
    val (tint, deep) = when (state) {
        VoiceUiState.Listening, VoiceUiState.Interrupted -> Color(0xFF8FB8D8) to Color(0xFF0E2236)
        VoiceUiState.Thinking, VoiceUiState.Tool -> Color(0xFFA9A4C9) to Color(0xFF1A1630)
        VoiceUiState.Speaking -> Color(0xFFE8B98A) to Color(0xFF2A1A0C)
        VoiceUiState.Connecting -> Color(0xFF7A8596) to Color(0xFF14171C)
        VoiceUiState.Reconnecting -> Color(0xFF5C6470) to Color(0xFF131519)
        VoiceUiState.Denied, VoiceUiState.Ended -> Color(0xFF3A4048) to Color(0xFF101216)
        VoiceUiState.Ready -> Color(0xFF6B7585) to Color(0xFF14171C)
    }
    val glow = tint.copy(alpha = (0.72f + level.coerceIn(0f, 1f) * 0.25f).coerceAtMost(0.97f))
    Box(Modifier.size(120.dp), contentAlignment = Alignment.Center) {
        Box(
            Modifier
                .size(120.dp)
                .clip(CircleShape)
                .background(Brush.radialGradient(listOf(glow, deep.copy(alpha = 0.92f), Color.Transparent)))
                .border(1.dp, tint.copy(alpha = 0.42f), CircleShape)
        )
        Box(
            Modifier
                .size(86.dp)
                .clip(CircleShape)
                .background(Brush.radialGradient(listOf(tint.copy(alpha = 0.88f), deep)))
        )
    }
}
