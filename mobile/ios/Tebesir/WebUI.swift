import SwiftUI
import UIKit

// Design primitives copied from the web console's daisyUI markup: bordered panels, flat buttons,
// underlined tabs, the 2-column definition strip, soft alerts, radial gauges and the monospace
// figures. The screens are built from these so mobile is a port of the web page, not a new theme.

struct WebPanel<Content: View>: View {
	@ViewBuilder let content: Content
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		VStack(spacing: 0) { content }
			.background(p.base100)
			.clipShape(RoundedRectangle(cornerRadius: 8))
			.overlay(RoundedRectangle(cornerRadius: 8).stroke(p.base300, lineWidth: 1))
	}
}

struct WebSection<Content: View>: View {
	let title: String
	var trailing: AnyView?
	@ViewBuilder let content: Content
	@Environment(\.colorScheme) private var scheme

	init(title: String, trailing: AnyView? = nil, @ViewBuilder content: () -> Content) {
		self.title = title
		self.trailing = trailing
		self.content = content()
	}

	var body: some View {
		let p = Palette.of(scheme)
		WebPanel {
			HStack(alignment: .center, spacing: 8) {
				Text(title)
					.font(.system(size: 14, weight: .semibold))
					.foregroundStyle(p.baseContent)
				Spacer(minLength: 0)
				if let trailing { trailing }
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
			.frame(maxWidth: .infinity, alignment: .leading)
			.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
			content
		}
	}
}

struct WebTabItem: Identifiable {
	let id: String
	let label: String
	let icon: String
	var badge: String? = nil
}

struct WebTabBar: View {
	let items: [WebTabItem]
	@Binding var selection: String
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		ScrollViewReader { proxy in
			ScrollView(.horizontal, showsIndicators: false) {
				HStack(spacing: 0) {
					ForEach(items) { item in
						Button {
							selection = item.id
						} label: {
							HStack(spacing: 6) {
								Image(systemName: item.icon)
									.font(.system(size: 14, weight: .medium))
								Text(item.label)
									.font(.system(size: 14, weight: .medium))
									.lineLimit(1)
								if let badge = item.badge {
									Text(badge)
										.font(.system(size: 10, weight: .medium, design: .monospaced))
										.padding(.horizontal, 5)
										.padding(.vertical, 1)
										.background(p.base300.opacity(0.6))
										.clipShape(Capsule())
								}
							}
							.padding(.horizontal, 12)
							.padding(.vertical, 9)
							.foregroundStyle(selection == item.id ? p.baseContent : p.baseContent.opacity(0.6))
							.overlay(alignment: .bottom) {
								Rectangle()
									.fill(selection == item.id ? p.primary : Color.clear)
									.frame(height: 2)
							}
						}
						.buttonStyle(.plain)
						.id(item.id)
					}
				}
				.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
			}
			.onAppear { proxy.scrollTo(selection, anchor: .center) }
			.onChange(of: selection) { _, value in
				withAnimation(.easeInOut(duration: 0.18)) { proxy.scrollTo(value, anchor: .center) }
			}
		}
	}
}

struct WebStatusCell {
	let label: String
	let value: String
	var mono = false
	var large = false
	var tint: Color?
	var dot = false
}

struct WebStatusStrip: View {
	let cells: [WebStatusCell]
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		LazyVGrid(columns: [GridItem(.flexible(), spacing: 0), GridItem(.flexible(), spacing: 0)], spacing: 0) {
			ForEach(Array(cells.enumerated()), id: \.offset) { index, cell in
				VStack(alignment: .leading, spacing: 2) {
					Text(cell.label)
						.font(.system(size: 12))
						.foregroundStyle(p.baseContent.opacity(0.7))
					HStack(spacing: 6) {
						if cell.dot {
							Circle()
								.fill(cell.tint ?? p.success)
								.frame(width: 8, height: 8)
						}
						Text(cell.value)
							.font(
								.system(
									size: cell.large ? 18 : (cell.mono ? 14 : 16),
									weight: cell.large ? .semibold : .regular,
									design: cell.mono || cell.large ? .monospaced : .default
								)
							)
							.foregroundStyle(cell.tint ?? p.baseContent)
							.lineLimit(1)
					}
				}
				.frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
				.padding(.horizontal, 12)
				.padding(.vertical, 8)
				.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
				.overlay(alignment: .trailing) {
					if index % 2 == 0 { Rectangle().fill(p.base300).frame(width: 1) }
				}
			}
		}
		.overlay(Rectangle().stroke(p.base300, lineWidth: 1))
	}
}

