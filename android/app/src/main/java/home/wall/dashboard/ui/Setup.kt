package home.wall.dashboard.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp

/** Server address must be http(s)://host[:port] with nothing after it. */
fun validServer(s: String): Boolean = Regex("^https?://[A-Za-z0-9.\\-\\[\\]:]+(:\\d{1,5})?/?$").matches(s.trim())

/**
 * Setup: server address and device token (the token enables restarts and colour changes),
 * plus ways out to Android settings, since this app is the tablet's home screen.
 */
@Composable
fun SetupScreen(
    server: String,
    hasToken: Boolean,
    version: String,
    serverInfo: home.wall.dashboard.ServerInfo? = null,
    updater: Updater? = null,
    onCheck: () -> Unit = {},
    onInstall: () -> Unit = {},
    canReopen: Boolean = true,
    onAllowReopen: () -> Unit = {},
    /** false on first run: there is no saved server to go back to. */
    canCancel: Boolean = true,
    onSave: (server: String, token: String?) -> Unit,
    onCancel: () -> Unit,
    onAndroidSettings: () -> Unit,
    onHomeSettings: () -> Unit,
) {
    var addr by remember { mutableStateOf(server) }
    var token by remember { mutableStateOf("") }
    var showToken by remember { mutableStateOf(false) }
    val ok = validServer(addr)
    Box(Modifier.fillMaxSize().background(W.bg).testTag("setup"), contentAlignment = Alignment.Center) {
        Column(
            // more rows than a short screen holds once the update rows show: scroll rather than clip
            Modifier.width(640.dp).card(24).verticalScroll(rememberScrollState()).padding(32.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            T("Wall settings", text(28, 700, family = Display))
            if (!canCancel) T("Enter the address of your wall server to start.", text(15, color = W.ink2), Modifier.testTag("first-run"), maxLines = 2)
            T("Server address", text(15, 600, color = W.ink2))
            Field(addr, { addr = it.trim() }, "server-field", KeyboardType.Uri)
            if (!ok) T("Use the form http://<server-ip>:8226", text(14, color = W.danger), Modifier.testTag("server-hint"))
            T(if (hasToken) "Device token (saved; type a new one to replace it)" else "Device token (needed for restarts and colours)", text(15, 600, color = W.ink2), maxLines = 2)
            Field(token, { token = it.trim() }, "token-field", KeyboardType.Password, if (showToken) VisualTransformation.None else PasswordVisualTransformation())
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn({ showToken = !showToken }, color = W.bg, height = 44) { T(if (showToken) "Hide token" else "Show token", text(15, 600)) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn({ if (ok) onSave(addr.trimEnd('/'), token.ifEmpty { null }) }, Modifier.weight(1f).testTag("save"), color = if (ok) W.ink else W.muted) {
                    T("Save", text(15, 600, color = W.card))
                }
                if (canCancel) Btn(onCancel, Modifier.weight(1f).testTag("cancel"), color = W.bg) { T("Cancel", text(15, 600)) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn(onHomeSettings, Modifier.weight(1f), color = W.bg) { T("Choose home app", text(15, 600)) }
                Btn(onAndroidSettings, Modifier.weight(1f), color = W.bg) { T("Android settings", text(15, 600)) }
            }
            if (updater != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Btn(onCheck, Modifier.testTag("check-update"), color = W.bg, height = 44) { T("Check for updates", text(15, 600)) }
                    updater.offer?.let { v ->
                        Btn(onInstall, Modifier.testTag("install-update"), height = 44) {
                            T(if (updater.busy) "Updating…" else "Install ${v.versionName.ifEmpty { v.versionCode.toString() }}", text(15, 600, color = W.card))
                        }
                    }
                }
                // without it, Android leaves the tablet on its own launcher after an update until Home is pressed
                if (!canReopen) {
                    Btn(onAllowReopen, Modifier.fillMaxWidth().testTag("allow-reopen"), color = W.bg, height = 44) {
                        T("Allow Wall to reopen after updates", text(15, 600))
                    }
                }
                if (updater.message.isNotEmpty()) T(updater.message, text(14, color = W.ink2), Modifier.testTag("update-message"), maxLines = 2)
            }
            T("App $version" + (serverInfo?.version?.let { " · Server $it" } ?: ""), text(13, color = W.ink2), Modifier.testTag("versions"))
        }
    }
}

@Composable
private fun Field(value: String, onChange: (String) -> Unit, tag: String, type: KeyboardType, visual: VisualTransformation = VisualTransformation.None) {
    BasicTextField(
        value,
        onChange,
        Modifier
            .fillMaxWidth()
            .height(52.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(W.bg)
            .border(1.dp, W.dotOff, RoundedCornerShape(14.dp))
            .padding(horizontal = 16.dp, vertical = 14.dp)
            .testTag(tag),
        singleLine = true,
        textStyle = text(18),
        keyboardOptions = KeyboardOptions(keyboardType = type, autoCorrectEnabled = false),
        visualTransformation = visual,
    )
}
