package com.klyntech.nallyhermes.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.compose.foundation.lazy.rememberLazyListState
import com.composables.icons.lucide.R as LucideR
import com.klyntech.nallyhermes.MobileActivitySnapshot
import com.klyntech.nallyhermes.MobileApi
import com.klyntech.nallyhermes.R
import com.klyntech.nallyhermes.SyncedMessage
import com.klyntech.nallyhermes.TelegramLoginChallenge
import com.klyntech.nallyhermes.TelegramLoginEvent
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import java.util.UUID

private enum class AppTab(val label: String, val icon: Int) {
    CHAT("Chat", LucideR.drawable.lucide_ic_message_circle),
    VOICE("Voice", LucideR.drawable.lucide_ic_mic),
    SETTINGS("Settings", LucideR.drawable.lucide_ic_settings_2)
}

private class TabTracker(var last: AppTab) { var direction = 1 }

/** Polling cadence for message sync: fast when healthy, backing off while the network is failing. */
private const val SYNC_INTERVAL_MS = 1_500L
private const val SYNC_MAX_BACKOFF_MS = 12_000L

/**
 * App shell: owns auth state, message sync, tab navigation and the cross-fade between the
 * sign-in, sync and main surfaces. Screen content lives in AuthScreens, ChatScreen, ChatComposer,
 * SettingsScreen and VoiceScreen.
 */
