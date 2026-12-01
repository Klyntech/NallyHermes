package com.klyntech.nallyhermes.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import kotlin.math.cos
import kotlin.math.sin

/**
 * Gradient "bloom" background for the sign-in screen.
 *
 * Four large light sources are blended with Screen on a near-black base so they glow and overlap
 * into new colours instead of sitting as faint tinted circles. One looping phase drives every
 * source (a single animation, both harmonics close the loop), so the motion is slow, seamless and
 * cheap. A bottom scrim keeps the form text readable.
 */
@Composable
internal fun BloomLoginBackdrop(modifier: Modifier = Modifier) {
    val transition = rememberInfiniteTransition(label = "loginBloom")
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = (2.0 * Math.PI).toFloat(),
        animationSpec = infiniteRepeatable(tween(28_000, easing = LinearEasing), RepeatMode.Restart),
        label = "bloomPhase"
    )

    Canvas(modifier.fillMaxSize()) {
        val w = size.width
        val h = size.height
        val reach = maxOf(w, h)
        val s1 = sin(phase)
        val c1 = cos(phase)
        val s2 = sin(phase * 2f)
        val c2 = cos(phase * 2f)

        drawRect(Brush.verticalGradient(listOf(Color(0xFF06070A), Color(0xFF0A0C12), Color(0xFF06070A))))

        fun bloom(cx: Float, cy: Float, radius: Float, color: Color, alpha: Float) {
            val center = Offset(cx, cy)
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(color.copy(alpha = alpha), color.copy(alpha = alpha * 0.38f), Color.Transparent),
                    center = center,
                    radius = radius
                ),
                radius = radius,
                center = center,
                blendMode = BlendMode.Screen
            )
        }

        // Violet, upper right: the anchor of the composition.
        bloom(w * (0.88f + 0.05f * s1), h * (0.12f + 0.04f * c1), reach * 0.62f, Color(0xFF7C4DFF), 0.46f)
        // Telegram blue, mid left.
        bloom(w * (0.04f + 0.06f * c1), h * (0.46f + 0.05f * s2), reach * 0.58f, Color(0xFF2AABEE), 0.36f)
        // Brand sage, lower right.
        bloom(w * (0.80f + 0.05f * s2), h * (0.80f + 0.04f * c2), reach * 0.50f, Color(0xFFA3B18A), 0.30f)
        // Warm ember, lower left: small and low so it reads as a glint, not a colour wash.
        bloom(w * (0.14f + 0.04f * c2), h * (0.93f + 0.02f * s1), reach * 0.32f, Color(0xFFFF6A4D), 0.20f)

        // Keep the headline and buttons legible.
        drawRect(
            Brush.verticalGradient(
                colors = listOf(Color.Transparent, Color(0xFF06070A).copy(alpha = 0.34f), Color(0xFF06070A).copy(alpha = 0.72f)),
                startY = h * 0.38f,
                endY = h
            )
        )
    }
}