enum WebButtonTone {
	case normal
	case primary
	case ghost
	case danger
}

struct WebButton: View {
	let label: String
	var icon: String?
	var tone: WebButtonTone = .normal
	var enabled = true
	var fullWidth = false
	let action: () -> Void
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		let fg: Color =
			switch tone {
			case .primary: p.primaryContent
			case .danger: p.error
			default: p.baseContent
			}
		let bg: Color =
			switch tone {
			case .primary: p.primary
			case .ghost: .clear
			case .danger: p.error.opacity(0.12)
			case .normal: p.base200
			}
		let border: Color = tone == .normal ? p.base300 : (tone == .ghost ? p.base300 : .clear)
		Button(action: action) {
			HStack(spacing: 6) {
				if let icon {
					Image(systemName: icon).font(.system(size: 13, weight: .medium))
				}
				Text(label)
					.font(.system(size: 13, weight: .medium))
					.lineLimit(1)
			}
			.padding(.horizontal, 10)
			.frame(height: 32)
			.webFullWidth(fullWidth)
			.foregroundStyle(fg)
			.background(bg)
			.clipShape(RoundedRectangle(cornerRadius: 6))
			.overlay(RoundedRectangle(cornerRadius: 6).stroke(border, lineWidth: tone == .normal || tone == .ghost ? 1 : 0))
		}
		.buttonStyle(.plain)
		.disabled(!enabled)
		.opacity(enabled ? 1 : 0.55)
	}
}

struct WebToggle: View {
	let label: String
	@Binding var checked: Bool
	var enabled = true
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		Button {
			checked.toggle()
		} label: {
			HStack(spacing: 8) {
				ZStack(alignment: checked ? .trailing : .leading) {
					Capsule()
						.fill(checked ? p.primary : p.base300)
						.frame(width: 36, height: 20)
					Circle()
						.fill(checked ? p.primaryContent : p.base100)
						.frame(width: 16, height: 16)
						.padding(.horizontal, 2)
				}
				Text(label)
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent)
					.lineLimit(1)
			}
		}
		.buttonStyle(.plain)
		.disabled(!enabled)
		.opacity(enabled ? 1 : 0.55)
		.accessibilityLabel(label)
	}
}

struct WebSelectOption: Identifiable {
	let id: String
	let label: String
}

struct WebSelect: View {
	let options: [WebSelectOption]
	@Binding var selection: String
	var label: String?
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		Menu {
			ForEach(options) { option in
				Button {
					selection = option.id
				} label: {
					if selection == option.id {
						Label(option.label, systemImage: "checkmark")
					} else {
						Text(option.label)
					}
				}
			}
		} label: {
			HStack(spacing: 8) {
				Text(options.first { $0.id == selection }?.label ?? "")
					.font(.system(size: 13))
					.lineLimit(1)
				Spacer(minLength: 8)
				Image(systemName: "chevron.down")
					.font(.system(size: 10, weight: .semibold))
					.foregroundStyle(p.baseContent.opacity(0.6))
			}
			.padding(.horizontal, 10)
			.frame(height: 32)
			.foregroundStyle(p.baseContent)
			.background(p.base100)
			.clipShape(RoundedRectangle(cornerRadius: 6))
			.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
		}
		.accessibilityLabel(label ?? "")
	}
}

struct WebAlert: View {
	let text: String
	var tone: Color?
	var icon = "exclamationmark.triangle"
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		let color = tone ?? p.baseContent.opacity(0.65)
		HStack(alignment: .top, spacing: 8) {
			Image(systemName: icon)
				.font(.system(size: 14, weight: .medium))
				.foregroundStyle(color)
			Text(text)
				.font(.system(size: 13))
				.foregroundStyle(p.baseContent)
				.fixedSize(horizontal: false, vertical: true)
			Spacer(minLength: 0)
		}
		.padding(10)
		.background(color.opacity(tone == nil ? 0.06 : 0.12))
		.clipShape(RoundedRectangle(cornerRadius: 8))
	}
}

