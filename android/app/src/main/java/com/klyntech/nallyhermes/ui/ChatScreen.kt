package com.klyntech.nallyhermes.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.composables.icons.lucide.R as LucideR
import com.klyntech.nallyhermes.MessageSource
import com.klyntech.nallyhermes.MessageThinking
import com.klyntech.nallyhermes.MobileActivitySnapshot
import com.klyntech.nallyhermes.SyncedMessage
import com.klyntech.nallyhermes.ThinkingStep
import kotlinx.coroutines.launch

private data class AgentActivity(
    val headline: String,
    val provider: String? = null,
    val isThinking: Boolean = false,
    val steps: List<ThinkingStep> = emptyList(),
    val elapsedMs: Long = 0L
)

@Composable
internal fun NallyChatScreen(
    messages: List<SyncedMessage>,
    activity: MobileActivitySnapshot?,
    paired: Boolean,
    connectionMessage: String?,
    listState: LazyListState,
    draft: String,
    onDraftChange: (String) -> Unit,
    onSend: (String) -> Unit,
    onSettings: () -> Unit,
    onVoice: () -> Unit,
    modifier: Modifier = Modifier
) {
    val scope = rememberCoroutineScope()
    fun send() {
        val text = draft.trim()
        if (text.isNotEmpty() && paired) {
            onSend(text)
            onDraftChange("")
            scope.launch {
                val last = listState.layoutInfo.totalItemsCount - 1
                if (last >= 0) listState.animateScrollToItem(last)
            }
        }
    }

    val isAtBottom by remember {
        derivedStateOf {
            val info = listState.layoutInfo
            if (info.totalItemsCount == 0) true
            else {
                val lastVisible = info.visibleItemsInfo.lastOrNull()?.index ?: 0
                lastVisible >= info.totalItemsCount - 2
            }
        }
    }

    Column(modifier.fillMaxSize()) {
        ChatHeader(onSettings = onSettings)
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 21.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                Modifier.size(7.dp).clip(CircleShape)
                    .background(if (paired) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error)
            )
            Spacer(Modifier.width(7.dp))
            Text(
                if (paired) "Synced" else "Sign in again to sync",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        if (messages.isEmpty()) {
            WelcomePrompts(onPrompt = { onDraftChange(it) }, modifier = Modifier.weight(1f).fillMaxWidth())
        } else {
            Box(Modifier.weight(1f).fillMaxWidth()) {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    state = listState,
                    contentPadding = PaddingValues(horizontal = 20.dp, vertical = 20.dp),
                    verticalArrangement = Arrangement.spacedBy(18.dp)
                ) {
                    items(messages, key = { it.id }) { message ->
                        if (message.role == "user") {
                            UserBubble(message.text, message.status)
                        } else {
                            AssistantMessage(
                                text = message.text,
                                sources = message.sources,
                                thinking = message.thinking
                            )
                        }
                    }
                    if (activity != null) item(key = "agent-activity") {
                        if (activity.requiresTelegramApproval) {
                            NoticeCard(
                                "Approval needed",
                                "Nally is waiting for your go-ahead. Open your private NallyHermes Telegram chat to review the requested action."
                            )
                        } else {
                            AgentActivityCard(
                                AgentActivity(
                                    headline = activity.headline,
                                    provider = activity.provider,
                                    isThinking = activity.isThinking,
                                    steps = activity.steps,
                                    elapsedMs = activity.elapsedMs
                                )
                            )
                        }
                    }
                    connectionMessage?.let { error -> item(key = "connection-error") { NoticeCard("Sync issue", error) } }
                }

                Box(Modifier.align(Alignment.BottomEnd).padding(end = 16.dp, bottom = 12.dp)) {
                    AnimatedVisibility(
                        visible = !isAtBottom,
                        enter = fadeIn(tween(180)) + scaleIn(initialScale = 0.85f, animationSpec = tween(200)),
                        exit = fadeOut(tween(140)) + scaleOut(targetScale = 0.85f, animationSpec = tween(140))
                    ) {
                        Box(
                            Modifier
                                .size(44.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.96f))
                                .border(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.75f), CircleShape)
                                .clickable {
                                    scope.launch {
                                        val last = listState.layoutInfo.totalItemsCount - 1
                                        if (last >= 0) listState.animateScrollToItem(last)
                                    }
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            NallyIcon(
                                LucideR.drawable.lucide_ic_chevron_down,
                                "Jump to latest",
                                MaterialTheme.colorScheme.onSurfaceVariant,
                                Modifier.size(20.dp)
                            )
                        }
                    }
                }
            }
            // First paint after sync: land on the latest message.
            LaunchedEffect(Unit) {
                val last = listState.layoutInfo.totalItemsCount - 1
                if (last >= 0) listState.scrollToItem(last)
            }
            // Follow new messages only if the reader is already near the bottom.
            LaunchedEffect(messages.size, activity, connectionMessage) {
                if (!isAtBottom) return@LaunchedEffect
                val last = listState.layoutInfo.totalItemsCount - 1
                if (last >= 0) listState.animateScrollToItem(last)
            }
        }
        ChatComposer(value = draft, onValueChange = onDraftChange, onSend = ::send, onVoice = onVoice, enabled = paired)
    }
}

