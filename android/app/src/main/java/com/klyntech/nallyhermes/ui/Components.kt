package com.klyntech.nallyhermes.ui

import androidx.compose.foundation.Image
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.res.painterResource

/** Tinted Lucide (or any vector) resource. Shared by every screen so icons are drawn one way. */
@Composable
internal fun NallyIcon(resourceId: Int, description: String?, tint: Color, modifier: Modifier = Modifier) {
    Image(
        painter = painterResource(resourceId),
        contentDescription = description,
        colorFilter = ColorFilter.tint(tint),
        modifier = modifier
    )
}