@Composable
fun NallyHermesApp(
    onStartTelegramLogin: (TelegramLoginChallenge) -> Unit,
    loginEvents: StateFlow<TelegramLoginEvent?>,
    onLoginEventConsumed: () -> Unit,
    openVoiceTick: Int = 0,
    autoStartVoiceTick: Int = 0
) {
    var selectedTabName by rememberSaveable { mutableStateOf(AppTab.CHAT.name) }
    LaunchedEffect(openVoiceTick) {
        if (openVoiceTick > 0) selectedTabName = AppTab.VOICE.name
    }
    val selectedTab = AppTab.valueOf(selectedTabName)
    // Direction of travel between tabs: drives the shared-axis slide transitions below.
    val tabTracker = remember { TabTracker(selectedTab) }
    if (tabTracker.last != selectedTab) {
        tabTracker.direction = if (selectedTab.ordinal > tabTracker.last.ordinal) 1 else -1
        tabTracker.last = selectedTab
    }
    val tabDirection = tabTracker.direction
    // Highest wake/assistant auto-start request already handed to the Voice tab.
    var autoStartConsumed by rememberSaveable { mutableStateOf(0) }
    // Back from Voice or Settings returns to Chat instead of leaving the app.
    BackHandler(enabled = selectedTab != AppTab.CHAT) { selectedTabName = AppTab.CHAT.name }
    val tabStateHolder = rememberSaveableStateHolder()
    val chatListState = rememberSaveable(saver = LazyListState.Saver) { LazyListState() }
    var chatDraft by rememberSaveable { mutableStateOf("") }
    var syncReady by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val api = remember { MobileApi(context.applicationContext) }
    val messages = remember { mutableStateListOf<SyncedMessage>() }
    var paired by remember { mutableStateOf(api.isPaired) }
    var showPairingCode by rememberSaveable { mutableStateOf(false) }
    var loginNonce by rememberSaveable { mutableStateOf<String?>(null) }
    var authFeedback by rememberSaveable { mutableStateOf<String?>(null) }
    var authBusy by remember { mutableStateOf(false) }
    var activity by remember { mutableStateOf<MobileActivitySnapshot?>(null) }
    var connectionMessage by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    var initialDataReady by remember { mutableStateOf(false) }
    LaunchedEffect(paired) {
        if (!paired) {
            syncReady = false
            initialDataReady = false
            return@LaunchedEffect
        }
        var failures = 0
        while (true) {
            var waitMs = SYNC_INTERVAL_MS
            try {
                val snapshot = api.fetchMessages(0L)
                if (snapshot.messages != messages.toList()) {
                    messages.clear()
                    messages.addAll(snapshot.messages)
                }
                activity = snapshot.activity
                connectionMessage = null
                initialDataReady = true
                failures = 0
            } catch (error: Exception) {
                connectionMessage = error.message ?: "Could not sync with Nally."
                failures += 1
                // Don't trap the user on the spinner if the session is valid but the network hiccups.
                if (!api.isPaired) {
                    paired = false
                    syncReady = false
                    initialDataReady = false
                } else if (failures >= 3) {
                    initialDataReady = true
                }
                // Back off while failing so a dead network does not hammer the server or the battery.
                waitMs = (SYNC_INTERVAL_MS shl failures.coerceAtMost(3)).coerceAtMost(SYNC_MAX_BACKOFF_MS)
            }
            delay(waitMs)
        }
    }
    // Leave the spinner once history is loaded. Scroll is applied when Chat is composed;
    // scrollToItem cannot complete while the LazyColumn is off-screen on the sync route.
    LaunchedEffect(paired, initialDataReady, messages.size) {
        if (!paired || !initialDataReady || syncReady) return@LaunchedEffect
        val extra = (if (activity != null) 1 else 0) + (if (connectionMessage != null) 1 else 0)
        val lastIndex = (messages.size + extra - 1).coerceAtLeast(0)
        chatListState.requestScrollToItem(lastIndex)
        api.markInitialSyncComplete()
        syncReady = true
    }

    LaunchedEffect(loginEvents) {
        loginEvents.collect { event ->
            if (event == null) return@collect
            when (event) {
                is TelegramLoginEvent.Success -> {
                    val nonce = loginNonce
                    if (nonce.isNullOrBlank()) {
                        authFeedback = "That sign-in has expired. Please start again."
                    } else {
                        authBusy = true
                        try {
                            api.completeTelegramLogin(event.idToken, nonce)
                            paired = true
                            showPairingCode = false
                            loginNonce = null
                            authFeedback = null
                            syncReady = false
                        } catch (error: Exception) {
                            authFeedback = error.message ?: "Telegram sign-in could not be completed."
                        } finally {
                            authBusy = false
                        }
                    }
                }
                is TelegramLoginEvent.Failure -> {
                    loginNonce = null
                    authFeedback = event.message
                }
                is TelegramLoginEvent.OAuthCode -> {
                    authBusy = true
                    try {
                        api.completeOAuthLogin(event.code)
                        paired = true
                        showPairingCode = false
                        authFeedback = null
                        syncReady = false
                    } catch (error: Exception) {
                        authFeedback = error.message ?: "Sign-in could not be completed."
                    } finally {
                        authBusy = false
                    }
                }
                is TelegramLoginEvent.OAuthFailure -> authFeedback = event.message
            }
            onLoginEventConsumed()
        }
    }

    // Auth screens draw their own gradient canvas (no photo bleed at the status / nav bars).
    // The signed-in app keeps the branded photo background.
    val onAuthSurface = !paired || showPairingCode || !syncReady
    Box(Modifier.fillMaxSize().background(Color(0xFF07080A))) {
        val photoAlpha by animateFloatAsState(
            targetValue = if (onAuthSurface) 0f else 1f,
            animationSpec = tween(520, easing = FastOutSlowInEasing),
            label = "photoAlpha"
        )
        if (photoAlpha > 0.01f) {
            Image(
                painter = painterResource(R.drawable.spiderman_bg),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize().graphicsLayer { alpha = photoAlpha }
            )
            Box(
                Modifier.fillMaxSize().graphicsLayer { alpha = photoAlpha }
                    .background(MaterialTheme.colorScheme.background.copy(alpha = 0.82f))
            )
        }
        val density = LocalDensity.current
        val imeVisible = WindowInsets.ime.getBottom(density) > with(density) { 6.dp.toPx() }

        Scaffold(
            containerColor = Color.Transparent,
            contentWindowInsets = WindowInsets(0, 0, 0, 0),
            bottomBar = {
                AnimatedVisibility(
                    visible = paired && syncReady && !showPairingCode && !imeVisible,
                    enter = fadeIn(tween(220, easing = FastOutSlowInEasing)) +
                        slideInVertically(
                            animationSpec = spring(dampingRatio = 0.86f, stiffness = Spring.StiffnessMediumLow)
                        ) { it / 3 },
                    exit = fadeOut(tween(120)) +
                        slideOutVertically(animationSpec = tween(140, easing = FastOutSlowInEasing)) { it / 4 }
                ) { FloatingNavigation(selectedTab) { selectedTabName = it.name } }
            }
        ) { scaffoldPadding ->
            // Keep chat / composer above the floating nav. With the keyboard up the nav is hidden,
            // so only IME padding applies.
            val shellModifier = if (imeVisible) {
                Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .imePadding()
                    .padding(bottom = 8.dp)
            } else {
                Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .padding(bottom = scaffoldPadding.calculateBottomPadding())
            }
            AnimatedContent(
                targetState = when {
                    paired && !syncReady && !api.hasCompletedInitialSync -> "sync"
                    paired && !syncReady -> "welcome"
                    paired -> "app"
                    showPairingCode -> "code"
                    else -> "login"
                },
                modifier = shellModifier,
                transitionSpec = {
                    (
                        fadeIn(animationSpec = tween(320, easing = FastOutSlowInEasing)) +
                            scaleIn(initialScale = 0.992f, animationSpec = tween(340, easing = FastOutSlowInEasing))
                        ) togetherWith (
                        fadeOut(animationSpec = tween(220, easing = FastOutSlowInEasing)) +
                            scaleOut(targetScale = 0.992f, animationSpec = tween(200, easing = FastOutSlowInEasing))
                        )
                },
                label = "authenticationTransition"
            ) { destination ->
                when (destination) {
                    "login" -> NallyLoginScreen(
                        busy = authBusy,
                        feedback = authFeedback,
                        onLogin = {
                            scope.launch {
                                authBusy = true
                                authFeedback = null
                                try {
                                    val challenge = api.createTelegramLoginChallenge()
                                    loginNonce = challenge.nonce
                                    onStartTelegramLogin(challenge)
                                } catch (error: Exception) {
                                    authFeedback = error.message ?: "Could not start Telegram Login."
                                } finally {
                                    authBusy = false
                                }
                            }
                        },
                        onUseCode = { authFeedback = null; showPairingCode = true },
                        onOAuthLogin = { provider ->
                            try {
                                context.startActivity(
                                    android.content.Intent(
                                        android.content.Intent.ACTION_VIEW,
                                        android.net.Uri.parse(api.oauthLoginUrl(provider))
                                    )
                                )
                            } catch (error: Exception) {
                                authFeedback = error.message ?: "Could not open the sign-in page."
                            }
                        }
                    )
                    "code" -> NallyPairingScreen(
                        api = api,
                        busy = authBusy,
                        feedback = authFeedback,
                        onBusyChange = { authBusy = it },
                        onFeedback = { authFeedback = it },
                        onConnected = {
                            paired = true
                            showPairingCode = false
                            authFeedback = null
                            syncReady = false
                        },
                        onBack = { authFeedback = null; showPairingCode = false }
                    )
                    "sync" -> NallySyncScreen()
                    "welcome" -> NallyWelcomeBackScreen()
                    else -> // Chat stays composed so returning from Voice/Settings is instant.
                        Box(Modifier.fillMaxSize()) {
                            val chatVisible = selectedTab == AppTab.CHAT
                            // Shows while a voice call is running and you are on Chat or Settings.
                            InCallPill(
                                visible = VoiceCallManager.inCall && selectedTab != AppTab.VOICE,
                                state = VoiceCallManager.state,
                                onOpen = { selectedTabName = AppTab.VOICE.name },
                                onHangUp = { VoiceCallManager.end() },
                                modifier = Modifier.align(Alignment.TopCenter).zIndex(5f)
                            )
                            val chatAlpha by animateFloatAsState(
                                targetValue = if (chatVisible) 1f else 0f,
                                animationSpec = tween(190, easing = FastOutSlowInEasing),
                                label = "chatTabAlpha"
                            )
                            val chatScale by animateFloatAsState(
                                targetValue = if (chatVisible) 1f else 0.992f,
                                animationSpec = tween(220, easing = FastOutSlowInEasing),
                                label = "chatTabScale"
                            )
                            val chatShift by animateFloatAsState(
                                targetValue = if (chatVisible) 0f else -0.05f * tabDirection,
                                animationSpec = tween(190, easing = FastOutSlowInEasing),
                                label = "chatTabShift"
                            )
                            Box(
                                Modifier
                                    .fillMaxSize()
                                    .zIndex(if (chatVisible) 1f else 0f)
                                    .graphicsLayer {
                                        alpha = chatAlpha
                                        scaleX = chatScale
                                        scaleY = chatScale
                                        translationX = size.width * chatShift
                                    }
                            ) {
                                NallyChatScreen(
                                    messages = messages,
                                    activity = activity,
                                    paired = paired,
                                    connectionMessage = connectionMessage,
                                    listState = chatListState,
                                    draft = chatDraft,
                                    onDraftChange = { chatDraft = it },
                                    onSend = { text ->
                                        scope.launch {
                                            try {
                                                api.sendMessage(UUID.randomUUID().toString(), text)
                                                connectionMessage = null
                                            } catch (error: Exception) {
                                                connectionMessage = error.message ?: "Message could not be sent."
                                            }
                                        }
                                    },
                                    onSettings = { selectedTabName = AppTab.SETTINGS.name },
                                    onVoice = { selectedTabName = AppTab.VOICE.name }
                                )
                            }

                            AnimatedVisibility(
                                visible = selectedTab == AppTab.VOICE,
                                enter = fadeIn(tween(220, easing = FastOutSlowInEasing)) +
                                    slideInHorizontally(tween(260, easing = FastOutSlowInEasing)) { (it * 0.06f * tabDirection).toInt() } +
                                    scaleIn(initialScale = 0.985f, animationSpec = tween(260, easing = FastOutSlowInEasing)),
                                exit = fadeOut(tween(140, easing = FastOutSlowInEasing)) +
                                    slideOutHorizontally(tween(180, easing = FastOutSlowInEasing)) { (-it * 0.06f * tabDirection).toInt() },
                                modifier = Modifier.fillMaxSize().zIndex(if (selectedTab == AppTab.VOICE) 2f else 0f)
                            ) {
                                VoiceScreen(
                                    api = api,
                                    autoStart = autoStartVoiceTick > autoStartConsumed,
                                    onAutoStartConsumed = { autoStartConsumed = autoStartVoiceTick },
                                    onSettings = { selectedTabName = AppTab.SETTINGS.name },
                                    onTextSubmitted = { text ->
                                        scope.launch {
                                            try {
                                                api.sendMessage(UUID.randomUUID().toString(), text)
                                                connectionMessage = null
                                                selectedTabName = AppTab.CHAT.name
                                            } catch (error: Exception) {
                                                connectionMessage = error.message ?: "Message could not be sent."
                                            }
                                        }
                                    }
                                )
                            }

                            AnimatedVisibility(
                                visible = selectedTab == AppTab.SETTINGS,
                                enter = fadeIn(tween(220, easing = FastOutSlowInEasing)) +
                                    slideInHorizontally(tween(260, easing = FastOutSlowInEasing)) { (it * 0.06f * tabDirection).toInt() } +
                                    scaleIn(initialScale = 0.985f, animationSpec = tween(260, easing = FastOutSlowInEasing)),
                                exit = fadeOut(tween(140, easing = FastOutSlowInEasing)) +
                                    slideOutHorizontally(tween(180, easing = FastOutSlowInEasing)) { (-it * 0.06f * tabDirection).toInt() },
                                modifier = Modifier.fillMaxSize().zIndex(if (selectedTab == AppTab.SETTINGS) 2f else 0f)
                            ) {
                                tabStateHolder.SaveableStateProvider(AppTab.SETTINGS.name) {
                                    NallySettingsScreen(
                                        api = api,
                                        onUnlinked = {
                                            paired = false
                                            showPairingCode = false
                                            messages.clear()
                                            activity = null
                                            selectedTabName = AppTab.CHAT.name
                                        }
                                    )
                                }
                            }
                        }
                }
            }
        }
    }
}