@Composable
private fun ChatHeader(onSettings: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 14.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("NallyHermes", style = MaterialTheme.typography.titleLarge)
            Text(
                "YOUR PERSONAL ASSISTANT",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                letterSpacing = 1.sp
            )
        }
        IconButton(onClick = onSettings) {
            NallyIcon(LucideR.drawable.lucide_ic_settings_2, "Settings", MaterialTheme.colorScheme.onSurfaceVariant, Modifier.size(21.dp))
        }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.42f))
}

@Composable
private fun WelcomePrompts(onPrompt: (String) -> Unit, modifier: Modifier = Modifier) {
    Column(modifier.padding(horizontal = 24.dp), verticalArrangement = Arrangement.Center) {
        Text("A calmer space\nto think things through.", style = MaterialTheme.typography.headlineLarge)
        Spacer(Modifier.height(10.dp))
        Text(
            "Ask Nally to help with a question, an idea, or what comes next.",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(28.dp))
        Text(
            "A PLACE TO START",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            letterSpacing = 1.sp
        )
        Spacer(Modifier.height(9.dp))
        listOf("Help me plan my day", "Think through a business idea", "Summarize a document").forEach { prompt ->
            Surface(
                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp).clickable { onPrompt(prompt) },
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.88f),
                shape = RoundedCornerShape(15.dp)
            ) {
                Row(Modifier.padding(horizontal = 15.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(prompt, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    NallyIcon(LucideR.drawable.lucide_ic_arrow_up_right, null, MaterialTheme.colorScheme.primary, Modifier.size(17.dp))
                }
            }
        }
    }
}