struct WebNotice: View {
	let text: String
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		Text(text)
			.font(.system(size: 12))
			.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.7))
			.frame(maxWidth: .infinity, alignment: .leading)
	}
}

struct WebBadge: View {
	let text: String
	var tone: Color?
	var icon: String?
	var mono = false
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		let color = tone ?? p.baseContent.opacity(0.7)
		HStack(spacing: 4) {
			if let icon {
				Image(systemName: icon).font(.system(size: 10, weight: .medium))
			}
			Text(text)
				.font(.system(size: 11, weight: .medium, design: mono ? .monospaced : .default))
				.lineLimit(1)
		}
		.padding(.horizontal, 6)
		.padding(.vertical, 2)
		.foregroundStyle(color)
		.background(color.opacity(0.12))
		.clipShape(Capsule())
	}
}

struct WebGauge: View {
	let label: String
	let value: Double?
	var unit: String = "%"
	var maximum: Double = 100
	var detail: String?
	var high = false
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		let color = high ? p.error : p.baseContent
		let pct = value == nil ? 0 : min(1, max(0, (value ?? 0) / maximum))
		HStack(spacing: 10) {
			ZStack {
				Circle().stroke(p.base300, lineWidth: 4)
				Circle()
					.trim(from: 0, to: pct)
					.stroke(color, style: StrokeStyle(lineWidth: 4, lineCap: .round))
					.rotationEffect(.degrees(-90))
				Text(value == nil ? "—" : "\(Int((value ?? 0).rounded()))\(unit == "%" ? "%" : "°")")
					.font(.system(size: 10, weight: .medium, design: .monospaced))
					.foregroundStyle(color)
			}
			.frame(width: 52, height: 52)
			VStack(alignment: .leading, spacing: 1) {
				Text(label)
					.font(.system(size: 12))
					.foregroundStyle(p.baseContent.opacity(0.7))
				Text(value == nil ? "—" : String(format: "%.1f", value ?? 0) + unit)
					.font(.system(size: 14, weight: high ? .semibold : .regular, design: .monospaced))
					.foregroundStyle(color)
					.lineLimit(1)
				if high {
					Label("Yüksek", systemImage: "exclamationmark.triangle.fill")
						.font(.system(size: 11, weight: .medium))
						.foregroundStyle(p.error)
				} else if let detail {
					Text(detail)
						.font(.system(size: 11, design: .monospaced))
						.foregroundStyle(p.baseContent.opacity(0.6))
						.lineLimit(1)
				}
			}
			Spacer(minLength: 0)
		}
		.padding(.horizontal, 12)
		.padding(.vertical, 8)
	}
}

struct WebKVRows: View {
	let rows: [(String, String, Bool)]
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		VStack(spacing: 0) {
			ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
				HStack(alignment: .top, spacing: 8) {
					Text(row.0)
						.font(.system(size: 13))
						.foregroundStyle(p.baseContent.opacity(0.7))
						.frame(width: 110, alignment: .leading)
					Text(row.1)
						.font(.system(size: row.2 ? 12 : 13, design: row.2 ? .monospaced : .default))
						.foregroundStyle(p.baseContent)
						.frame(maxWidth: .infinity, alignment: .leading)
						.fixedSize(horizontal: false, vertical: true)
				}
				.padding(.horizontal, 12)
				.padding(.vertical, 6)
				.overlay(alignment: .bottom) {
					if index < rows.count - 1 {
						Rectangle().fill(p.base300).frame(height: 1)
					}
				}
			}
		}
	}
}

struct WebEmpty: View {
	let text: String
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		Text(text)
			.font(.system(size: 13))
			.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.7))
			.frame(maxWidth: .infinity)
			.padding(.vertical, 24)
			.padding(.horizontal, 16)
	}
}

// MARK: - Page chrome

/// Mirrors `PageHeader.svelte`: title, optional subtitle and right-aligned actions above a divider.
struct WebPageHeader: View {
	let title: String
	var subtitle: String?
	var trailing: AnyView?
	@Environment(\.colorScheme) private var scheme

