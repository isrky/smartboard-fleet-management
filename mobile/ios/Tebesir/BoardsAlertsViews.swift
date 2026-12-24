import SwiftUI

struct BoardsView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var query = ""
	@State private var status = ""
	@State private var school = ""
	@State private var page = 1
	@State private var selecting = false
	@State private var selected: Set<String> = []
	@State private var draft: CommandDraft?
	/// Board shown beside the list on a tablet; a phone opens it as a page of its own.
	@State private var open: String?
	@Environment(\.tablet) private var tablet

	init(open: String? = nil) { _open = State(initialValue: open) }

	private var filter: DeviceQuery {
		DeviceQuery(text: query.trimmingCharacters(in: .whitespaces), status: status, school: school, page: page)
	}
	private var filtered: Bool { !filter.text.isEmpty || !status.isEmpty || !school.isEmpty }

	private func clearFilters() {
		query = ""
		status = ""
		school = ""
		page = 1
	}

	var body: some View {
		if tablet {
			SplitPane(title: "Tahtalar", open: open != nil, onClose: { open = nil }) { narrow in
				page(narrow: narrow)
			} detail: {
				if let open { DeviceView(deviceId: open).id(open) }
			}
		} else {
			page(narrow: false)
		}
	}

	/// `narrow`: a column next to an open board, which needs the room for its rows.
	private func page(narrow: Bool) -> some View {
		let p = Palette.of(scheme)
		let items = model.devices?.items ?? []
		let total = model.devices?.total ?? 0
		let pageSize = max(model.devices?.pageSize ?? 50, 1)
		let pages = max(1, Int(ceil(Double(total) / Double(pageSize))))
		let current = min(max(page, 1), pages)
		let firstRow = total == 0 ? 0 : (current - 1) * pageSize + 1
		let lastRow = min(total, current * pageSize)

		return ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Tahtalar",
					subtitle: narrow ? nil : "Okullardaki etkileşimli tahtaların anlık durumu",
					trailing: !narrow && model.me?.can("enroll") == true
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

				if !narrow {
					WebStatusStrip(cells: stripCells(items, total: total, counts: model.devices?.counts, p))
				}

				FlowRow(spacing: 8) {
					WebField("Tahta ara") {
						WebSearchField(
							text: $query,
							placeholder: "Ad, makine adı, seri no veya IP",
							submitLabel: nil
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
					if let schools = model.me?.schools, schools.count > 1 {
						WebField("Okul") {
							WebSelect(
								options: [WebSelectOption(id: "", label: "Tüm okullar")]
									+ schools.map { WebSelectOption(id: $0.id, label: $0.name) },
								selection: $school,
								label: "Okul"
							)
							.frame(width: 200)
						}
					}
					if filtered {
						WebButton(label: "Filtreleri temizle", icon: "line.3.horizontal.decrease.circle", tone: .ghost) {
							clearFilters()
						}
						.padding(.top, 15)
					}
				}

				if model.devices == nil {
					if model.loading {
						LoadingBox()
					} else {
						WebLoadError(text: "Tahtalar yüklenemedi.") { await model.loadDevices(filter) }
					}
				} else if total == 0 {
					emptyState(p)
				} else {
					if model.can("command") { selectionBar(items) }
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
		.refreshable { await model.loadDevices(filter) }
		.onChange(of: query) { _, _ in page = 1 }
		.onChange(of: status) { _, _ in page = 1 }
		.onChange(of: school) { _, _ in page = 1 }
		.liveScreen(.boards)
		.task(id: filter) {
			if !query.isEmpty {
				try? await Task.sleep(for: .milliseconds(300))
				if Task.isCancelled { return }
			}
			await model.loadDevices(filter)
		}
		.sheet(item: $draft) { draft in
			CommandSheet(draft: draft) {
				selecting = false
				selected = []
			}
		}
	}

	/// The web's row checkboxes and bulk bar: pick boards on any page, then send one command to all.
	private func selectionBar(_ items: [DeviceSummary]) -> some View {
		// One row of fixed height: the count changes with every tap and must not move the list below.
		HStack(spacing: 8) {
			if selecting {
				WebButton(label: "Gönder (\(selected.count))", icon: "paperplane", tone: .primary, enabled: !selected.isEmpty) {
					draft = CommandDraft(deviceIds: Array(selected))
				}
				WebButton(label: "Tümünü seç", icon: "checkmark.square") { selected.formUnion(items.map(\.id)) }
				WebButton(label: "Vazgeç", tone: .ghost) {
					selecting = false
					selected = []
				}
			} else {
				WebButton(label: "Seç", icon: "checkmark.square") { selecting = true }
			}
			Spacer(minLength: 0)
		}
		.lineLimit(1)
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

	/// The web's table where it fits, its list rows elsewhere.
	@ViewBuilder
	private func deviceList(_ items: [DeviceSummary], _ p: Palette) -> some View {
		if tablet {
			ViewThatFits(in: .horizontal) {
				boardTable(items, .full, p)
				boardTable(items, .medium, p)
				boardTable(items, .small, p)
				boardRows(items, p)
			}
		} else {
			boardRows(items, p)
		}
	}

	private func boardTable(_ items: [DeviceSummary], _ size: BoardColumns, _ p: Palette) -> some View {
		WebPanel {
			HStack(spacing: 12) {
				if selecting { Color.clear.frame(width: 18, height: 1) }
				WebTableHead(text: "Durum", width: 88)
				WebTableHead(text: "Tahta").frame(minWidth: 150, maxWidth: .infinity, alignment: .leading)
				if size != .small { WebTableHead(text: "ETAP", width: 52) }
				WebTableHead(text: "İşlemci", width: 48, alignment: .trailing)
				if size != .small { WebTableHead(text: "Bellek", width: 48, alignment: .trailing) }
				WebTableHead(text: "Disk", width: 44, alignment: .trailing)
				WebTableHead(text: "Sıcaklık", width: 52, alignment: .trailing)
				if size == .full { WebTableHead(text: "Oturumdaki öğretmen", width: 124) }
				WebTableHead(text: "Güncelleme", width: 66, alignment: .trailing)
				WebTableHead(text: "Son görülme", width: 92, alignment: .trailing)
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
			.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
			ForEach(items) { device in
				let t = device.telemetry
				row(device) {
					HStack(spacing: 12) {
						if selecting { check(device, p) }
						status(device, p).frame(width: 88, alignment: .leading)
						VStack(alignment: .leading, spacing: 2) {
							name(device, p)
							Text([device.place.isEmpty ? "Sınıf atanmamış" : device.place, device.schoolName ?? ""].filter { !$0.isEmpty }.joined(separator: " — "))
								.font(.system(size: 11))
								.foregroundStyle(p.baseContent.opacity(0.7))
								.lineLimit(1)
						}
						.frame(minWidth: 150, maxWidth: .infinity, alignment: .leading)
						if size != .small { WebCell(text: device.etapVersion ?? "—", mono: true, width: 52) }
						number(device.online ? t?.cpuPct : nil, width: 48, p)
						if size != .small { number(device.online ? t?.memPct : nil, width: 48, p) }
						number(t?.diskPct, high: (t?.diskPct ?? 0) >= 90, width: 44, p)
						number(device.online ? t?.tempC : nil, high: (t?.tempC ?? 0) >= 80, unit: "°C", width: 52, p)
						if size == .full {
							WebCell(text: device.online ? t?.activeUser ?? "—" : "—", mono: true, muted: t?.activeUser == nil, width: 124)
						}
						let updates = device.upgradableCount ?? 0
						Group {
							if updates > 0 { WebBadge(text: "\(updates)", tone: p.info, mono: true) } else { WebCell(text: "0", mono: true, muted: true) }
						}
						.frame(width: 66, alignment: .trailing)
						WebCell(text: Format.relative(device.lastSeenAt), mono: true, muted: true, width: 92, alignment: .trailing)
					}
					.padding(.horizontal, 12)
					.frame(minHeight: 48)
					.background(selected.contains(device.id) ? p.base200 : .clear)
					.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
					.contentShape(Rectangle())
				}
				.buttonStyle(.plain)
			}
		}
	}

	private func number(_ value: Double?, high: Bool = false, unit: String = "%", width: CGFloat, _ p: Palette) -> some View {
		Text(value.map { MetricChart.text($0.rounded(), unit) } ?? "—")
			.font(.system(size: 12, weight: high ? .semibold : .regular, design: .monospaced))
			.foregroundStyle(high ? p.warning : p.baseContent.opacity(value == nil ? 0.5 : 1))
			.lineLimit(1)
			.frame(width: width, alignment: .trailing)
	}

	private func check(_ device: DeviceSummary, _ p: Palette) -> some View {
		Image(systemName: selected.contains(device.id) ? "checkmark.square.fill" : "square")
			.font(.system(size: 17))
			.foregroundStyle(selected.contains(device.id) ? p.primary : p.baseContent.opacity(0.5))
			.frame(width: 18)
	}

	private func name(_ device: DeviceSummary, _ p: Palette) -> some View {
		HStack(spacing: 6) {
			Text(device.displayName)
				.font(.system(size: 13, weight: .medium))
				.foregroundStyle(p.baseContent)
				.lineLimit(1)
			if let alerts = device.openAlerts, alerts > 0 {
				WebBadge(text: "\(alerts)", tone: p.warning, icon: "exclamationmark.triangle")
			}
		}
	}

	private func status(_ device: DeviceSummary, _ p: Palette) -> some View {
		HStack(spacing: 5) {
			Circle()
				.fill(device.online ? p.success : p.error)
				.frame(width: 7, height: 7)
			Text(device.online ? "Çevrimiçi" : "Çevrimdışı")
				.font(.system(size: 11, weight: .medium))
				.foregroundStyle(p.baseContent)
		}
	}

	private func boardRows(_ items: [DeviceSummary], _ p: Palette) -> some View {
		WebPanel {
			ForEach(items) { device in
				row(device) {
					WebTableRow {
						if selecting { check(device, p) }
						VStack(alignment: .leading, spacing: 3) {
							name(device, p)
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
							status(device, p)
							Text(Format.relative(device.lastSeenAt))
								.font(.system(size: 11, design: .monospaced))
								.foregroundStyle(p.baseContent.opacity(0.65))
						}
					}
					.background(open == device.id ? p.base200 : .clear)
					.overlay(alignment: .leading) {
						if open == device.id { Rectangle().fill(p.primary).frame(width: 3) }
					}
				}
				.buttonStyle(.plain)
			}
		}
	}

	/// Opens the board, or toggles it while selecting.
	@ViewBuilder
	private func row<Label: View>(_ device: DeviceSummary, @ViewBuilder label: () -> Label) -> some View {
		if selecting {
			Button {
				if selected.remove(device.id) == nil { selected.insert(device.id) }
			} label: { label() }
				.accessibilityAddTraits(selected.contains(device.id) ? .isSelected : [])
		} else if tablet {
			Button { open = device.id } label: { label() }
				.accessibilityAddTraits(open == device.id ? .isSelected : [])
		} else {
			NavigationLink { DeviceView(deviceId: device.id) } label: { label() }
		}
	}

	private func metricText(_ label: String, _ value: Double?, high: Bool = false, unit: String = "%", p: Palette) -> some View {
		HStack(spacing: 3) {
			Text(label)
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))
			Text(value.map { MetricChart.text($0.rounded(), unit) } ?? "—")
				.font(.system(size: 11, design: .monospaced))
				.foregroundStyle(high ? p.warning : p.baseContent)
		}
	}

	@ViewBuilder
	private func emptyState(_ p: Palette) -> some View {
		VStack(alignment: .leading, spacing: 8) {
			HStack(spacing: 8) {
				Image(systemName: filtered ? "magnifyingglass" : "rectangle.on.rectangle.slash")
					.font(.system(size: 22))
					.foregroundStyle(p.baseContent.opacity(0.5))
				VStack(alignment: .leading, spacing: 2) {
					Text(filtered ? "Filtrelerle eşleşen tahta yok" : "Henüz kayıtlı tahta yok")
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
					clearFilters()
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

/// How many of the web table's columns are shown.
private enum BoardColumns {
	case full, medium, small
}
