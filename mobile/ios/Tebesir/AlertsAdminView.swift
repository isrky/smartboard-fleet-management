import SwiftUI

struct AlertsAdminView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var tab: String

	init(initialTab: String = "active") {
		_tab = State(initialValue: initialTab)
	}

	@State private var severity = ""
	@State private var statusFilter = ""
	@State private var ruleFilter = ""
	@State private var schoolFilter = ""
	@State private var selected: Set<String> = []
	@State private var deleteIds: [String] = []
	@State private var deleteTitle = ""
	@State private var deleteBody = ""
	@State private var newRule = false
	@State private var editRule: AlertRuleRow?
	@State private var deleteRule: AlertRuleRow?
	@State private var newChannel = false
	@State private var editChannel: ChannelRow?
	@State private var deleteChannel: ChannelRow?

	private var canManage: Bool { model.me?.can("manage_alerts") == true }
	private var canAcknowledge: Bool { model.me?.can("command") == true }

	var body: some View {
		let p = Palette.of(scheme)
		let counts = model.alerts?.counts
		let items = model.alerts?.items ?? []
		let filtered = filteredAlerts(items)

		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Uyarılar",
					subtitle: "Tahtalardan gelen sorunlar, uyarı kuralları ve bildirim kanalları"
				)

				WebStatusStrip(cells: [
					WebStatusCell(label: "Kritik", value: "\(counts?.critical ?? 0)", large: true, tint: p.error),
					WebStatusCell(label: "Uyarı", value: "\(counts?.warning ?? 0)", large: true, tint: p.warning),
					WebStatusCell(label: "Bilgi", value: "\(counts?.info ?? 0)", large: true, tint: p.info),
					WebStatusCell(label: "Onaylandı", value: "\(counts?.acknowledged ?? 0)", large: true),
					WebStatusCell(label: "Son 7 gün çözülen", value: "\(counts?.resolved ?? 0)", large: true, tint: p.success),
					WebStatusCell(
						label: "Etkin kural",
						value: "\((model.alertMeta?.rules ?? []).filter { $0.enabled == true }.count)",
						large: true
					)
				])

				WebTabBar(items: tabItems(counts), selection: $tab)

				if tab == "active" || tab == "history" {
					filters(items, p)
					if tab == "active" {
						selectionToolbar(filtered, p)
					}
					if filtered.isEmpty && model.loading {
						LoadingBox()
					} else if filtered.isEmpty {
						emptyAlerts(p)
					} else {
						alertTable(filtered, p)
					}
					if tab == "history" && !filtered.isEmpty {
						WebNotice(text: "Koşul ortadan kalkınca uyarılar kendiliğinden çözülür; burada son 7 gün gösterilir.")
							.padding(.horizontal, 4)
					}
				} else if tab == "rules" {
					rulesTab(p)
				} else {
					channelsTab(p)
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.refreshable {
			if tab == "active" || tab == "history" { await model.loadAlerts(tab: tab, severity: severity) }
			else { await model.loadAlertMeta() }
		}
		.task(id: "\(tab)-\(severity)") {
			if model.alertMeta == nil { await model.loadAlertMeta() }
			if tab == "active" || tab == "history" {
				await model.loadAlerts(tab: tab, severity: severity)
			} else {
				await model.loadAlertMeta()
			}
		}
		.onChange(of: tab) { _, _ in
			selected.removeAll()
			statusFilter = ""
			ruleFilter = ""
			schoolFilter = ""
		}
		.confirmationDialog(deleteTitle, isPresented: Binding(
			get: { !deleteIds.isEmpty },
			set: { if !$0 { deleteIds = [] } }
		), titleVisibility: .visible) {
			Button("Sil", role: .destructive) {
				let ids = deleteIds
				deleteIds = []
				selected.subtract(ids)
				Task { await model.deleteAlerts(ids) }
			}
			Button("Vazgeç", role: .cancel) { deleteIds = [] }
		} message: {
			Text(deleteBody)
		}
		.confirmationDialog(
			"Kuralı sil",
			isPresented: Binding(get: { deleteRule != nil }, set: { if !$0 { deleteRule = nil } }),
			titleVisibility: .visible
		) {
			Button("Sil", role: .destructive) {
				if let deleteRule { Task { await model.deleteRule(deleteRule.id) } }
				deleteRule = nil
			}
			Button("Vazgeç", role: .cancel) { deleteRule = nil }
		} message: {
			Text("Kural ve ona bağlı tüm açık ve geçmiş uyarılar silinir. Bu işlem geri alınamaz.")
		}
		.confirmationDialog(
			"Kanalı sil",
			isPresented: Binding(get: { deleteChannel != nil }, set: { if !$0 { deleteChannel = nil } }),
			titleVisibility: .visible
		) {
			Button("Sil", role: .destructive) {
				if let deleteChannel { Task { await model.deleteChannel(deleteChannel.id) } }
				deleteChannel = nil
			}
			Button("Vazgeç", role: .cancel) { deleteChannel = nil }
		} message: {
			Text("Kanal silinir. Bu işlem geri alınamaz.")
		}
		.sheet(isPresented: $newRule) { RuleSheet(rule: nil).environment(model) }
		.sheet(item: $editRule) { rule in RuleSheet(rule: rule).environment(model) }
		.sheet(isPresented: $newChannel) { ChannelSheet(channel: nil).environment(model) }
		.sheet(item: $editChannel) { channel in ChannelSheet(channel: channel).environment(model) }
	}

	private func tabItems(_ counts: AlertCounts?) -> [WebTabItem] {
		let critical = counts?.critical ?? 0
		let warning = counts?.warning ?? 0
		let info = counts?.info ?? 0
		let acknowledged = counts?.acknowledged ?? 0
		let activeCount: Int = critical + warning + info + acknowledged
		return [
			WebTabItem(id: "active", label: "Etkin uyarılar", icon: "bell", badge: "\(activeCount)"),
			WebTabItem(id: "history", label: "Çözülenler (7 gün)", icon: "clock.arrow.circlepath", badge: "\(counts?.resolved ?? 0)"),
			WebTabItem(id: "rules", label: "Kurallar", icon: "list.bullet.clipboard", badge: "\((model.alertMeta?.rules ?? []).count)"),
			WebTabItem(id: "channels", label: "Bildirim kanalları", icon: "dot.radiowaves.left.and.right", badge: "\((model.alertMeta?.channels ?? []).count)")
		]
	}

	private func filteredAlerts(_ items: [AlertRow]) -> [AlertRow] {
		items.filter { row in
			(statusFilter.isEmpty || row.status == statusFilter)
				&& (ruleFilter.isEmpty || row.ruleId == ruleFilter)
				&& (schoolFilter.isEmpty || row.schoolName == schoolFilter)
		}
	}

	private func filters(_ items: [AlertRow], _ p: Palette) -> some View {
		let schools = Array(Set(items.compactMap(\.schoolName))).sorted()
		let rules = model.alerts?.rules ?? []
		let activeFilters = !severity.isEmpty || !statusFilter.isEmpty || !ruleFilter.isEmpty || !schoolFilter.isEmpty
		return VStack(alignment: .leading, spacing: 8) {
			FlowRow(spacing: 8) {
				WebField("Okul") {
					WebSelect(
						options: [WebSelectOption(id: "", label: "Tüm okullar")]
							+ schools.map { WebSelectOption(id: $0, label: $0) },
						selection: $schoolFilter,
						label: "Okul"
					)
					.frame(width: 170)
				}
				WebField("Önem") {
					WebSelect(
						options: [
							WebSelectOption(id: "", label: "Tümü"),
							WebSelectOption(id: "critical", label: "Kritik"),
							WebSelectOption(id: "warning", label: "Uyarı"),
							WebSelectOption(id: "info", label: "Bilgi")
						],
						selection: $severity,
						label: "Önem"
					)
					.frame(width: 130)
				}
				if tab == "active" {
					WebField("Durum") {
						WebSelect(
							options: [
								WebSelectOption(id: "", label: "Açık ve onaylanan"),
								WebSelectOption(id: "open", label: "Açık"),
								WebSelectOption(id: "acknowledged", label: "Onaylandı")
							],
							selection: $statusFilter,
							label: "Durum"
						)
						.frame(width: 160)
					}
				}
				WebField("Kural") {
					WebSelect(
						options: [WebSelectOption(id: "", label: "Tümü")]
							+ rules.map { WebSelectOption(id: $0.id, label: $0.name) },
						selection: $ruleFilter,
						label: "Kural"
					)
					.frame(width: 170)
				}
				if activeFilters {
					WebButton(label: "Filtreleri temizle", icon: "line.3.horizontal.decrease.circle", tone: .ghost) {
						severity = ""
						statusFilter = ""
						ruleFilter = ""
						schoolFilter = ""
					}
					.padding(.top, 15)
				}
			}
		}
	}

	private func selectionToolbar(_ rows: [AlertRow], _ p: Palette) -> some View {
		let hasActions = (canAcknowledge && tab == "active") || (canManage && !selected.isEmpty)
			|| (canManage && tab == "history" && !rows.isEmpty)
		return Group {
			if hasActions || !selected.isEmpty {
				FlowRow(spacing: 8) {
					if canAcknowledge && tab == "active" {
						WebButton(
							label: "Seçilenleri onayla (\(selected.count))",
							icon: "checkmark.circle",
							tone: .primary,
							enabled: !selected.isEmpty
						) {
							let ids = Array(selected)
							selected.removeAll()
							Task { await model.acknowledge(ids) }
						}
					}
					if canManage && tab == "history" && selected.isEmpty && !rows.isEmpty {
						WebButton(label: "Görünenleri sil (\(rows.count))", icon: "trash", tone: .danger) {
							deleteTitle = "Uyarıları sil"
							deleteBody = "\(rows.count) uyarı kalıcı olarak silinir. Silme işlemi denetim kaydına yazılır."
							deleteIds = rows.map(\.id)
						}
					}
					if canManage && !selected.isEmpty {
						WebButton(label: "Seçilenleri sil (\(selected.count))", icon: "trash", tone: .danger) {
							deleteTitle = "Uyarıları sil"
							deleteBody = "\(selected.count) uyarı kalıcı olarak silinir. Silme işlemi denetim kaydına yazılır."
							deleteIds = Array(selected)
						}
					}
					if !selected.isEmpty {
						WebButton(label: "Seçimi temizle", tone: .ghost) { selected.removeAll() }
					}
				}
			}
		}
	}

	private func alertTable(_ rows: [AlertRow], _ p: Palette) -> some View {
		WebPanel {
			ForEach(rows) { alert in
				WebTableRow {
					if (tab == "active" && canAcknowledge) || canManage {
						Button {
							if selected.contains(alert.id) { selected.remove(alert.id) }
							else { selected.insert(alert.id) }
						} label: {
							Image(systemName: selected.contains(alert.id) ? "checkmark.square.fill" : "square")
								.font(.system(size: 15))
								.foregroundStyle(selected.contains(alert.id) ? p.primary : p.baseContent.opacity(0.45))
								.frame(width: 20)
						}
						.buttonStyle(.plain)
						.accessibilityLabel("\(alert.deviceName ?? "Tahta") uyarısını seç")
					}
					VStack(alignment: .leading, spacing: 4) {
						HStack(spacing: 6) {
							WebBadge(text: severityLabel(alert.severity ?? "info"), tone: p.severity(alert.severity ?? "info"))
							Text(alert.ruleName ?? "")
								.font(.system(size: 11))
								.foregroundStyle(p.baseContent.opacity(0.65))
								.lineLimit(1)
							Spacer(minLength: 0)
							Text(tab == "history"
								? Format.relative(alert.resolvedAt)
								: Format.relative(alert.openedAt))
								.font(.system(size: 11, design: .monospaced))
								.foregroundStyle(p.baseContent.opacity(0.55))
						}
						Text(alert.message ?? "")
							.font(.system(size: 13, weight: .medium))
							.foregroundStyle(p.baseContent)
							.fixedSize(horizontal: false, vertical: true)
						Text([alert.deviceName, alert.roomName, alert.schoolName].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
							.font(.system(size: 11))
							.foregroundStyle(p.baseContent.opacity(0.7))
							.lineLimit(1)
						if alert.status == "acknowledged" {
							HStack(spacing: 4) {
								Image(systemName: "eye").font(.system(size: 10))
								Text("Onaylandı")
									.font(.system(size: 11))
								if let who = alert.acknowledgedBy {
									Text("\(who) · \(Format.relative(alert.acknowledgedAt))")
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.6))
								}
							}
							.foregroundStyle(p.baseContent.opacity(0.75))
						}
						HStack(spacing: 10) {
							if let id = alert.deviceId {
								NavigationLink { DeviceView(deviceId: id) } label: {
									Text("Tahta").font(.system(size: 11, weight: .medium)).foregroundStyle(p.primary)
								}
								.buttonStyle(.plain)
							}
							Spacer(minLength: 0)
							if canAcknowledge && tab == "active" && alert.status == "open" {
								WebButton(label: "Onayla", icon: "checkmark", tone: .ghost) {
									Task { await model.acknowledge([alert.id]) }
								}
							}
							if canManage {
								WebButton(label: "Sil", icon: "trash", tone: .danger) {
									deleteTitle = "Uyarıyı sil"
									deleteBody = "Bu uyarı kalıcı olarak silinir. Silme işlemi denetim kaydına yazılır."
									deleteIds = [alert.id]
								}
							}
						}
					}
				}
			}
		}
	}

	private func emptyAlerts(_ p: Palette) -> some View {
		let filtered = !severity.isEmpty || !statusFilter.isEmpty || !ruleFilter.isEmpty || !schoolFilter.isEmpty
		let active = tab == "active"
		return VStack(alignment: .leading, spacing: 4) {
			Text(active
				? (filtered ? "Bu filtrelere uyan açık uyarı yok." : "Açık uyarı yok. Tüm tahtalar kurallara uygun çalışıyor.")
				: "Son 7 günde çözülen uyarı yok.")
				.font(.system(size: 14, weight: .medium))
				.foregroundStyle(p.baseContent)
			if active {
				Text("Yeni uyarılar kurallar değerlendirildikçe burada kendiliğinden belirir.")
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent.opacity(0.7))
			}
		}
		.frame(maxWidth: .infinity, alignment: .leading)
		.padding(16)
		.background(p.base100)
		.clipShape(RoundedRectangle(cornerRadius: 8))
		.overlay(RoundedRectangle(cornerRadius: 8).stroke(p.base300, style: StrokeStyle(lineWidth: 1, dash: [4])))
	}

	// MARK: - Rules

	private func rulesTab(_ p: Palette) -> some View {
		let rules = model.alertMeta?.rules ?? []
		return VStack(alignment: .leading, spacing: 10) {
			FlowRow(spacing: 8) {
				Text("Kurallar her dakika tüm tahtalarda değerlendirilir. Koşul sağlanınca uyarı açılır ve seçili kanallara bildirim gider; koşul geçince uyarı kendiliğinden çözülür.")
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent.opacity(0.7))
					.fixedSize(horizontal: false, vertical: true)
				if canManage {
					WebButton(label: "Yeni kural", icon: "plus", tone: .primary) { newRule = true }
				}
			}
			if rules.isEmpty {
				WebEmpty(text: "Henüz uyarı kuralı yok. Çevrimdışı tahtalar için bir kuralla başlayın.")
			} else {
				WebPanel {
					ForEach(rules) { rule in
						WebTableRow {
							VStack(alignment: .leading, spacing: 4) {
								HStack(spacing: 8) {
									WebBadge(text: rule.enabled == true ? "Açık" : "Kapalı", tone: rule.enabled == true ? p.success : p.baseContent.opacity(0.6))
									Text(rule.name)
										.font(.system(size: 13, weight: .medium))
										.foregroundStyle(p.baseContent)
										.lineLimit(1)
									Spacer(minLength: 0)
									if rule.manageable == true {
										WebToggle(label: "", checked: Binding(
											get: { rule.enabled ?? false },
											set: { value in Task { await model.toggleRule(rule.id, enabled: value) } }
										))
									}
								}
								Text(ruleSummary(rule))
									.font(.system(size: 11))
									.foregroundStyle(p.baseContent.opacity(0.65))
									.fixedSize(horizontal: false, vertical: true)
								Text("\(ruleKindLabel(rule.kind ?? "")) · \(severityLabel(rule.severity ?? "warning")) · \(rule.openCount ?? 0) açık uyarı")
									.font(.system(size: 11))
									.foregroundStyle(p.baseContent.opacity(0.6))
								HStack(spacing: 12) {
									Text(thresholdText(rule))
										.font(.system(size: 11, design: .monospaced))
									Text("\(rule.durationMin ?? 0) dk boyunca")
										.font(.system(size: 11, design: .monospaced))
									Text(rule.schoolName ?? "Tüm okullar")
										.font(.system(size: 11))
								}
								.foregroundStyle(p.baseContent.opacity(0.65))
								if let names = channelNames(rule.channelIds), !names.isEmpty {
									FlowRow(spacing: 4) {
										ForEach(names, id: \.self) { name in
											WebBadge(text: name)
										}
									}
								} else {
									Text("Yalnızca konsol")
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.6))
								}
								if rule.manageable == true {
									HStack(spacing: 8) {
										WebButton(label: "Düzenle", icon: "pencil", tone: .ghost) { editRule = rule }
										WebButton(label: "Sil", icon: "trash", tone: .danger) { deleteRule = rule }
									}
								}
							}
						}
					}
				}
			}
		}
	}

	private func thresholdText(_ rule: AlertRuleRow) -> String {
		let n = Int(rule.threshold ?? 0)
		switch rule.kind {
		case "temp_high": return "\(n) °C"
		case "offline": return "\(n) dk"
		case "updates_pending": return "\(n) adet"
		default: return "\(n) %"
		}
	}

	private func ruleSummary(_ rule: AlertRuleRow) -> String {
		let threshold = Int(rule.threshold ?? 0)
		switch rule.kind {
		case "offline": return "Tahta \(threshold) dakikadan uzun süre çevrimdışı kalırsa"
		case "cpu_high", "cpu_usage": return "İşlemci kullanımı \(rule.durationMin ?? 0) dakika boyunca ortalama %\(threshold) veya üzerindeyse"
		case "mem_high", "mem_usage": return "Bellek kullanımı \(rule.durationMin ?? 0) dakika boyunca ortalama %\(threshold) veya üzerindeyse"
		case "disk_high", "disk_usage": return "Disk %\(threshold) veya daha fazla dolarsa"
		case "temp_high": return "Sıcaklık \(rule.durationMin ?? 0) dakika boyunca ortalama \(threshold)°C veya üzerindeyse"
		default: return ruleKindLabel(rule.kind ?? "")
		}
	}

	private func channelNames(_ ids: [String]?) -> [String]? {
		guard let ids, !ids.isEmpty else { return nil }
		let channels = model.alertMeta?.channels ?? []
		return ids.compactMap { id in channels.first { $0.id == id }?.name }
	}

	// MARK: - Channels

	private func channelsTab(_ p: Palette) -> some View {
		let channels = model.alertMeta?.channels ?? []
		return VStack(alignment: .leading, spacing: 10) {
			FlowRow(spacing: 8) {
				Text("Kurallar açılan ve çözülen uyarıları bu kanallara gönderir. Bir kanalı kaydettikten sonra test bildirimi göndererek doğrulayın.")
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent.opacity(0.7))
					.fixedSize(horizontal: false, vertical: true)
				if canManage {
					WebButton(label: "Yeni kanal", icon: "plus", tone: .primary) { newChannel = true }
				}
			}
			if channels.isEmpty {
				WebEmpty(text: "Henüz bildirim kanalı yok. BT ekibinin e-posta grubunu ekleyerek başlayın.")
			} else {
				WebPanel {
					ForEach(channels) { channel in
						WebTableRow {
							VStack(alignment: .leading, spacing: 4) {
								HStack(spacing: 6) {
									Image(systemName: channelIcon(channel.kind))
										.font(.system(size: 12))
										.foregroundStyle(p.baseContent.opacity(0.65))
									Text(channel.name)
										.font(.system(size: 13, weight: .medium))
										.foregroundStyle(p.baseContent)
										.lineLimit(1)
									Spacer(minLength: 0)
									HStack(spacing: 4) {
										Circle()
											.fill(channel.enabled == true ? p.success : p.baseContent.opacity(0.4))
											.frame(width: 7, height: 7)
										Text(channel.enabled == true ? "Açık" : "Kapalı")
											.font(.system(size: 11))
											.foregroundStyle(p.baseContent.opacity(0.75))
									}
								}
								Text("\(channelKindLabel(channel.kind ?? "")) · \(channelTarget(channel))")
									.font(.system(size: 11, design: .monospaced))
									.foregroundStyle(p.baseContent.opacity(0.65))
									.lineLimit(1)
								if let used = channel.usedBy, !used.isEmpty {
									Text("Kullanan kurallar: \(used.joined(separator: ", "))")
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.6))
										.lineLimit(2)
								} else {
									Text("Kullanılmıyor")
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.6))
								}
								if channel.manageable == true {
									HStack(spacing: 8) {
										WebButton(label: "Düzenle", icon: "pencil", tone: .ghost) { editChannel = channel }
										WebButton(label: "Sil", icon: "trash", tone: .danger) { deleteChannel = channel }
									}
								}
							}
						}
					}
				}
			}
		}
	}

	private func channelIcon(_ kind: String?) -> String {
		switch kind {
		case "email": return "envelope"
		case "telegram": return "paperplane"
		default: return "link"
		}
	}

	private func channelTarget(_ channel: ChannelRow) -> String {
		guard let config = channel.config else { return "—" }
		switch channel.kind {
		case "email": return config.to?.joined(separator: ", ") ?? "—"
		case "telegram": return config.chatId ?? "—"
		case "webhook": return config.url ?? "—"
		default: return "—"
		}
	}
}