	init(title: String, subtitle: String? = nil, trailing: AnyView? = nil) {
		self.title = title
		self.subtitle = subtitle
		self.trailing = trailing
	}

	var body: some View {
		let p = Palette.of(scheme)
		HStack(alignment: .bottom, spacing: 12) {
			VStack(alignment: .leading, spacing: 2) {
				Text(title)
					.font(.system(size: 20, weight: .semibold))
					.foregroundStyle(p.baseContent)
				if let subtitle, !subtitle.isEmpty {
					Text(subtitle)
						.font(.system(size: 13))
						.foregroundStyle(p.baseContent.opacity(0.7))
						.fixedSize(horizontal: false, vertical: true)
				}
			}
			Spacer(minLength: 0)
			if let trailing { trailing }
		}
		.padding(.bottom, 8)
		.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
	}
}

/// Label + control, like the web's stacked `<label class="label">…</label>` filter fields.
struct WebField<Content: View>: View {
	let label: String
	@ViewBuilder let content: Content
	@Environment(\.colorScheme) private var scheme

	init(_ label: String, @ViewBuilder content: () -> Content) {
		self.label = label
		self.content = content()
	}

	var body: some View {
		VStack(alignment: .leading, spacing: 3) {
			Text(label)
				.font(.system(size: 12))
				.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.7))
			content
		}
	}
}

struct WebSearchField: View {
	@Binding var text: String
	var placeholder: String
	var submitLabel: String? = "Ara"
	var onSubmit: (() -> Void)?
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		HStack(spacing: 6) {
			HStack(spacing: 6) {
				Image(systemName: "magnifyingglass")
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent.opacity(0.55))
				TextField(placeholder, text: $text)
					.font(.system(size: 13))
					.textInputAutocapitalization(.never)
					.autocorrectionDisabled()
					.onSubmit { onSubmit?() }
			}
			.padding(.horizontal, 8)
			.frame(height: 32)
			.background(p.base100)
			.clipShape(RoundedRectangle(cornerRadius: 6))
			.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
			.accessibilityLabel(placeholder)
			if let submitLabel {
				WebButton(label: submitLabel, tone: .normal) { onSubmit?() }
			}
		}
	}
}

struct WebInputStyle: ViewModifier {
	var mono = false
	@Environment(\.colorScheme) private var scheme

	func body(content: Content) -> some View {
		let p = Palette.of(scheme)
		content
			.font(.system(size: 13, design: mono ? .monospaced : .default))
			.foregroundStyle(p.baseContent)
			.padding(.horizontal, 8)
			.frame(height: 32)
			.background(p.base100)
			.clipShape(RoundedRectangle(cornerRadius: 6))
			.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
	}
}

extension View {
	func webInput(mono: Bool = false) -> some View { modifier(WebInputStyle(mono: mono)) }

	@ViewBuilder
	func webFullWidth(_ enabled: Bool) -> some View {
		if enabled {
			self.frame(maxWidth: .infinity)
		} else {
			self
		}
	}
}

// MARK: - Tables

/// Horizontal table shell: `overflow-x-auto` + 1 pt base300 border, like `.table`.
struct WebTable<Content: View>: View {
	var minWidth: CGFloat = 0
	@ViewBuilder let content: Content
	@Environment(\.colorScheme) private var scheme

	init(minWidth: CGFloat = 0, @ViewBuilder content: () -> Content) {
		self.minWidth = minWidth
		self.content = content()
	}

	var body: some View {
		let p = Palette.of(scheme)
		ScrollView(.horizontal, showsIndicators: false) {
			content.frame(minWidth: minWidth, alignment: .leading)
		}
		.background(p.base100)
		.clipShape(RoundedRectangle(cornerRadius: 8))
		.overlay(RoundedRectangle(cornerRadius: 8).stroke(p.base300, lineWidth: 1))
	}
}

struct WebTableRow<Content: View>: View {
	@ViewBuilder let content: Content
	@Environment(\.colorScheme) private var scheme

	init(@ViewBuilder content: () -> Content) { self.content = content() }

	var body: some View {
		let p = Palette.of(scheme)
		HStack(alignment: .top, spacing: 10) { content }
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
			.frame(maxWidth: .infinity, alignment: .leading)
			.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
	}
}

