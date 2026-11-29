package com.klyntech.nallyhermes.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInParent
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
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
    var expanded by remember { mutableStateOf(false) }
    var draft by remember { mutableStateOf("") }
    var sentNotice by remember { mutableStateOf<String?>(null) }
    var orbX by remember { mutableFloatStateOf(Float.NaN) }
    var orbY by remember { mutableFloatStateOf(Float.NaN) }
    var containerSize by remember { mutableStateOf(IntSize.Zero) }
    var panelRect by remember { mutableStateOf<IntRect?>(null) }
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val orbSizePx = with(density) { 90.dp.toPx() }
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
                    .padding(horizontal = 16.dp)
                    .navigationBarsPadding()
                    .onGloballyPositioned { coordinates ->
                        val bounds = coordinates.boundsInParent()
                        panelRect = IntRect(bounds.left.toInt(), bounds.top.toInt(), bounds.right.toInt(), bounds.bottom.toInt())
                    }
                    .padding(bottom = 10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text("Nally", color = OverlayText, fontSize = 14.sp)
                        Text(assistantStatus(state), color = OverlayHint, fontSize = 11.sp)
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
                        IconButton(onClick = { VoiceCallManager.end(); onDismiss() }) {
                            Icon(Icons.Filled.Close, "End Nally", tint = Color(0xFFE07A6A))
                        }
                    }
                }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(30.dp))
                        .background(OverlaySurface.copy(alpha = 0.98f))
                        .border(1.dp, OverlayBorder, RoundedCornerShape(30.dp))
                        .padding(horizontal = 8.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    IconButton(onClick = { sentNotice = "Nally tools are available in the full app." }) {
                        Icon(Icons.Filled.Add, "Show Nally tools", tint = OverlayHint)
                    }
                    BasicTextField(
                        value = draft,
                        onValueChange = { draft = it; sentNotice = null },
                        modifier = Modifier.weight(1f).padding(horizontal = 6.dp, vertical = 9.dp),
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        textStyle = TextStyle(color = OverlayText, fontSize = 16.sp),
                        decorationBox = { inner ->
                            if (draft.isBlank()) Text("Message Nally…", color = OverlayHint, fontSize = 16.sp)
                            inner()
                        }
                    )
                    if (draft.isBlank()) {
                        IconButton(onClick = { VoiceCallManager.toggleMute() }) {
                            Icon(
                                if (muted) Icons.Filled.MicOff else Icons.Filled.Mic,
                                contentDescription = if (muted) "Unmute microphone" else "Mute microphone",
                                tint = if (muted) Color(0xFFE07A6A) else OverlayText
                            )
                        }
                    } else {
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
                }
                if (!sentNotice.isNullOrBlank()) Text(sentNotice.orEmpty(), color = OverlayHint, fontSize = 11.sp)
            }
        }

        val maxX = (containerSize.width - orbSizePx - edgeMarginPx).coerceAtLeast(edgeMarginPx)
        val maxY = (containerSize.height - orbSizePx - edgeMarginPx).coerceAtLeast(edgeMarginPx)
        val currentX = (if (orbX.isNaN()) edgeMarginPx else orbX).coerceIn(edgeMarginPx, maxX)
        val currentY = (if (orbY.isNaN()) edgeMarginPx else orbY).coerceIn(edgeMarginPx, maxY)
        Box(
            Modifier
                .offset { IntOffset(currentX.toInt(), currentY.toInt()) }
                .size(90.dp)
                .onGloballyPositioned { coordinates ->
                    val orb = coordinates.boundsInParent()
                    val orbRect = IntRect(orb.left.toInt(), orb.top.toInt(), orb.right.toInt(), orb.bottom.toInt())
                    onTouchBoundsChanged(if (expanded) listOfNotNull(orbRect, panelRect) else listOf(orbRect))
                }
                .pointerInput(containerSize, orbSizePx) {
                    detectDragGestures(
                        onDragEnd = {
                            // Keep the orb reachable without covering the whole app after a drag.
                            val x = currentX.coerceIn(edgeMarginPx, maxX)
                            orbX = if (x < containerSize.width / 2f) edgeMarginPx else maxX
                            orbY = currentY.coerceIn(edgeMarginPx, maxY)
                        },
                        onDragCancel = {
                            orbX = currentX
                            orbY = currentY
                        },
                        onDrag = { change, dragAmount ->
                            change.consume()
                            orbX = ((if (orbX.isNaN()) currentX else orbX) + dragAmount.x)
                                .coerceIn(edgeMarginPx, maxX)
                            orbY = ((if (orbY.isNaN()) currentY else orbY) + dragAmount.y)
                                .coerceIn(edgeMarginPx, maxY)
                        }
                    )
                }
                .clickable { expanded = !expanded }
        ) {
            VoiceOrb(state, level, Modifier.size(90.dp))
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
