import SwiftUI

struct BoardsView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var query = ""
	@State private var status = ""
	@State private var page = 1

	var body: some View {
		let p = Palette.of(scheme)
		let items = model.devices?.items ?? []
		let total = model.devices?.total ?? 0
		let pageSize = max(model.devices?.pageSize ?? 50, 1)
		let pages = max(1, Int(ceil(Double(total) / Double(pageSize))))
		let current = min(max(page, 1), pages)
		let firstRow = total == 0 ? 0 : (current - 1) * pageSize + 1
		let lastRow = min(total, current * pageSize)

		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Tahtalar",
					subtitle: "Okullardaki etkileşimli tahtaların anlık durumu",
					trailing: model.me?.can("enroll") == true
						? AnyView(
							NavigationLink { EnrollmentView() } label: {
								HStack(spacing: 6) {
									Image(systemName: "plus.circle").font(.system(size: 13, weight: .medium))
									Text("Tahta ekle").font(.system(size: 13, weight: .medium))
								}
								.padding(.horizontal, 10)
								.frame(height: 32)
								.foregroundStyle(p.baseContent)
								.background(p.base200)
								.clipShape(RoundedRectangle(cornerRadius: 6))
								.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
							}
							.buttonStyle(.plain)
						)
						: nil
				)

				WebStatusStrip(cells: stripCells(items, total: total, counts: model.devices?.counts, p))

				FlowRow(spacing: 8) {
					WebField("Tahta ara") {
						WebSearchField(
							text: $query,
							placeholder: "Ad, makine adı, seri no veya IP",
							submitLabel: nil,
							onSubmit: { Task { await load(current: 1) } }
						)
						.frame(minWidth: 220)
					}
					WebField("Durum") {
						WebSelect(
							options: [
								WebSelectOption(id: "", label: "Tümü"),
								WebSelectOption(id: "online", label: "Çevrimiçi"),
								WebSelectOption(id: "offline", label: "Çevrimdışı")
							],
							selection: $status,
							label: "Durum"
						)
						.frame(width: 150)
					}
					if !query.isEmpty || !status.isEmpty {
						WebButton(label: "Filtreleri temizle", icon: "line.3.horizontal.decrease.circle", tone: .ghost) {
							query = ""
							status = ""
							page = 1
						}
						.padding(.top, 15)
					}
				}

				if model.loading && model.devices == nil {
					LoadingBox()
				} else if total == 0 {
					emptyState(p)
				} else if items.isEmpty && model.loading {
					LoadingBox()
				} else {
					deviceList(items, p)
					HStack(spacing: 8) {
						Text("\(total) tahtadan \(firstRow)–\(lastRow) arası")
							.font(.system(size: 11, design: .monospaced))
							.foregroundStyle(p.baseContent.opacity(0.7))
						Spacer(minLength: 0)
						if pages > 1 {
							WebPager(page: current, pages: pages) { next in
								page = next
							}
						}
					}
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.refreshable { await model.loadDevices(query: query, status: status, page: page) }
		.onChange(of: query) { _, _ in
			if page != 1 { page = 1 }
		}
		.onChange(of: status) { _, _ in
			if page != 1 { page = 1 }
		}
		.task(id: "\(query)-\(status)-\(page)") {
			if !query.isEmpty {
				try? await Task.sleep(for: .milliseconds(300))
			}
			await model.loadDevices(query: query, status: status, page: page)
		}
	}

	private func load(current: Int) async {
		page = current
		await model.loadDevices(query: query, status: status, page: current)
	}

	private func stripCells(
		_ items: [DeviceSummary],
		total: Int,
		counts: FleetCounts?,
		_ p: Palette
	) -> [WebStatusCell] {
		// The API returns counts for the whole filtered set; adding up the page under-reports as
		// soon as there is more than one page of boards.
		let pageOnline = items.filter(\.online).count
		let online = counts?.online ?? pageOnline
		let offline = counts?.offline ?? max(0, items.count - pageOnline)
		let inUse = counts?.inUse ?? items.filter { $0.online && $0.telemetry?.activeUser != nil }.count
		let updates = counts?.updates ?? items.filter { ($0.upgradableCount ?? 0) > 0 }.count
		let diskHigh = counts?.diskHigh ?? items.filter { ($0.telemetry?.diskPct ?? 0) >= 90 }.count
		return [
			WebStatusCell(label: "Tahta", value: "\(counts?.total ?? total)", large: true),
			WebStatusCell(label: "Çevrimiçi", value: "\(online)", large: true, tint: p.success),
			WebStatusCell(label: "Çevrimdışı", value: "\(offline)", large: true, tint: p.error),
			WebStatusCell(label: "Derste kullanımda", value: "\(inUse)", large: true),
			WebStatusCell(label: "Güncelleme bekleyen", value: "\(updates)", large: true, tint: p.warning),
			WebStatusCell(label: "Disk %90 üstü", value: "\(diskHigh)", large: true)
		]
	}

	@ViewBuilder
	private func deviceList(_ items: [DeviceSummary], _ p: Palette) -> some View {
		WebPanel {
			ForEach(items) { device in
				NavigationLink { DeviceView(deviceId: device.id) } label: {
					WebTableRow {
						VStack(alignment: .leading, spacing: 3) {
							HStack(spacing: 6) {
								Text(device.displayName)
									.font(.system(size: 13, weight: .medium))
									.foregroundStyle(p.baseContent)
									.lineLimit(1)
								if let alerts = device.openAlerts, alerts > 0 {
									WebBadge(text: "\(alerts)", tone: p.warning, icon: "exclamationmark.triangle")
								}
							}
							Text(device.place.isEmpty ? "Sınıf atanmamış" : device.place)
								.font(.system(size: 11))
								.foregroundStyle(p.baseContent.opacity(0.7))
								.lineLimit(1)
							HStack(spacing: 10) {
								metricText("CPU", device.online ? device.telemetry?.cpuPct : nil, p: p)
								metricText("Disk", device.telemetry?.diskPct, high: (device.telemetry?.diskPct ?? 0) >= 90, p: p)
								metricText("Sıcaklık", device.online ? device.telemetry?.tempC : nil, high: (device.telemetry?.tempC ?? 0) >= 80, unit: "°C", p: p)
							}
							if let updates = device.upgradableCount, updates > 0 {
								WebBadge(text: "\(updates) güncelleme", tone: p.info, mono: true)
							}
						}
						Spacer(minLength: 0)
						VStack(alignment: .trailing, spacing: 3) {
							HStack(spacing: 5) {
								Circle()
									.fill(device.online ? p.success : p.error)
									.frame(width: 7, height: 7)
								Text(device.online ? "Çevrimiçi" : "Çevrimdışı")
									.font(.system(size: 11, weight: .medium))
									.foregroundStyle(p.baseContent)
							}
							Text(Format.relative(device.lastSeenAt))
								.font(.system(size: 11, design: .monospaced))
								.foregroundStyle(p.baseContent.opacity(0.65))
						}
					}
				}
				.buttonStyle(.plain)
			}
		}
	}

	private func metricText(_ label: String, _ value: Double?, high: Bool = false, unit: String = "%", p: Palette) -> some View {
		HStack(spacing: 3) {
			Text(label)
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))
			Text(value.map { "\(Int($0.rounded()))\(unit)" } ?? "—")
				.font(.system(size: 11, design: .monospaced))
				.foregroundStyle(high ? p.warning : p.baseContent)
		}
	}

	@ViewBuilder
	private func emptyState(_ p: Palette) -> some View {
		let filtered = !query.isEmpty || !status.isEmpty
		VStack(alignment: .leading, spacing: 8) {
			HStack(spacing: 8) {
				Image(systemName: filtered ? "magnifyingglass" : "rectangle.on.rectangle.slash")
					.font(.system(size: 22))
					.foregroundStyle(p.baseContent.opacity(0.5))
				VStack(alignment: .leading, spacing: 2) {
					Text(filtered ? "Filtrelerle eşleşen tahta yok" : "Bu okulda henüz kayıtlı tahta yok")
						.font(.system(size: 14, weight: .semibold))
						.foregroundStyle(p.baseContent)
					Text(filtered
						? "Yukarıdaki etkin filtrelerden birini kaldırın ya da hepsini temizleyin."
						: "Tahtalar, BT ekibi Pardus ETAP üzerine ajanı kurup kayıt anahtarıyla eşleştirdiğinde burada görünür.")
						.font(.system(size: 13))
						.foregroundStyle(p.baseContent.opacity(0.7))
						.fixedSize(horizontal: false, vertical: true)
				}
			}
			if filtered {
				WebButton(label: "Filtreleri temizle", icon: "line.3.horizontal.decrease.circle", tone: .normal) {
					query = ""
					status = ""
					page = 1
				}
			} else if model.me?.can("enroll") == true {
				NavigationLink { EnrollmentView() } label: {
					HStack(spacing: 6) {
						Image(systemName: "plus.circle").font(.system(size: 13, weight: .medium))
						Text("Tahta ekle").font(.system(size: 13, weight: .medium))
					}
					.padding(.horizontal, 10)
					.frame(height: 32)
					.foregroundStyle(p.primaryContent)
					.background(p.primary)
					.clipShape(RoundedRectangle(cornerRadius: 6))
				}
				.buttonStyle(.plain)
			}
		}
		.padding(16)
		.frame(maxWidth: .infinity, alignment: .leading)
		.background(p.base100)
		.clipShape(RoundedRectangle(cornerRadius: 8))
		.overlay(
			RoundedRectangle(cornerRadius: 8)
				.stroke(p.base300, style: StrokeStyle(lineWidth: 1, dash: [4]))
		)
	}
}
