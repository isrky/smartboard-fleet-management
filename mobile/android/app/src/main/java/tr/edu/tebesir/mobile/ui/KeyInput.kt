package tr.edu.tebesir.mobile.ui

import android.content.Context
import android.text.InputType
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.ContentPaste
import androidx.compose.material.icons.filled.Keyboard
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.input.key.key
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import kotlin.math.min
import tr.edu.tebesir.mobile.remote.RemoteKey

/** Where keys go: the remote desktop or the terminal. */
interface KeyTarget {
	fun type(text: String)
	fun key(key: RemoteKey)
	fun control(codePoint: Int)

	/** Null when pasting is not supported. */
	val paste: ((String) -> Unit)? get() = null
}

/** Shows the keyboard for the [KeyInput] it is given to, and holds the sticky Ctrl key. */
class KeyInputState {
	internal var view: KeyInputView? = null
	var control by mutableStateOf(false)

	fun show() {
		val view = view ?: return
		view.requestFocus()
		view.context.getSystemService(InputMethodManager::class.java).showSoftInput(view, 0)
	}

	fun hide() {
		val view = view ?: return
		view.context.getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(view.windowToken, 0)
		view.clearFocus()
	}
}

/**
 * Raw key input for the remote desktop and the terminal. Unlike a text field it holds no text, so
 * nothing has to be compared or reset and Backspace and Enter always arrive, also when "empty".
 */
@Composable
fun KeyInput(state: KeyInputState, target: KeyTarget, modifier: Modifier = Modifier) {
	AndroidView(
		factory = { KeyInputView(it) },
		modifier = modifier,
		update = { view ->
			view.target = target
			view.state = state
			state.view = view
		},
		onRelease = { view -> if (state.view === view) state.view = null }
	)
}

class KeyInputView(context: Context) : View(context) {
	internal var target: KeyTarget? = null
	internal var state: KeyInputState? = null

	/** Text a keyboard is still composing; it has already been sent. */
	private var composing = ""

	init {
		isFocusable = true
		isFocusableInTouchMode = true
		importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
	}

	override fun onCheckIsTextEditor() = true

	override fun onCreateInputConnection(info: EditorInfo): InputConnection {
		// Asks for plain keys: no suggestions, corrections or capital letters.
		info.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
		info.imeOptions = EditorInfo.IME_ACTION_NONE or EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN
		composing = ""
		return object : BaseInputConnection(this, false) {
			override fun commitText(text: CharSequence, newCursorPosition: Int): Boolean {
				replaceComposing(text.toString())
				composing = ""
				return true
			}

			override fun setComposingText(text: CharSequence, newCursorPosition: Int): Boolean {
				replaceComposing(text.toString())
				return true
			}

			override fun finishComposingText(): Boolean {
				composing = ""
				return true
			}

			override fun deleteSurroundingText(before: Int, after: Int): Boolean {
				repeat(before) { target?.key(RemoteKey.Backspace) }
				repeat(after) { target?.key(RemoteKey.Delete) }
				return true
			}

			override fun performEditorAction(action: Int): Boolean {
				target?.key(RemoteKey.Enter)
				return true
			}
		}
	}

	/** Some keyboards compose words anyway: only what changed since the last call is sent. */
	private fun replaceComposing(next: String) {
		val same = composing.commonPrefixWith(next)
		repeat(composing.codePointCount(same.length, composing.length)) { target?.key(RemoteKey.Backspace) }
		type(next.substring(same.length))
		composing = next
	}

	private fun type(text: String) {
		text.replace("\r\n", "\n").codePoints().forEach { char ->
			when (char) {
				'\n'.code, '\r'.code -> target?.key(RemoteKey.Enter)
				'\t'.code -> target?.key(RemoteKey.Tab)
				else -> if (state?.control == true) {
					state?.control = false
					target?.control(char)
				} else {
					target?.type(String(Character.toChars(char)))
				}
			}
		}
	}