struct WebTableHead: View {
	let text: String
	var width: CGFloat?
	var alignment: Alignment = .leading
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		Text(text)
			.font(.system(size: 11, weight: .medium))
			.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.6))
			.lineLimit(1)
			.frame(width: width, alignment: alignment)
	}
}

struct WebCell: View {
	let text: String
	var mono = false
	var muted = false
	var width: CGFloat?
	var alignment: Alignment = .leading
	var lineLimit = 1
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		Text(text)
			.font(.system(size: mono ? 12 : 13, design: mono ? .monospaced : .default))
			.foregroundStyle(Palette.of(scheme).baseContent.opacity(muted ? 0.65 : 1))
			.lineLimit(lineLimit)
			.frame(width: width, alignment: alignment)
	}
}

// MARK: - Pager

struct WebPager: View {
	let page: Int
	let pages: Int
	let onPage: (Int) -> Void
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		HStack(spacing: 4) {
			WebIconButton(icon: "chevron.left", label: "Önceki", enabled: page > 1) {
				onPage(max(1, page - 1))
			}
			ForEach(window, id: \.self) { item in
				if item == 0 {
					Text("…")
						.font(.system(size: 12))
						.foregroundStyle(p.baseContent.opacity(0.5))
						.frame(width: 24)
				} else {
					Button { onPage(item) } label: {
						Text("\(item)")
							.font(.system(size: 12, weight: item == page ? .semibold : .regular, design: .monospaced))
							.foregroundStyle(item == page ? p.primaryContent : p.baseContent)
							.frame(width: 28, height: 28)
							.background(item == page ? p.primary : p.base100)
							.clipShape(RoundedRectangle(cornerRadius: 6))
							.overlay(RoundedRectangle(cornerRadius: 6).stroke(item == page ? Color.clear : p.base300, lineWidth: 1))
					}
					.buttonStyle(.plain)
					.accessibilityLabel("Sayfa \(item)")
				}
			}
			WebIconButton(icon: "chevron.right", label: "Sonraki", enabled: page < pages) {
				onPage(min(pages, page + 1))
			}
		}
	}

	private var window: [Int] {
		guard pages > 1 else { return [] }
		let start = max(1, min(page - 1, pages - 2))
		let end = min(pages, start + 2)
		var items = Array(start...end)
		if start > 1 { items.insert(0, at: 0) }
		if end < pages { items.append(0) }
		return items
	}
}

// MARK: - Icon button & sheet

struct WebIconButton: View {
	let icon: String
	var tone: WebButtonTone = .ghost
	let label: String
	var enabled = true
	let action: () -> Void
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		let fg: Color =
			switch tone {
			case .primary: p.primaryContent
			case .danger: p.error
			default: p.baseContent
			}
		let bg: Color =
			switch tone {
			case .primary: p.primary
			case .danger: p.error.opacity(0.12)
			default: p.base100
			}
		Button(action: action) {
			Image(systemName: icon)
				.font(.system(size: 13, weight: .medium))
				.foregroundStyle(fg)
				.frame(width: 28, height: 28)
				.background(bg)
				.clipShape(RoundedRectangle(cornerRadius: 6))
				.overlay(RoundedRectangle(cornerRadius: 6).stroke(tone == .primary || tone == .danger ? Color.clear : p.base300, lineWidth: 1))
		}
		.buttonStyle(.plain)
		.disabled(!enabled)
		.opacity(enabled ? 1 : 0.45)
		.accessibilityLabel(label)
	}
}

/// Modal/dialog shell styled like the web `modal-box`: header, scrollable body, action footer.
struct WebSheet<Content: View>: View {
	let title: String
	var subtitle: String?
	var saveLabel: String?
	var saveEnabled: Bool
	var cancelLabel: String
	let onCancel: () -> Void
	var onSave: (() -> Void)?
	@ViewBuilder let content: Content
	@Environment(\.colorScheme) private var scheme

	init(
		title: String,
		subtitle: String? = nil,
		saveLabel: String? = "Kaydet",
		saveEnabled: Bool = true,
		cancelLabel: String = "Vazgeç",
		onCancel: @escaping () -> Void,
		onSave: (() -> Void)? = nil,
		@ViewBuilder content: () -> Content
	) {
		self.title = title
		self.subtitle = subtitle
		self.saveLabel = saveLabel
		self.saveEnabled = saveEnabled
		self.cancelLabel = cancelLabel
		self.onCancel = onCancel
		self.onSave = onSave
		self.content = content()
	}