private struct RuleSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let rule: AlertRuleRow?
	@State private var name = ""
	@State private var kind = "offline"
	@State private var severity = "warning"
	@State private var threshold = "90"
	@State private var duration = "10"
	@State private var schoolId = ""
	@State private var channels: [String] = []
	@State private var enabled = true

	var body: some View {
		let meta = model.alertMeta
		WebSheet(
			title: rule == nil ? "Yeni uyarı kuralı" : "Uyarı kuralını düzenle",
			subtitle: "Kural her dakika değerlendirilir.",
			saveEnabled: !name.isEmpty,
			onCancel: { dismiss() },
			onSave: { save() }
		) {
			WebField("Kural adı") {
				TextField("ör. Tahta 30 dk çevrimdışı", text: $name).webInput()
			}
			WebField("Ne izlensin?") {
				WebSelect(
					options: (meta?.kinds ?? ["offline", "disk_usage", "cpu_usage", "temp_high"]).map {
						WebSelectOption(id: $0, label: ruleKindLabel($0))
					},
					selection: $kind,
					label: "Ne izlensin?"
				)
			}
			WebField(thresholdLabel) {
				TextField("90", text: $threshold).webInput(mono: true).keyboardType(.decimalPad)
			}
			if usesDuration {
				WebField("Ortalama süresi") {
					TextField("10", text: $duration).webInput(mono: true).keyboardType(.numberPad)
				}
			}
			WebField("Önem düzeyi") {
				WebSelect(
					options: [
						WebSelectOption(id: "critical", label: "Kritik"),
						WebSelectOption(id: "warning", label: "Uyarı"),
						WebSelectOption(id: "info", label: "Bilgi")
					],
					selection: $severity,
					label: "Önem düzeyi"
				)
			}
			WebField("Kapsam") {
				WebSelect(
					options: [WebSelectOption(id: "", label: "Tüm okullar")]
						+ (meta?.schools ?? []).map { WebSelectOption(id: $0.id, label: $0.name) },
					selection: $schoolId,
					label: "Kapsam"
				)
			}
			VStack(alignment: .leading, spacing: 6) {
				Text("Bildirim kanalları")
					.font(.system(size: 12))
					.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.7))
				let manageable = (meta?.channels ?? []).filter { $0.manageable == true }
				if manageable.isEmpty {
					Text("Henüz bildirim kanalı yok; uyarı yalnızca konsolda görünür.")
						.font(.system(size: 12))
						.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.7))
				} else {
					ForEach(manageable) { channel in
						WebToggle(
							label: "\(channel.name) (\(channelKindLabel(channel.kind ?? "")))",
							checked: Binding(
								get: { channels.contains(channel.id) },
								set: { value in
									if value { channels.append(channel.id) }
									else { channels.removeAll { $0 == channel.id } }
								}
							)
						)
					}
				}
			}
			WebToggle(label: "Kural etkin", checked: $enabled)
		}
		.onAppear {
			guard let rule else { return }
			name = rule.name
			kind = rule.kind ?? "offline"
			severity = rule.severity ?? "warning"
			threshold = "\(Int(rule.threshold ?? 0))"
			duration = "\(rule.durationMin ?? 10)"
			schoolId = rule.schoolId ?? ""
			channels = rule.channelIds ?? []
			enabled = rule.enabled ?? true
		}
	}

	private var usesDuration: Bool {
		!["offline", "agent_version", "etap_version"].contains(kind)
	}

	private var thresholdLabel: String {
		switch kind {
		case "offline": return "Çevrimdışı süresi"
		case "temp_high": return "Sıcaklık eşiği"
		default: return "Eşik yüzdesi"
		}
	}

	private func save() {
		var body: [String: Any] = [
			"name": name,
			"kind": kind,
			"severity": severity,
			"threshold": Double(threshold) ?? 0,
			"durationMin": Int(duration) ?? 10,
			"channelIds": channels,
			"enabled": enabled
		]
		if !schoolId.isEmpty { body["schoolId"] = schoolId }
		Task {
			let ok = await model.saveRule(rule?.id, body)
			if ok { dismiss() }
		}
	}
}

