import SwiftUI

// Layouts that follow the width they are given, not the kind of device: the same page is one column
// on a phone or in a narrow pane, and gets the web console's wide grid when there is room.

/// Cells of equal width in rows of equal height.
struct EqualGrid: Layout {
	var spacing: CGFloat = 0
	/// Number of columns for a width.
	let columns: (CGFloat) -> Int

	private func frames(_ width: CGFloat, _ subviews: Subviews) -> (rects: [CGRect], height: CGFloat) {
		let count = max(1, columns(width))
		let cell = (width - spacing * CGFloat(count - 1)) / CGFloat(count)
		var rects: [CGRect] = []
		var y: CGFloat = 0
		for start in stride(from: 0, to: subviews.count, by: count) {
			let row = subviews[start..<min(start + count, subviews.count)]
			let height = row.map { $0.sizeThatFits(ProposedViewSize(width: cell, height: nil)).height }.max() ?? 0
			for index in 0..<row.count {
				rects.append(CGRect(x: CGFloat(index) * (cell + spacing), y: y, width: cell, height: height))
			}
			y += height + spacing
		}
		return (rects, max(0, y - spacing))
	}

	func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
		let width = proposal.replacingUnspecifiedDimensions(by: CGSize(width: 360, height: 0)).width
		return CGSize(width: width, height: frames(width, subviews).height)
	}

	func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
		for (sub, rect) in zip(subviews, frames(bounds.width, subviews).rects) {
			sub.place(at: CGPoint(x: bounds.minX + rect.minX, y: bounds.minY + rect.minY), proposal: ProposedViewSize(rect.size))
		}
	}
}

private struct ColumnKey: LayoutValueKey {
	static let defaultValue = 0
}

private struct FillsColumnKey: EnvironmentKey {
	static let defaultValue = false
}

extension EnvironmentValues {
	/// Set inside `WebColumns`: a panel alone in its column is as tall as the row.
	var fillsColumn: Bool {
		get { self[FillsColumnKey.self] }
		set { self[FillsColumnKey.self] = newValue }
	}
}

extension View {
	/// Column inside `WebColumns`, counted from 0.
	func webColumn(_ index: Int) -> some View { layoutValue(key: ColumnKey.self, value: index) }
}

/// Side-by-side columns from `minWidth` on; below it, one column in the order of the source.
struct WebColumns<Content: View>: View {
	var weights: [CGFloat] = [1, 1]
	var minWidth: CGFloat = 640
	@ViewBuilder let content: Content

	var body: some View {
		ColumnsLayout(weights: weights, minWidth: minWidth) { content }
			.environment(\.fillsColumn, true)
	}
}

private struct ColumnsLayout: Layout {
	let weights: [CGFloat]
	let minWidth: CGFloat
	private let spacing: CGFloat = 12

	private func frames(_ width: CGFloat, _ subviews: Subviews) -> (rects: [CGRect], height: CGFloat) {
		let used = Set(subviews.map { $0[ColumnKey.self] })
		// A column without content (no alerts, no permission) leaves its room to the others.
		let single = width < minWidth || used.count < 2
		let shown = weights.indices.filter { single || used.contains($0) }
		let total = shown.reduce(0) { $0 + weights[$1] }
		let room = width - spacing * CGFloat(shown.count - 1)
		var left: [Int: (x: CGFloat, width: CGFloat)] = [:]
		var x: CGFloat = 0
		for index in shown {
			let own = room * weights[index] / total
			left[index] = (x, own)
			x += own + spacing
		}
		var rects: [CGRect] = []
		var bottoms: [Int: CGFloat] = [:]
		for sub in subviews {
			let key = single ? 0 : sub[ColumnKey.self]
			let column = single ? (x: 0, width: width) : left[key] ?? (x: 0, width: width)
			let y = bottoms[key].map { $0 + spacing } ?? 0
			let height = sub.sizeThatFits(ProposedViewSize(width: column.width, height: nil)).height
			rects.append(CGRect(x: column.x, y: y, width: column.width, height: height))
			bottoms[key] = y + height
		}
		let height = bottoms.values.max() ?? 0
		if !single {
			for (index, sub) in subviews.enumerated() where subviews.filter({ $0[ColumnKey.self] == sub[ColumnKey.self] }).count == 1 {
				rects[index].size.height = height
			}
		}
		return (rects, height)
	}

	func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
		let width = proposal.replacingUnspecifiedDimensions(by: CGSize(width: 360, height: 0)).width
		return CGSize(width: width, height: frames(width, subviews).height)
	}

	func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
		for (sub, rect) in zip(subviews, frames(bounds.width, subviews).rects) {
			sub.place(at: CGPoint(x: bounds.minX + rect.minX, y: bounds.minY + rect.minY), proposal: ProposedViewSize(rect.size))
		}
	}
}

/// A list and the record opened from it. With enough room they stand side by side; otherwise the
/// record covers the list, which keeps its filters and scroll position underneath. Turning the
/// tablet only moves the two, so a running terminal or remote desktop stays connected.
struct SplitPane<Master: View, Detail: View>: View {
	/// Title of the list, for the way back to it.
	let title: String
	let open: Bool
	let onClose: () -> Void
	/// Gets whether the list is a narrow column next to a record.
	@ViewBuilder let master: (Bool) -> Master
	@ViewBuilder let detail: Detail
	@Environment(\.colorScheme) private var scheme

	private let listWidth: CGFloat = 360

	var body: some View {
		let p = Palette.of(scheme)
		GeometryReader { geo in
			let split = geo.size.width >= 860
			let covered = open && !split
			ZStack(alignment: .topLeading) {
				master(open && split)
					.frame(width: open && split ? listWidth : geo.size.width)
					.accessibilityHidden(covered)
					.allowsHitTesting(!covered)
				if open {
					VStack(spacing: 0) {
						bar(split, p)
						detail
					}
					.background(p.base100.ignoresSafeArea())
					.overlay(alignment: .leading) {
						if split { Rectangle().fill(p.base300).frame(width: 1).ignoresSafeArea() }
					}
					.padding(.leading, split ? listWidth : 0)
				}
			}
		}
		.background(p.base100.ignoresSafeArea())
	}

	private func bar(_ split: Bool, _ p: Palette) -> some View {
		HStack(spacing: 0) {
			if split { Spacer(minLength: 0) }
			Button(action: onClose) {
				HStack(spacing: 5) {
					Image(systemName: split ? "xmark" : "chevron.left").font(.system(size: 14, weight: .semibold))
					// Only the icon: "Kapat" on a board's page is the command that shuts the board down.
					if !split { Text(title).font(.system(size: 13, weight: .medium)) }
				}
				.foregroundStyle(p.primary)
				.padding(.horizontal, 12)
				.frame(height: 40)
				.contentShape(Rectangle())
			}
			.buttonStyle(.plain)
			.keyboardShortcut(.cancelAction)
			.accessibilityLabel(split ? "Ayrıntıyı kapat" : title)
			if !split { Spacer(minLength: 0) }
		}
		.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
	}
}