	var body: some View {
		let p = Palette.of(scheme)
		VStack(spacing: 0) {
			HStack(alignment: .top, spacing: 8) {
				VStack(alignment: .leading, spacing: 2) {
					Text(title)
						.font(.system(size: 16, weight: .semibold))
						.foregroundStyle(p.baseContent)
					if let subtitle {
						Text(subtitle)
							.font(.system(size: 12))
							.foregroundStyle(p.baseContent.opacity(0.7))
					}
				}
				Spacer(minLength: 8)
				WebButton(label: cancelLabel, tone: .ghost, action: onCancel)
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
			.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }

			ScrollView {
				VStack(alignment: .leading, spacing: 12) { content }
					.padding(12)
			}

			if let saveLabel {
				HStack(spacing: 8) {
					Spacer(minLength: 0)
					WebButton(label: saveLabel, tone: .primary, enabled: saveEnabled) { onSave?() }
				}
				.padding(.horizontal, 12)
				.padding(.vertical, 8)
				.overlay(alignment: .top) { Rectangle().fill(p.base300).frame(height: 1) }
			}
		}
		.background(p.base100.ignoresSafeArea())
	}
}

struct WebCopyField: View {
	let value: String
	var label: String
	var multiline = false
	@State private var copied = false
	@Environment(\.colorScheme) private var scheme

	init(value: String, label: String, multiline: Bool = false) {
		self.value = value
		self.label = label
		self.multiline = multiline
	}

	var body: some View {
		let p = Palette.of(scheme)
		HStack(alignment: .top, spacing: 8) {
			Text(value)
				.font(.system(size: 12, design: .monospaced))
				.foregroundStyle(p.baseContent)
				.textSelection(.enabled)
				.fixedSize(horizontal: false, vertical: true)
				.frame(maxWidth: .infinity, alignment: .leading)
			WebButton(label: copied ? "Kopyalandı" : "Kopyala", icon: copied ? "checkmark" : "doc.on.doc", tone: .ghost) {
				UIPasteboard.general.string = value
				copied = true
			}
		}
		.padding(8)
		.background(p.base200.opacity(0.4))
		.clipShape(RoundedRectangle(cornerRadius: 6))
		.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
		.accessibilityLabel(label)
	}
}


struct FlowRow<Content: View>: View {
	let spacing: CGFloat
	@ViewBuilder let content: Content

	var body: some View {
		FlowLayout(spacing: spacing) { content }
	}
}

struct FlowLayout: Layout {
	var spacing: CGFloat = 8

	func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
		let maxWidth = proposal.width ?? .infinity
		var x: CGFloat = 0
		var y: CGFloat = 0
		var rowHeight: CGFloat = 0
		var widest: CGFloat = 0
		for sub in subviews {
			let size = sub.sizeThatFits(.unspecified)
			if x > 0, x + size.width > maxWidth {
				widest = max(widest, x - spacing)
				x = 0
				y += rowHeight + spacing
				rowHeight = 0
			}
			x += size.width + spacing
			rowHeight = max(rowHeight, size.height)
		}
		widest = max(widest, x - spacing)
		return CGSize(width: min(maxWidth, widest), height: y + rowHeight)
	}

	func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
		var x = bounds.minX
		var y = bounds.minY
		var rowHeight: CGFloat = 0
		for sub in subviews {
			let size = sub.sizeThatFits(.unspecified)
			if x > bounds.minX, x + size.width > bounds.maxX {
				x = bounds.minX
				y += rowHeight + spacing
				rowHeight = 0
			}
			sub.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
			x += size.width + spacing
			rowHeight = max(rowHeight, size.height)
		}
	}
}

struct RoundedCornerShape: Shape {
	let bottom: CGFloat

	func path(in rect: CGRect) -> Path {
		Path(
			UIBezierPath(
				roundedRect: rect,
				byRoundingCorners: [.bottomLeft, .bottomRight],
				cornerRadii: CGSize(width: bottom, height: bottom)
			).cgPath
		)
	}
}
