package home.wall.dashboard.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerDefaults
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What the shell (MainActivity) provides: saved settings and the ways out to Android. */
class Shell(
    val server: () -> String,
    val hasToken: () -> Boolean,
    val version: String,
    val save: (server: String, token: String?) -> Unit,
    val androidSettings: () -> Unit,
    val homeSettings: () -> Unit,
    /** Jellyfin posters for Now playing; null shows the icon tiles (tests). */
    val posters: home.wall.dashboard.PosterSource? = null,
)

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun WallApp(model: DashModel, shell: Shell, pollKey: Any = Unit, updater: Updater? = null) {
    var setup by remember { mutableStateOf(false) }
    // a fresh install has no server: nothing to poll or update from until Setup saves one
    val noServer = shell.server().isBlank()
    val scope = rememberCoroutineScope()

    // poll only while the app is on screen: Settings or another app over it stops the loop,
    // coming back polls at once
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(pollKey, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                if (shell.server().isNotBlank()) model.poll()
                delay(model.pollDelayMs())
            }
        }
    }
    LaunchedEffect(Unit) {
        while (true) {
            delay(1000)
            model.tick()
        }
    }
    // what the updater ends with (failed download, cancelled, Android's answer) shows as a toast
    if (updater != null) {
        LaunchedEffect(updater.message, updater.busy) {
            if (!updater.busy && updater.message.isNotEmpty()) model.showToast(updater.message)
        }
    }
    // the app asks for a newer version at start and every 6 hours while on screen
    if (updater != null) {
        LaunchedEffect(pollKey, lifecycle) {
            lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (true) {
                    if (shell.server().isNotBlank()) {
                        if (updater.due(model.clock())) updater.check()
                        updater.autoInstall(quiet = model.night)
                    }
                    delay(60_000)
                }
            }
        }
    }

    if (setup || noServer) {
        BackHandler { if (!noServer) setup = false }
        SetupScreen(
            server = shell.server(),
            hasToken = shell.hasToken(),
            version = shell.version,
            serverInfo = model.data?.server,
            updater = updater,
            onCheck = { updater?.let { u -> scope.launch { u.check(manual = true) } } },
            onInstall = { updater?.let { u -> scope.launch { u.install() } } },
            canReopen = updater?.canReopen() ?: true,
            onAllowReopen = { updater?.askReopen() },
            canCancel = !noServer,
            onSave = { s, t ->
                shell.save(s, t)
                setup = false
            },
            onCancel = { setup = false },
            onAndroidSettings = shell.androidSettings,
            onHomeSettings = shell.homeSettings,
        )
        return
    }

    val data = model.data
    Box(
        Modifier
            .fillMaxSize()
            .background(W.bg)
            // every finger down counts as a touch; right after a wake, the touch presses nothing
            .pointerInput(Unit) {
                awaitPointerEventScope {
                    while (true) {
                        val e = awaitPointerEvent(PointerEventPass.Initial)
                        if (e.type == PointerEventType.Press && e.changes.any { it.changedToDownIgnoreConsumedCompat() }) {
                            if (model.touched()) model.go(0)
                        }
                        if (model.clock() < model.swallowUntil) e.changes.forEach { it.consume() }
                    }
                }
            },
    ) {
        when {
            data == null -> Boot(model.loaded, shell.server()) { setup = true }
            model.night -> NightScreen(data, model.now) { model.wake() }
            else -> {
                val pages = model.pages
                val pager = rememberPagerState(initialPage = model.page.coerceAtMost(pages - 1)) { pages }
                LaunchedEffect(model.page) {
                    if (pager.currentPage != model.page) pager.animateScrollToPage(model.page)
                }
                LaunchedEffect(pager.settledPage) {
                    if (pager.settledPage != model.page) model.go(pager.settledPage)
                }
                BackHandler(enabled = model.eventOpen != null || model.editing != null || model.logs != null || model.activityOpen || model.page >= 1) {
                    when {
                        model.eventOpen != null -> model.closeEvent()
                        model.editing != null -> model.editing = null
                        model.logs != null -> model.logs = null
                        model.activityOpen -> model.activityOpen = false
                        else -> model.go(model.page - 1)
                    }
                }
                HorizontalPager(
                    state = pager,
                    modifier = Modifier.fillMaxSize().testTag("pager"),
                    beyondViewportPageCount = 1,
                    flingBehavior = PagerDefaults.flingBehavior(state = pager, snapPositionalThreshold = 0.2f),
                ) { p ->
                    if (p == 2) {
                        NetworkScreen(
                            data, model.now, model.canEdit, model.stuckBusy, pages,
                            onLab = { model.go(1) },
                            onRestartStuck = { scope.launch { model.restartStuck() } },
                        )
                    } else if (p == 0) {
                        CalendarScreen(
                            data, model.now, model.canEdit,
                            onEdit = { model.editing = Editing("person", it) },
                            onLab = { model.go(1) },
                            onSetup = { setup = true },
                            pages = pages,
                            nowPlaying = home.wall.dashboard.nowPlayingPill(data.jellyfin),
                            onNowPlaying = { model.openNowPlaying() },
                            onEvent = { model.openEvent(it) },
                        )
                    } else {
                        LabScreen(
                            data, model.now, model.host, model.pending, model.canEdit,
                            onHost = { model.host = it },
                            onCalendar = { model.go(0) },
                            onRestart = { id -> scope.launch { model.restart(id) } },
                            onEdit = { model.editing = Editing("host", it) },
                            onRestartGroup = { g -> scope.launch { model.restartGroup(g) } },
                            onLogs = { sv -> scope.launch { model.openLogs(sv.id, sv.name) } },
                            onActivity = { model.activityOpen = true },
                            pages = pages,
                            onNetwork = if (pages > 2) ({ model.go(2) }) else null,
                        )
                    }
                }
                model.editing?.let { ed ->
                    ColorSheet(
                        ed.chip,
                        onPick = { color ->
                            model.editing = null
                            scope.launch { model.setColor(ed.kind, ed.chip, color) }
                        },
                        onCancel = { model.editing = null },
                    )
                }
                model.logs?.let { lv ->
                    LogSheet(lv, onReload = { scope.launch { model.openLogs(lv.id, lv.name) } }, onClose = { model.logs = null })
                }
                model.eventOpen?.let { ev ->
                    EventSheet(ev, home.wall.dashboard.personOf(data.config, ev.person), data.config.timezone) { model.closeEvent() }
                }
                if (model.activityOpen) ActivitySheet(data.lab.activity, data.config.timezone) { model.activityOpen = false }
                // Now playing covers the pages and sheets; Back closes it first
                if (model.nowPlayingOpen) {
                    BackHandler { model.closeNowPlaying() }
                    NowPlayingScreen(data, model.now, model.receivedAt, model.nowPlayingEndsIn, shell.posters) { model.closeNowPlaying() }
                }
                // offline: the update could not download anyway, so the offline banner has the spot
                if (updater != null && !model.stale) {
                    UpdateBanner(
                        updater.offer, updater.busy, updater.message,
                        onInstall = { scope.launch { updater.install() } },
                        modifier = Modifier.align(Alignment.TopCenter).padding(top = 10.dp),
                    )
                }
                if (model.stale) Banner("Offline · showing last data", W.warnBg, W.warnText, Modifier.align(Alignment.TopCenter).padding(top = 10.dp).testTag("stale"))
                if (model.toast.isNotEmpty()) Banner(model.toast, W.ink, W.card, Modifier.align(Alignment.BottomCenter).padding(bottom = 80.dp).testTag("toast"))
            }
        }
    }
}

@Composable
private fun Banner(msg: String, bg: androidx.compose.ui.graphics.Color, fg: androidx.compose.ui.graphics.Color, modifier: Modifier) {
    T(
        msg,
        text(15, 600, color = fg),
        modifier
            .clip(RoundedCornerShape(20.dp))
            .background(bg)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .padding(horizontal = 18.dp, vertical = 10.dp),
    )
}

/** Before the first state arrives. Press and hold opens setup, so a wrong address can be fixed here. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Boot(loaded: Boolean, server: String, onSetup: () -> Unit) {
    Column(
        Modifier
            .fillMaxSize()
            .combinedClickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onLongClick = onSetup, onClick = {})
            .testTag("boot"),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        T(if (loaded) "Waiting for the home server…" else "Loading…", text(22, color = W.ink2))
        if (loaded) T("$server · press and hold for settings", text(15, color = W.muted))
    }
}

private fun androidx.compose.ui.input.pointer.PointerInputChange.changedToDownIgnoreConsumedCompat() = pressed && !previousPressed