private struct ChannelSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let channel: ChannelRow?
	@State private var name = ""
	@State private var kind = "email"
	@State private var enabled = true
	@State private var recipients = ""
	@State private var chatId = ""
	@State private var url = ""

	var body: some View {
		WebSheet(
			title: channel == nil ? "Yeni bildirim kanalı" : "Bildirim kanalını düzenle",
			saveEnabled: !name.isEmpty,
			onCancel: { dismiss() },
			onSave: { save() }
		) {
			WebField("Kanal adı") {
				TextField("ör. BT e-posta grubu", text: $name).webInput()
			}
			WebField("Tür") {
				WebSelect(
					options: [
						WebSelectOption(id: "email", label: "E-posta"),
						WebSelectOption(id: "telegram", label: "Telegram"),
						WebSelectOption(id: "webhook", label: "Webhook")
					],
					selection: $kind,
					label: "Tür"
				)
			}
			if kind == "email" {
				WebField("Alıcılar") {
					TextField("Her satıra bir adres", text: $recipients, axis: .vertical)
						.lineLimit(2...4)
						.padding(8)
						.frame(maxWidth: .infinity, alignment: .leading)
						.background(Palette.of(scheme).base100)
						.clipShape(RoundedRectangle(cornerRadius: 6))
						.overlay(RoundedRectangle(cornerRadius: 6).stroke(Palette.of(scheme).base300, lineWidth: 1))
				}
			}
			if kind == "telegram" {
				WebField("Sohbet kimliği (chat id)") {
					TextField("-100… veya @kanal", text: $chatId).webInput(mono: true)
				}
			}
			if kind == "webhook" {
				WebField("Adres (URL)") {
					TextField("https://…", text: $url)
						.webInput(mono: true)
						.textInputAutocapitalization(.never)
						.keyboardType(.URL)
				}
			}
			WebToggle(label: "Kanal etkin", checked: $enabled)
		}
		.onAppear {
			guard let channel else { return }
			name = channel.name
			kind = channel.kind ?? "email"
			enabled = channel.enabled ?? true
			recipients = channel.config?.to?.joined(separator: "\n") ?? ""
			chatId = channel.config?.chatId ?? ""
			url = channel.config?.url ?? ""
		}
	}

	private func save() {
		var body: [String: Any] = ["name": name, "kind": kind, "enabled": enabled]
		if kind == "email" {
			body["to"] = recipients
				.split(whereSeparator: { $0 == "," || $0 == "\n" })
				.map { $0.trimmingCharacters(in: .whitespaces) }
				.filter { !$0.isEmpty }
		}
		if kind == "telegram" { body["chatId"] = chatId }
		if kind == "webhook" { body["url"] = url }
		Task {
			let ok = await model.saveChannel(channel?.id, body)
			if ok { dismiss() }
		}
	}
}

func ruleKindLabel(_ kind: String) -> String {
	switch kind {
	case "offline": return "Tahta çevrimdışı"
	case "disk_high", "disk_usage": return "Disk doluluğu"
	case "cpu_high", "cpu_usage": return "Yüksek işlemci kullanımı"
	case "temp_high": return "Yüksek sıcaklık"
	case "mem_high", "mem_usage": return "Yüksek bellek kullanımı"
	case "agent_version": return "Ajan sürümü"
	case "etap_version": return "ETAP sürümü"
	default: return kind
	}
}

func channelKindLabel(_ kind: String) -> String {
	switch kind {
	case "email": return "E-posta"
	case "telegram": return "Telegram"
	case "webhook": return "Webhook"
	default: return kind
	}
}
