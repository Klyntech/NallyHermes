package com.klyntech.nallyhermes.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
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
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.composables.icons.lucide.R as LucideR
import com.klyntech.nallyhermes.R

/** The message box: text field, tool tray, voice entry and send. */
@Composable
internal fun ChatComposer(
    value: String,
    onValueChange: (String) -> Unit,
    onSend: () -> Unit,
    onVoice: () -> Unit,
    enabled: Boolean
) {
    var trayOpen by rememberSaveable { mutableStateOf(false) }
    val glassShape = RoundedCornerShape(28.dp)
    val density = LocalDensity.current
    val imeUp = WindowInsets.ime.getBottom(density) > with(density) { 6.dp.toPx() }
    Column(
        Modifier
            .fillMaxWidth()
            .animateContentSize(animationSpec = spring(dampingRatio = 0.88f, stiffness = Spring.StiffnessMediumLow))
            .padding(
                start = 12.dp,
                end = 12.dp,
                top = if (imeUp) 2.dp else 4.dp,
                bottom = if (imeUp) 6.dp else 2.dp
            )
    ) {
        AnimatedVisibility(
            visible = trayOpen,
            enter = fadeIn(tween(180, easing = FastOutSlowInEasing)) +
                slideInVertically(animationSpec = spring(dampingRatio = 0.86f, stiffness = Spring.StiffnessMediumLow)) { it / 7 },
            exit = fadeOut(tween(130, easing = FastOutSlowInEasing)) +
                slideOutVertically(animationSpec = tween(150, easing = FastOutSlowInEasing)) { it / 12 }
        ) {
            ToolShortcutTray(
                onSelect = { prefix ->
                    onValueChange(if (value.isBlank()) prefix else "$value$prefix")
                    trayOpen = false
                },
                modifier = Modifier.padding(bottom = 8.dp)
            )
        }
        Column(
            Modifier
                .fillMaxWidth()
                .clip(glassShape)
                .background(
                    Brush.verticalGradient(
                        listOf(
                            Color.White.copy(alpha = 0.10f),
                            Color.White.copy(alpha = 0.04f),
                            Color.Black.copy(alpha = 0.22f)
                        )
                    )
                )
                .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.55f))
                .border(
                    width = 1.dp,
                    brush = Brush.verticalGradient(
                        listOf(
                            Color.White.copy(alpha = 0.26f),
                            Color.White.copy(alpha = 0.06f),
                            Color.Black.copy(alpha = 0.16f)
                        )
                    ),
                    shape = glassShape
                )
                .padding(horizontal = 14.dp, vertical = 10.dp)
        ) {
            Box {
                Canvas(Modifier.matchParentSize()) {
                    val step = 3.4f
                    var y = 0f
                    var row = 0
                    while (y < size.height) {
                        var x = if (row % 2 == 0) 0f else step * 0.5f
                        while (x < size.width) {
                            val n = (x * 12.9898f + y * 78.233f) % 1f
                            drawCircle(
                                color = Color.White.copy(alpha = if (n > 0.74f) 0.04f else 0.015f),
                                radius = 0.5f,
                                center = Offset(x, y)
                            )
                            x += step
                        }
                        y += step
                        row++
                    }
                }
                Column {
                    Box(Modifier.fillMaxWidth().padding(top = 2.dp, bottom = 8.dp)) {
                        if (value.isEmpty()) {
                            Text(
                                if (enabled) "Message Nally · tap + for tools" else "Sign in to send a message",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodyMedium
                            )
                        }
                        BasicTextField(
                            value = value,
                            onValueChange = onValueChange,
                            modifier = Modifier.fillMaxWidth(),
                            textStyle = MaterialTheme.typography.bodyMedium.copy(color = MaterialTheme.colorScheme.onSurface),
                            cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                            keyboardOptions = KeyboardOptions(
                                keyboardType = KeyboardType.Text,
                                imeAction = ImeAction.Default
                            ),
                            readOnly = !enabled,
                            maxLines = 8
                        )
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        ComposerIcon(LucideR.drawable.lucide_ic_plus, "Show tools", trayOpen) { trayOpen = !trayOpen }
                        Spacer(Modifier.weight(1f))
                        ComposerIcon(LucideR.drawable.lucide_ic_mic, "Start a voice call", false, onVoice)
                        Spacer(Modifier.width(6.dp))
                        val canSend = enabled && value.isNotBlank()
                        val sendBackground by animateColorAsState(
                            targetValue = if (canSend) MaterialTheme.colorScheme.primary
                            else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
                            animationSpec = tween(170, easing = FastOutSlowInEasing),
                            label = "composerSendColor"
                        )
                        val sendScale by animateFloatAsState(
                            targetValue = if (canSend) 1f else 0.94f,
                            animationSpec = spring(dampingRatio = 0.72f, stiffness = 520f),
                            label = "composerSendScale"
                        )
                        val sendInteraction = remember { MutableInteractionSource() }
                        Box(
                            Modifier
                                .size(38.dp)
                                .clip(CircleShape)
                                .background(sendBackground)
                                .graphicsLayer { scaleX = sendScale; scaleY = sendScale }
                                .clickable(enabled = canSend, interactionSource = sendInteraction, indication = null) { onSend() },
                            contentAlignment = Alignment.Center
                        ) {
                            NallyIcon(
                                LucideR.drawable.lucide_ic_arrow_up,
                                "Send message",
                                if (canSend) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                                Modifier.size(18.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ComposerIcon(icon: Int, description: String, selected: Boolean, onClick: () -> Unit) {
    val tint = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
    val scale by animateFloatAsState(
        targetValue = if (selected) 1.06f else 1f,
        animationSpec = spring(dampingRatio = 0.72f, stiffness = 520f),
        label = "composerIconScale"
    )
    val rotation by animateFloatAsState(
        targetValue = if (selected) 45f else 0f,
        animationSpec = spring(dampingRatio = 0.78f, stiffness = 460f),
        label = "composerIconRotation"
    )
    val interaction = remember { MutableInteractionSource() }
    Box(
        Modifier
            .size(36.dp)
            .clip(CircleShape)
            .clickable(interactionSource = interaction, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        NallyIcon(
            icon,
            description,
            tint,
            Modifier.size(20.dp).graphicsLayer { scaleX = scale; scaleY = scale; rotationZ = rotation }
        )
    }
}

@Composable
private fun BrandIcon(provider: String, modifier: Modifier = Modifier) {
    val resource = when (provider.lowercase()) {
        "github" -> R.drawable.ic_github_brand
        "notion" -> R.drawable.ic_notion_brand
        "gmail" -> R.drawable.ic_gmail_brand
        else -> LucideR.drawable.lucide_ic_sparkles
    }
    Image(
        painter = painterResource(resource),
        contentDescription = provider,
        colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.onSurface),
        modifier = modifier
    )
}

@Composable
private fun ToolShortcutTray(onSelect: (String) -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.97f))
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.58f), RoundedCornerShape(20.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp)
    ) {
        Text(
            "ADD A TOOL TO YOUR PROMPT",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            letterSpacing = 0.8.sp
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("GitHub", "Notion", "Gmail").forEach { provider ->
                Surface(
                    modifier = Modifier.weight(1f).clickable { onSelect("Use $provider to ") },
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.74f),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Row(
                        Modifier.padding(horizontal = 9.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        BrandIcon(provider, Modifier.size(16.dp))
                        Text(provider, style = MaterialTheme.typography.labelSmall, maxLines = 1)
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(
                "Web search" to "Search the web for ",
                "Calendar" to "Check my calendar for ",
                "Memory" to "Recall what you know about "
            ).forEach { (label, prefix) ->
                Surface(
                    modifier = Modifier.weight(1f).clickable { onSelect(prefix) },
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.74f),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Text(
                        label,
                        Modifier.padding(horizontal = 8.dp, vertical = 10.dp),
                        style = MaterialTheme.typography.labelSmall,
                        maxLines = 1
                    )
                }
            }
        }
        Text(
            "Adds a prompt starter. Tools only run when Nally receives your request.",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}