@Composable
private fun UserBubble(text: String, status: String?, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Surface(
            color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.98f),
            shape = RoundedCornerShape(21.dp, 21.dp, 7.dp, 21.dp)
        ) {
            Text(
                text,
                Modifier.padding(horizontal = 17.dp, vertical = 12.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onPrimaryContainer
            )
        }
        if (status != "complete") Text(
            when (status) {
                "awaiting_approval" -> "Waiting for your approval"
                "failed" -> "Not processed · check your connection and try again"
                else -> "Sent · Nally is working"
            },
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
private fun AssistantMessage(
    text: String,
    sources: List<MessageSource> = emptyList(),
    thinking: MessageThinking? = null,
    modifier: Modifier = Modifier
) {
    val (answerBody, legacySourcesMarkdown) = remember(text) { splitSourcesFooter(text) }
    val pageCount = when {
        sources.isNotEmpty() -> sources.size
        legacySourcesMarkdown != null -> legacySourcesMarkdown.lines().count { it.trim().startsWith("-") || it.trim().startsWith("*") }
        else -> 0
    }
    var thinkingOpen by rememberSaveable(text) { mutableStateOf(false) }
    var sourcesOpen by rememberSaveable(text) { mutableStateOf(false) }
    Column(modifier = modifier.fillMaxWidth().padding(end = 22.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
            Box(
                Modifier.size(20.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center
            ) {
                NallyIcon(LucideR.drawable.lucide_ic_sparkles, null, MaterialTheme.colorScheme.primary, Modifier.size(12.dp))
            }
            Text("Nally", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (thinking != null && (thinking.durationMs > 0 || thinking.steps.isNotEmpty())) {
            ThoughtProcessCard(
                durationMs = thinking.durationMs,
                steps = thinking.steps,
                expanded = thinkingOpen,
                onToggle = { thinkingOpen = !thinkingOpen },
                modifier = Modifier.padding(start = 27.dp)
            )
        }
        MarkdownContent(
            markdown = answerBody,
            modifier = Modifier.padding(start = 27.dp),
            textColor = MaterialTheme.colorScheme.onSurface,
            mutedColor = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (pageCount > 0) {
            SourcesCapsule(
                count = pageCount,
                sources = sources,
                expanded = sourcesOpen,
                onToggle = { sourcesOpen = !sourcesOpen },
                legacyMarkdown = legacySourcesMarkdown,
                modifier = Modifier.padding(start = 27.dp, top = 2.dp)
            )
        }
    }
}

@Composable
private fun ThoughtProcessCard(
    durationMs: Long,
    steps: List<ThinkingStep>,
    expanded: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier
) {
    val seconds = ((durationMs + 500) / 1000).coerceAtLeast(if (durationMs > 0) 1 else 0)
    val interaction = remember { MutableInteractionSource() }
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier
                .clip(RoundedCornerShape(20.dp))
                .clickable(interactionSource = interaction, indication = null, onClick = onToggle)
                .padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            NallyIcon(LucideR.drawable.lucide_ic_sparkles, null, MaterialTheme.colorScheme.onSurfaceVariant, Modifier.size(14.dp))
            Text(
                if (seconds > 0) "Thought for ${seconds}s" else "Thought process",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Text(if (expanded) "▾" else "▸", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
        }
        AnimatedVisibility(visible = expanded) {
            Column(
                Modifier
                    .padding(top = 4.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.55f))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                steps.forEach { step ->
                    Text("· ${step.text}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (steps.isEmpty()) {
                    Text(
                        "Steps were not recorded for this reply.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

@Composable
private fun SourcesCapsule(
    count: Int,
    sources: List<MessageSource>,
    expanded: Boolean,
    onToggle: () -> Unit,
    legacyMarkdown: String?,
    modifier: Modifier = Modifier
) {
    val interaction = remember { MutableInteractionSource() }
    val label = if (count == 1) "1 source" else "$count pages"
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier
                .clip(RoundedCornerShape(999.dp))
                .background(Color(0xFF1A1B1A))
                .border(1.dp, Color.White.copy(alpha = 0.08f), RoundedCornerShape(999.dp))
                .clickable(interactionSource = interaction, indication = null, onClick = onToggle)
                .padding(horizontal = 10.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy((-6).dp)) {
                val hosts = sources.mapNotNull { src ->
                    src.url?.let {
                        try { java.net.URI(it).host?.removePrefix("www.") } catch (_: Exception) { null }
                    }
                }.distinct().take(4)
                if (hosts.isEmpty()) {
                    Box(Modifier.size(18.dp).clip(CircleShape).background(Color(0xFF3B82F6)))
                } else {
                    val ctx = LocalContext.current
                    hosts.forEach { host ->
                        AsyncImage(
                            model = ImageRequest.Builder(ctx)
                                .data("https://www.google.com/s2/favicons?domain=$host&sz=64")
                                .crossfade(true)
                                .build(),
                            contentDescription = host,
                            modifier = Modifier
                                .size(18.dp)
                                .clip(CircleShape)
                                .background(Color(0xFF2A2B2A))
                                .border(1.dp, Color(0xFF1A1B1A), CircleShape)
                        )
                    }
                }
            }
            Text(label, style = MaterialTheme.typography.labelMedium, color = Color(0xFFE8EAE4))
        }
        AnimatedVisibility(visible = expanded) {
            Column(
                Modifier
                    .padding(top = 8.dp)
                    .clip(RoundedCornerShape(15.dp))
                    .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.68f))
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.55f), RoundedCornerShape(15.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                if (sources.isNotEmpty()) {
                    sources.forEach { src ->
                        val line = if (src.url != null) "[${src.title}](${src.url})" else src.title
                        MarkdownContent(
                            markdown = "- $line",
                            modifier = Modifier.fillMaxWidth(),
                            textColor = MaterialTheme.colorScheme.primary,
                            mutedColor = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                } else if (legacyMarkdown != null) {
                    MarkdownContent(
                        markdown = legacyMarkdown,
                        modifier = Modifier.fillMaxWidth(),
                        textColor = MaterialTheme.colorScheme.primary,
                        mutedColor = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

private fun splitSourcesFooter(markdown: String): Pair<String, String?> {
    val lines = markdown.split('\n')
    val footerIndex = lines.indexOfFirst { it.trim().equals("**Sources**", ignoreCase = true) }
    if (footerIndex < 0) return markdown to null
    val body = lines.take(footerIndex).joinToString("\n").trimEnd()
    val sources = lines.drop(footerIndex + 1).joinToString("\n").trim()
    return body to sources.takeIf { it.isNotEmpty() }
}

@Composable
private fun NoticeCard(title: String, message: String) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.94f))
            .padding(14.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        NallyIcon(LucideR.drawable.lucide_ic_circle_alert, null, MaterialTheme.colorScheme.primary, Modifier.size(18.dp))
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.labelLarge)
            Text(message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun AgentActivityCard(activity: AgentActivity, modifier: Modifier = Modifier) {
    var expanded by rememberSaveable(activity.headline, activity.steps.size) { mutableStateOf(true) }
    val infinite = rememberInfiniteTransition(label = "agentThinking")
    val pulse by infinite.animateFloat(
        initialValue = 0.44f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(850, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "thinkingPulse"
    )
    val seconds = ((activity.elapsedMs + 500) / 1000).coerceAtLeast(if (activity.elapsedMs > 0) 1 else 0)
    val interaction = remember { MutableInteractionSource() }
    Column(
        modifier
            .fillMaxWidth()
            .animateContentSize()
            .clip(RoundedCornerShape(18.dp))
            .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.93f))
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f), RoundedCornerShape(18.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp)
    ) {
        Row(
            Modifier.fillMaxWidth().clickable(interactionSource = interaction, indication = null) { expanded = !expanded },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Box(
                Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primaryContainer.copy(alpha = if (activity.isThinking) pulse else 1f)),
                contentAlignment = Alignment.Center
            ) {
                NallyIcon(LucideR.drawable.lucide_ic_sparkles, null, MaterialTheme.colorScheme.primary, Modifier.size(14.dp))
            }
            Column(Modifier.weight(1f)) {
                Text(
                    if (activity.isThinking) {
                        if (seconds > 0) "Thinking · ${seconds}s" else "Thinking…"
                    } else activity.headline,
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                    activity.headline,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = if (expanded) 3 else 1
                )
            }
            Text(if (expanded) "▾" else "▸", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        AnimatedVisibility(visible = expanded && activity.steps.isNotEmpty()) {
            Column(Modifier.padding(top = 10.dp, start = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                activity.steps.takeLast(12).forEach { step ->
                    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(
                            Modifier
                                .padding(top = 5.dp)
                                .size(6.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.7f))
                        )
                        Text(step.text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}
