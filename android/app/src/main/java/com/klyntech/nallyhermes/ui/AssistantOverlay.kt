package com.klyntech.nallyhermes.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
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
import com.klyntech.nallyhermes.SyncedMessage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

private val OverlayBackground = Color(0xF20D0E10)
private val OverlaySurface = Color(0xF21B1D21)
private val OverlayBorder = Color(0xFF343943)
private val OverlayText = Color(0xFFECEBE6)
private val OverlayHint = Color(0xFF969CA6)
private val UserBubble = Color(0xFF2D3540)
private val NallyBubble = Color(0xFF202328)

private data class OverlayMessage(
    val id: String,
    val role: String,
    val text: String
)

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
    val conversation = remember { androidx.compose.runtime.mutableStateListOf<OverlayMessage>() }
    val knownServerIds = remember { mutableSetOf<String>() }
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

    fun appendMessage(message: OverlayMessage) {
        if (message.text.isBlank() || conversation.any { it.id == message.id }) return
        conversation.add(message)
        while (conversation.size > MAX_VISIBLE_MESSAGES) conversation.removeAt(0)
    }

    fun appendServerMessages(messages: List<SyncedMessage>, showMessages: Boolean = true) {
        messages.forEach { message ->
            knownServerIds.add(message.id)
            if (!showMessages) return@forEach
            val role = message.role.lowercase()
            if (role != "user" && role != "assistant") return@forEach
            // The local user bubble is shown immediately. Do not duplicate it when
            // the server's synchronized copy arrives on the next poll.
            if (role == "user" && conversation.any { it.role == "user" && it.text == message.text }) return@forEach
            appendMessage(OverlayMessage(message.id, role, message.text))
        }
    }

    LaunchedEffect(Unit) {
        runCatching { api.fetchMessages(0L) }
            .onSuccess { snapshot ->
                appendServerMessages(snapshot.messages, showMessages = false)
                snapshot.messages
                    .filter { it.role.equals("user", true) || it.role.equals("assistant", true) }
                    .takeLast(MAX_VISIBLE_MESSAGES)
                    .forEach { message -> appendMessage(OverlayMessage(message.id, message.role.lowercase(), message.text)) }
            }
    }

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
        AnimatedVisibility(
            visible = expanded,
            enter = fadeIn(tween(180, easing = FastOutSlowInEasing)) +
                expandVertically(expandFrom = Alignment.Bottom, animationSpec = tween(280, easing = FastOutSlowInEasing)) +
                scaleIn(
                    initialScale = 0.94f,
                    transformOrigin = TransformOrigin(0.5f, 1f),
                    animationSpec = tween(280, easing = FastOutSlowInEasing)
                ),
            exit = fadeOut(tween(130, easing = FastOutSlowInEasing)) +
                shrinkVertically(shrinkTowards = Alignment.Bottom, animationSpec = tween(220, easing = FastOutSlowInEasing)) +
                scaleOut(
                    targetScale = 0.94f,
                    transformOrigin = TransformOrigin(0.5f, 1f),
                    animationSpec = tween(220, easing = FastOutSlowInEasing)
                ),
            modifier = Modifier.align(Alignment.BottomCenter)
        ) {
            Column(
                Modifier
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

                if (conversation.isNotEmpty()) {
                    LazyColumn(
                        modifier = Modifier.fillMaxWidth().heightIn(max = 230.dp),
                        verticalArrangement = Arrangement.spacedBy(7.dp)
                    ) {
                        items(conversation, key = { it.id }) { message ->
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = if (message.role == "user") Arrangement.End else Arrangement.Start
                            ) {
                                Text(
                                    message.text,
                                    color = OverlayText,
                                    fontSize = 14.sp,
                                    lineHeight = 19.sp,
                                    modifier = Modifier
                                        .fillMaxWidth(0.86f)
                                        .clip(RoundedCornerShape(16.dp))
                                        .background(if (message.role == "user") UserBubble else NallyBubble)
                                        .padding(horizontal = 13.dp, vertical = 9.dp)
                                )
                            }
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
                                appendMessage(OverlayMessage("local-${UUID.randomUUID()}", "user", message))
                                scope.launch {
                                    runCatching {
                                        api.sendMessage(UUID.randomUUID().toString(), message)
                                        var replyFound = false
                                        repeat(REPLY_POLL_ATTEMPTS) {
                                            if (!replyFound) {
                                                delay(REPLY_POLL_DELAY_MS)
                                                val snapshot = api.fetchMessages(0L)
                                                val newReplies = snapshot.messages.filter {
                                                    it.role.equals("assistant", true) && it.id !in knownServerIds
                                                }
                                                if (newReplies.isNotEmpty()) {
                                                    appendServerMessages(newReplies)
                                                    replyFound = true
                                                }
                                            }
                                        }
                                        sentNotice = if (replyFound) null else "Nally is still thinking…"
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
                            orbX = ((if (orbX.isNaN()) currentX else orbX) + dragAmount.x).coerceIn(edgeMarginPx, maxX)
                            orbY = ((if (orbY.isNaN()) currentY else orbY) + dragAmount.y).coerceIn(edgeMarginPx, maxY)
                        }
                    )
                }
                .clickable { expanded = !expanded }
        ) {
            VoiceOrb(state, level, Modifier.size(90.dp))
        }
    }
}

private const val MAX_VISIBLE_MESSAGES = 8 // Four user/assistant turns.
private const val REPLY_POLL_ATTEMPTS = 20
private const val REPLY_POLL_DELAY_MS = 900L

private fun assistantStatus(state: VoiceUiState): String = when (state) {
    VoiceUiState.Speaking -> "Speaking"
    VoiceUiState.Thinking, VoiceUiState.Tool -> "Thinking"
    VoiceUiState.Connecting -> "Connecting…"
    VoiceUiState.Reconnecting -> "Reconnecting…"
    VoiceUiState.Denied -> "Microphone access needed"
    else -> "Listening"
}
