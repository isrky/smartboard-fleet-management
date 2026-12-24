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

/// Line over time. Gaps in the data stay gaps instead of being drawn as zero.
struct MetricChart: View {
	let title: String
	let unit: String
	let points: [(ts: String, value: Double?)]
	let color: Color
	@Environment(\.colorScheme) private var scheme

	private struct Sample: Identifiable {
		let id: Int
		let date: Date
		let value: Double
		/// Samples of one uninterrupted run share a segment.
		let segment: Int
	}

	private var samples: [Sample] {
		var segment = 0
		var out: [Sample] = []
		for (index, point) in points.enumerated() {
			guard let value = point.value, let date = Format.date(point.ts) else {
				segment += 1
				continue
			}
			out.append(Sample(id: index, date: date, value: value, segment: segment))
		}
		return out
	}

	var body: some View {
		let p = Palette.of(scheme)
		let samples = samples
		VStack(alignment: .leading, spacing: 2) {
			HStack {
				Text(title)
					.font(.caption2)
					.foregroundStyle(p.baseContent.opacity(0.6))
				Spacer(minLength: 0)
				if let last = samples.last {
					Text("Şu an \(Self.text(last.value, unit))")
						.font(.system(size: 11, design: .monospaced))
						.foregroundStyle(p.baseContent)
				}
			}
			if samples.count > 1 {
				Chart(samples) { sample in
					LineMark(
						x: .value("Zaman", sample.date),
						y: .value(title, sample.value),
						series: .value("Bölüm", sample.segment)
					)
					.foregroundStyle(color)
					.lineStyle(StrokeStyle(lineWidth: 2))
				}
				.chartYScale(domain: 0...100)
				.chartXAxis {
					AxisMarks(preset: .aligned, values: .automatic(desiredCount: 4)) { _ in
						AxisValueLabel(format: spansDays(samples) ? .dateTime.day().month(.abbreviated) : .dateTime.hour().minute())
							.font(.system(size: 8))
							.foregroundStyle(p.baseContent.opacity(0.5))
					}
				}
				.chartYAxis {
					AxisMarks(position: .leading, values: [0, 50, 100]) { _ in
						AxisGridLine().foregroundStyle(p.base300)
						AxisValueLabel().font(.system(size: 8)).foregroundStyle(p.baseContent.opacity(0.5))
					}
				}
				.environment(\.locale, Locale(identifier: "tr_TR"))
				.frame(height: 96)
				// The top axis label is centred on its line and would touch the title.
				.padding(.top, 5)
			} else {
				Text("Veri yok").font(.caption2).foregroundStyle(p.baseContent.opacity(0.5)).frame(height: 40)
			}
		}
	}

	private func spansDays(_ samples: [Sample]) -> Bool {
		guard let first = samples.first, let last = samples.last else { return false }
		return last.date.timeIntervalSince(first.date) > 36 * 3600
	}

	/// Turkish writes the percent sign first (%35,1); other units trail the value.
	static func text(_ value: Double, _ unit: String) -> String {
		let number = value.formatted(.number.precision(.fractionLength(0...1)).locale(Locale(identifier: "tr_TR")))
		return unit == "%" ? "%\(number)" : "\(number)\(unit)"
	}
}
