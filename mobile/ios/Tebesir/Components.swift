import Charts
import SwiftUI

struct SectionHeader: View {
	let text: String
	@Environment(\.colorScheme) private var scheme
	var body: some View {
		Text(text)
			.font(.subheadline.weight(.semibold))
			.foregroundStyle(Palette.of(scheme).baseContent)
	}
}

struct StatusDot: View {
	let online: Bool
	@Environment(\.colorScheme) private var scheme
	var body: some View {
		Circle()
			.fill(online ? Palette.of(scheme).success : Palette.of(scheme).error)
			.frame(width: 8, height: 8)
	}
}

struct StatCard: View {
	let label: String
	let value: String
	var accent: Color?
	@Environment(\.colorScheme) private var scheme
	var body: some View {
		let p = Palette.of(scheme)
		VStack(alignment: .leading, spacing: 4) {
			Text(label)
				.font(.system(size: 12))
				.foregroundStyle(p.baseContent.opacity(0.7))
			HStack(spacing: 6) {
				if let accent { Circle().fill(accent).frame(width: 7, height: 7) }
				Text(value)
					.font(.system(size: 18, weight: .semibold, design: .monospaced))
					.foregroundStyle(p.baseContent)
			}
		}
		.frame(maxWidth: .infinity, alignment: .leading)
		.padding(12)
		.background(p.base100)
		.clipShape(RoundedRectangle(cornerRadius: 8))
		.overlay(RoundedRectangle(cornerRadius: 8).stroke(p.base300, lineWidth: 1))
	}
}

struct SeverityBadge: View {
	let severity: String
	@Environment(\.colorScheme) private var scheme
	var body: some View {
		let p = Palette.of(scheme)
		let color = p.severity(severity)
		Text(severityLabel(severity))
			.font(.caption2)
			.foregroundStyle(color)
			.padding(.horizontal, 6)
			.padding(.vertical, 2)
			.background(color.opacity(0.12))
			.clipShape(RoundedRectangle(cornerRadius: 3))
	}
}

struct EmptyBox: View {
	let text: String
	@Environment(\.colorScheme) private var scheme
	var body: some View {
		let p = Palette.of(scheme)
		Text(text)
			.font(.system(size: 13))
			.foregroundStyle(p.baseContent.opacity(0.7))
			.frame(maxWidth: .infinity)
			.padding(.vertical, 24)
			.padding(.horizontal, 16)
			.background(p.base100)
			.clipShape(RoundedRectangle(cornerRadius: 8))
			.overlay(
				RoundedRectangle(cornerRadius: 8)
					.stroke(p.base300, style: StrokeStyle(lineWidth: 1, dash: [4]))
			)
	}
}

struct LoadingBox: View {
	var body: some View {
		ProgressView()
			.frame(maxWidth: .infinity)
			.padding(24)
	}
}

/// Dark chalkboard placeholder used by the native remote desktop / terminal screens before a frame
/// arrives (mirrors the Compose `ChalkPlaceholder`).
struct ChalkPlaceholder: View {
	let text: String
	var body: some View {
		Text(text)
			.font(.footnote)
			.foregroundStyle(Color(hex: 0xE9E8DF).opacity(0.75))
			.multilineTextAlignment(.center)
			.frame(maxWidth: .infinity, maxHeight: .infinity)
			.padding(16)
			.background(Color(hex: 0x1B302B))
			.clipShape(RoundedRectangle(cornerRadius: 4))
	}
}

struct KeyValueRow: View {
	let label: String
	let value: String
	@Environment(\.colorScheme) private var scheme
	var body: some View {
		let p = Palette.of(scheme)
		HStack {
			Text(label).font(.caption).foregroundStyle(p.baseContent.opacity(0.65))
			Spacer()
			Text(value).font(.caption.monospaced()).foregroundStyle(p.baseContent)
		}
	}
}

struct DeviceRow: View {
	let device: DeviceSummary
	@Environment(\.colorScheme) private var scheme
	var body: some View {
		let p = Palette.of(scheme)
		HStack(spacing: 10) {
			StatusDot(online: device.online)
			VStack(alignment: .leading, spacing: 2) {
				Text(device.displayName)
					.font(.subheadline.weight(.medium))
					.foregroundStyle(p.baseContent)
					.lineLimit(1)
				Text([device.schoolName ?? "", device.place].filter { !$0.isEmpty }.joined(separator: " · "))
					.font(.caption2)
					.foregroundStyle(p.baseContent.opacity(0.65))
					.lineLimit(1)
				if let t = device.telemetry {
					Text(
						[
							t.cpuPct.map { "CPU %\(Int($0))" },
							t.memPct.map { "RAM %\(Int($0))" },
							t.diskPct.map { "Disk %\(Int($0))" }
						].compactMap { $0 }.joined(separator: "  ")
					)
					.font(.caption2.monospaced())
					.foregroundStyle(p.baseContent.opacity(0.6))
				}
				Text(Format.relative(device.lastSeenAt))
					.font(.caption2)
					.foregroundStyle(p.baseContent.opacity(0.5))
			}
			Spacer()
			if let alerts = device.openAlerts, alerts > 0 {
				Text("\(alerts)")
					.font(.caption2)
					.foregroundStyle(p.error)
					.padding(.horizontal, 6)
					.padding(.vertical, 2)
					.background(p.error.opacity(0.15))
					.clipShape(RoundedRectangle(cornerRadius: 3))
			}
			if let updates = device.upgradableCount, updates > 0 {
				Text("\(updates)")
					.font(.caption2)
					.foregroundStyle(p.info)
			}
		}
		.padding(.horizontal, 12)
		.padding(.vertical, 8)
		.background(p.base100)
		.clipShape(RoundedRectangle(cornerRadius: 8))
		.overlay(RoundedRectangle(cornerRadius: 8).stroke(p.base300, lineWidth: 1))
	}
}

struct MetricChart: View {
	let title: String
	let values: [Double]
	let color: Color
	@Environment(\.colorScheme) private var scheme
	var body: some View {
		let p = Palette.of(scheme)
		VStack(alignment: .leading, spacing: 2) {
			Text(title)
				.font(.caption2)
				.foregroundStyle(p.baseContent.opacity(0.6))
			if values.count > 1 {
				Chart(Array(values.enumerated()), id: \.offset) { index, value in
					LineMark(
						x: .value("Zaman", index),
						y: .value(title, value)
					)
					.foregroundStyle(color)
					.lineStyle(StrokeStyle(lineWidth: 2))
				}
				.chartYScale(domain: 0...100)
				.chartXAxis(.hidden)
				.chartYAxis {
					AxisMarks(position: .leading, values: [0, 50, 100]) { value in
						AxisGridLine().foregroundStyle(p.base300)
						AxisValueLabel().font(.system(size: 8)).foregroundStyle(p.baseContent.opacity(0.5))
					}
				}
				.frame(height: 80)
			} else {
				Text("Veri yok").font(.caption2).foregroundStyle(p.baseContent.opacity(0.5)).frame(height: 40)
			}
		}
	}
}
