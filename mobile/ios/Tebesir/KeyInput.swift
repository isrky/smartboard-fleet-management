import SwiftUI
import UIKit

/// Keys that are not text.
enum RemoteKey {
	case enter, backspace, tab, escape, up, down, left, right, home, end, pageUp, pageDown, delete
}

/// Raw key input for the remote desktop and the terminal. Unlike a text field it holds no text, so
/// nothing has to be compared or reset and Backspace and Return always arrive, also when "empty".
/// The row above the keyboard only holds keys a phone keyboard does not have.
struct KeyInput: UIViewRepresentable {
	@Binding var active: Bool
	let onText: (String) -> Void
	let onKey: (RemoteKey) -> Void
	let onControl: (Character) -> Void
	var onPaste: ((String) -> Void)?

	func makeUIView(context: Context) -> KeyInputView { KeyInputView() }

	func updateUIView(_ view: KeyInputView, context: Context) {
		view.onText = onText
		view.onKey = onKey
		view.onControl = onControl
		view.onPaste = onPaste
		view.onActive = { value in if active != value { active = value } }
		if active != view.isFirstResponder {
			// Changing the first responder during a view update is not allowed.
			DispatchQueue.main.async { _ = active ? view.becomeFirstResponder() : view.resignFirstResponder() }
		}
	}
}

final class KeyInputView: UIView, UIKeyInput {
	var onText: ((String) -> Void)?
	var onKey: ((RemoteKey) -> Void)?
	var onControl: ((Character) -> Void)?
	var onPaste: ((String) -> Void)?
	var onActive: ((Bool) -> Void)?

	private var control = false { didSet { controlButton?.isSelected = control } }
	private weak var controlButton: UIButton?

	var autocorrectionType: UITextAutocorrectionType = .no
	var autocapitalizationType: UITextAutocapitalizationType = .none
	var spellCheckingType: UITextSpellCheckingType = .no
	var smartQuotesType: UITextSmartQuotesType = .no
	var smartDashesType: UITextSmartDashesType = .no
	var smartInsertDeleteType: UITextSmartInsertDeleteType = .no

	override var canBecomeFirstResponder: Bool { true }
	var hasText: Bool { true }

	override func becomeFirstResponder() -> Bool {
		let ok = super.becomeFirstResponder()
		if ok { onActive?(true) }
		return ok
	}

	override func resignFirstResponder() -> Bool {
		let ok = super.resignFirstResponder()
		control = false
		if ok { onActive?(false) }
		return ok
	}

	func insertText(_ text: String) {
		for char in text {
			switch char {
			case "\n", "\r", "\r\n": onKey?(.enter)
			case "\t": onKey?(.tab)
			default:
				if control {
					control = false
					onControl?(char)
				} else {
					onText?(String(char))
				}
			}
		}
	}

	func deleteBackward() { onKey?(.backspace) }

	override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
		action == #selector(paste(_:)) && onPaste != nil && UIPasteboard.general.hasStrings
	}

	override func paste(_ sender: Any?) {
		if let text = UIPasteboard.general.string { onPaste?(text) }
	}

	// Hardware keyboards.
	override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
		var rest = presses
		for press in presses {
			guard let key = press.key else { continue }
			if key.modifierFlags.contains(.control), let char = key.charactersIgnoringModifiers.first, char.isASCII {
				onControl?(char)
				rest.remove(press)
			} else if let special = Self.special[key.keyCode] {
				onKey?(special)
				rest.remove(press)
			}
		}
		if !rest.isEmpty { super.pressesBegan(rest, with: event) }
	}

	private static let special: [UIKeyboardHIDUsage: RemoteKey] = [
		.keyboardUpArrow: .up, .keyboardDownArrow: .down, .keyboardLeftArrow: .left, .keyboardRightArrow: .right,
		.keyboardEscape: .escape, .keyboardHome: .home, .keyboardEnd: .end, .keyboardPageUp: .pageUp,
		.keyboardPageDown: .pageDown, .keyboardDeleteForward: .delete
	]

	private lazy var row: UIView = {
		let bar = UIInputView(frame: CGRect(x: 0, y: 0, width: 320, height: 44), inputViewStyle: .keyboard)
		let stack = UIStackView()
		stack.distribution = .fillEqually
		stack.translatesAutoresizingMaskIntoConstraints = false
		bar.addSubview(stack)
		NSLayoutConstraint.activate([
			stack.leadingAnchor.constraint(equalTo: bar.safeAreaLayoutGuide.leadingAnchor, constant: 4),
			stack.trailingAnchor.constraint(equalTo: bar.safeAreaLayoutGuide.trailingAnchor, constant: -4),
			stack.topAnchor.constraint(equalTo: bar.topAnchor),
			stack.bottomAnchor.constraint(equalTo: bar.bottomAnchor)
		])
		func add(_ title: String?, _ icon: String?, _ label: String, _ action: @escaping (KeyInputView) -> Void) -> UIButton {
			var config = UIButton.Configuration.plain()
			config.title = title
			config.image = icon.flatMap { UIImage(systemName: $0) }
			config.contentInsets = .zero
			let button = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in
				guard let self else { return }
				action(self)
			})
			button.accessibilityLabel = label
			stack.addArrangedSubview(button)
			return button
		}
		_ = add("Esc", nil, "Escape") { $0.onKey?(.escape) }
		_ = add("Tab", nil, "Tab") { $0.onKey?(.tab) }
		controlButton = add("Ctrl", nil, "Control") { $0.control.toggle() }
		_ = add(nil, "arrow.left", "Sol ok") { $0.onKey?(.left) }
		_ = add(nil, "arrow.down", "Aşağı ok") { $0.onKey?(.down) }
		_ = add(nil, "arrow.up", "Yukarı ok") { $0.onKey?(.up) }
		_ = add(nil, "arrow.right", "Sağ ok") { $0.onKey?(.right) }
		if onPaste != nil { _ = add(nil, "doc.on.clipboard", "Yapıştır") { $0.paste(nil) } }
		_ = add(nil, "keyboard.chevron.compact.down", "Klavyeyi kapat") { _ = $0.resignFirstResponder() }
		return bar
	}()

	override var inputAccessoryView: UIView? { row }
}