@Composable
private fun FloatingNavigation(selected: AppTab, onSelect: (AppTab) -> Unit) {
    BoxWithConstraints(
        Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 28.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center
    ) {
        val tabs = AppTab.entries
        val tabWidth = maxWidth / tabs.size
        val indicatorOffset by animateDpAsState(
            targetValue = tabWidth * selected.ordinal,
            animationSpec = spring(dampingRatio = 0.84f, stiffness = 420f),
            label = "navPillOffset"
        )
        val glassShape = RoundedCornerShape(22.dp)
        val activeShape = RoundedCornerShape(16.dp)

        Box(
            Modifier
                .fillMaxWidth()
                .height(52.dp)
                .clip(glassShape)
                .background(
                    Brush.verticalGradient(
                        listOf(
                            Color.White.copy(alpha = 0.10f),
                            Color.White.copy(alpha = 0.04f),
                            Color.Black.copy(alpha = 0.28f)
                        )
                    )
                )
                .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.55f))
                .border(
                    width = 1.dp,
                    brush = Brush.verticalGradient(
                        listOf(
                            Color.White.copy(alpha = 0.28f),
                            Color.White.copy(alpha = 0.06f),
                            Color.Black.copy(alpha = 0.18f)
                        )
                    ),
                    shape = glassShape
                )
        ) {
            // Fine grain texture.
            Canvas(Modifier.fillMaxSize()) {
                val step = 3.2f
                var y = 0f
                var row = 0
                while (y < size.height) {
                    var x = if (row % 2 == 0) 0f else step * 0.5f
                    while (x < size.width) {
                        val n = ((x * 12.9898f + y * 78.233f) % 1f)
                        val a = if (n > 0.72f) 0.045f else 0.018f
                        drawCircle(color = Color.White.copy(alpha = a), radius = 0.55f, center = Offset(x, y))
                        x += step
                    }
                    y += step
                    row++
                }
            }

            // Sliding active segment.
            Box(
                Modifier
                    .offset(x = indicatorOffset)
                    .width(tabWidth)
                    .fillMaxHeight()
                    .padding(horizontal = 4.dp, vertical = 4.dp)
                    .clip(activeShape)
                    .background(MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.92f))
                    .border(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.18f), activeShape)
            )

            Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                tabs.forEach { tab ->
                    val active = selected == tab
                    val iconColor by animateColorAsState(
                        if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.78f),
                        animationSpec = tween(180, easing = FastOutSlowInEasing),
                        label = "navIcon"
                    )
                    val labelColor by animateColorAsState(
                        if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.72f),
                        animationSpec = tween(180, easing = FastOutSlowInEasing),
                        label = "navLabel"
                    )
                    val scale by animateFloatAsState(
                        targetValue = if (active) 1.04f else 1f,
                        animationSpec = spring(dampingRatio = 0.75f, stiffness = 480f),
                        label = "navIconScale"
                    )
                    val interaction = remember { MutableInteractionSource() }
                    Column(
                        Modifier
                            .weight(1f)
                            .fillMaxHeight()
                            .clickable(interactionSource = interaction, indication = null) { onSelect(tab) },
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center
                    ) {
                        NallyIcon(
                            tab.icon,
                            tab.label,
                            iconColor,
                            Modifier.size(18.dp).graphicsLayer { scaleX = scale; scaleY = scale }
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            tab.label,
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, lineHeight = 13.sp),
                            color = labelColor,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium
                        )
                    }
                }
            }
        }
    }
}