	override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
		val target = target ?: return super.onKeyDown(keyCode, event)
		val special = SPECIAL[keyCode]
		val char = event.getUnicodeChar(event.metaState and KeyEvent.META_CTRL_MASK.inv())
		when {
			special != null -> target.key(special)
			char == 0 || char and KeyCharacterMap.COMBINING_ACCENT != 0 -> return super.onKeyDown(keyCode, event)
			event.isCtrlPressed -> target.control(char)
			else -> type(String(Character.toChars(char)))
		}
		return true
	}

	private companion object {
		val SPECIAL = mapOf(
			KeyEvent.KEYCODE_ENTER to RemoteKey.Enter,
			KeyEvent.KEYCODE_NUMPAD_ENTER to RemoteKey.Enter,
			KeyEvent.KEYCODE_DEL to RemoteKey.Backspace,
			KeyEvent.KEYCODE_FORWARD_DEL to RemoteKey.Delete,
			KeyEvent.KEYCODE_TAB to RemoteKey.Tab,
			KeyEvent.KEYCODE_ESCAPE to RemoteKey.Escape,
			KeyEvent.KEYCODE_DPAD_UP to RemoteKey.Up,
			KeyEvent.KEYCODE_DPAD_DOWN to RemoteKey.Down,
			KeyEvent.KEYCODE_DPAD_LEFT to RemoteKey.Left,
			KeyEvent.KEYCODE_DPAD_RIGHT to RemoteKey.Right,
			KeyEvent.KEYCODE_MOVE_HOME to RemoteKey.Home,
			KeyEvent.KEYCODE_MOVE_END to RemoteKey.End,
			KeyEvent.KEYCODE_PAGE_UP to RemoteKey.PageUp,
			KeyEvent.KEYCODE_PAGE_DOWN to RemoteKey.PageDown
		)
	}
}

/** The keys a phone keyboard does not have. */
@Composable
fun KeyRow(state: KeyInputState, target: KeyTarget, modifier: Modifier = Modifier) {
	val clipboard = LocalClipboardManager.current
	Row(modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
		WebIconButton(Icons.Filled.Keyboard, "Klavyeyi aç", tone = WebTone.Normal) { state.show() }
		WebButton("Esc") { target.key(RemoteKey.Escape) }
		WebButton("Tab") { target.key(RemoteKey.Tab) }
		WebButton("Ctrl", tone = if (state.control) WebTone.Primary else WebTone.Normal) { state.control = !state.control }
		WebIconButton(Icons.AutoMirrored.Filled.KeyboardArrowLeft, "Sol ok", tone = WebTone.Normal) { target.key(RemoteKey.Left) }
		WebIconButton(Icons.Filled.KeyboardArrowDown, "Aşağı ok", tone = WebTone.Normal) { target.key(RemoteKey.Down) }
		WebIconButton(Icons.Filled.KeyboardArrowUp, "Yukarı ok", tone = WebTone.Normal) { target.key(RemoteKey.Up) }
		WebIconButton(Icons.AutoMirrored.Filled.KeyboardArrowRight, "Sağ ok", tone = WebTone.Normal) { target.key(RemoteKey.Right) }
		target.paste?.let { paste ->
			WebIconButton(Icons.Filled.ContentPaste, "Yapıştır", tone = WebTone.Normal) { clipboard.getText()?.text?.let(paste) }
		}
	}
}

enum class RemotePhase {
	Idle, Starting, Connecting, Connected, Ended, Error;

	val isLive get() = this == Starting || this == Connecting || this == Connected
}

/** Coloured dot and words for the state of a remote session. */
@Composable
fun RemoteStatus(phase: RemotePhase, status: String?, ended: String) {
	val p = tebesirColors()
	Row(Modifier.heightIn(min = 32.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
		if (phase == RemotePhase.Starting || phase == RemotePhase.Connecting) {
			CircularProgressIndicator(Modifier.size(12.dp), color = p.primary, strokeWidth = 2.dp)
		} else {
			val color = when (phase) {
				RemotePhase.Connected -> p.success
				RemotePhase.Error -> p.error
				else -> p.baseContent.copy(alpha = 0.55f)
			}
			Box(Modifier.size(8.dp).background(color, CircleShape))
		}
		Text(
			when (phase) {
				RemotePhase.Connected -> "Bağlı"
				RemotePhase.Starting, RemotePhase.Connecting -> "Bağlanıyor…"
				RemotePhase.Error -> "Bağlantı kurulamadı"
				RemotePhase.Ended -> status ?: ended
				RemotePhase.Idle -> "Bağlı değil"
			},
			fontSize = 13.sp,
			color = p.baseContent
		)
	}
}

/** The key row and the screen it types into; scrolled into view when the keyboard opens over them. */
@Composable
fun KeyboardArea(content: @Composable ColumnScope.() -> Unit) {
	val requester = remember { BringIntoViewRequester() }
	val keyboard = WindowInsets.ime.getBottom(LocalDensity.current)
	LaunchedEffect(keyboard) { if (keyboard > 0) requester.bringIntoView() }
	Column(Modifier.bringIntoViewRequester(requester), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
}
