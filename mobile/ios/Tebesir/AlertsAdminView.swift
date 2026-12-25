import SwiftUI

struct AlertsAdminView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var tab: String

	init(initialTab: String = "active") {
		_tab = State(initialValue: initialTab)
	}

	@State private var filter = AlertQuery()
	@State private var selected: Set<String> = []
	@State private var deleteIds: [String]?
	@State private var newRule = false
	@State private var editRule: AlertRuleRow?
	@State private var deleteRule: AlertRuleRow?
	@State private var newChannel = false
	@State private var editChannel: ChannelRow?
	@State private var deleteChannel: ChannelRow?

	private var canManage: Bool { model.me?.can("manage_alerts") == true }
	private var canAcknowledge: Bool { model.me?.can("command") == true }
	private var listing: Bool { tab == "active" || tab == "history" }
	private var filtered: Bool {
		!filter.severity.isEmpty || !filter.status.isEmpty || !filter.rule.isEmpty || !filter.school.isEmpty
	}
	private var query: AlertQuery {
		var q = filter
		q.tab = tab == "history" ? "history" : "active"
		return q
	}

	var body: some View {
		let p = Palette.of(scheme)
		let counts = model.alerts?.counts
		// Right after switching tabs the old tab's rows are still loaded.
		let loaded = model.alertQuery.tab == query.tab ? model.alerts : nil
		let items = loaded?.items ?? []
		let total = loaded?.total ?? 0
		let pageSize = max(loaded?.pageSize ?? 40, 1)
		let pages = max(1, Int(ceil(Double(total) / Double(pageSize))))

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
					WebStatusCell(label: "Son 7 gün çözülen", value: "\(counts?.resolved ?? 0)", large: true, tint: p.success)
				] + (canManage ? [
					WebStatusCell(
						label: "Etkin kural",
						value: "\((model.alertMeta?.rules ?? []).filter { $0.enabled == true }.count)",
						large: true
					)
				] : []))

				PushHint()

				WebTabBar(items: tabItems(counts), selection: $tab)

				if listing {
					filters(p)
					selectionToolbar(items, p)
					if loaded == nil {
						if model.loading {
							LoadingBox()
						} else {
							WebLoadError(text: "Uyarılar yüklenemedi.") { await model.loadAlerts(query) }
						}
					} else if items.isEmpty {
						emptyAlerts(p)
					} else {
						alertTable(items, p)
						HStack(spacing: 8) {
							Text("\(total) kayıt")
								.font(.system(size: 11, design: .monospaced))
								.foregroundStyle(p.baseContent.opacity(0.7))
							Spacer(minLength: 0)
							if pages > 1 {
								WebPager(page: min(filter.page, pages), pages: pages) { filter.page = $0 }
							}
						}
						if tab == "history" {
							WebNotice(text: "Koşul ortadan kalkınca uyarılar kendiliğinden çözülür; burada son 7 gün gösterilir.")
								.padding(.horizontal, 4)
						}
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
			await model.loadAlerts(query)
			await model.loadAlertMeta()
		}
		.liveScreen(.alerts)
		.task { await model.loadAlertMeta() }
		// The counters above the tabs come with the list, so it is read on every tab.
		.task(id: query) { await model.loadAlerts(query) }
		.onChange(of: tab) { _, _ in
			selected.removeAll()
			filter = AlertQuery()
		}
		.onChange(of: filter) { old, new in
			if old.page == new.page && new.page != 1 { filter.page = 1 }
			selected.removeAll()
		}
		.confirmDelete(
			$deleteIds,
			title: { $0.count == 1 ? "Uyarıyı sil" : "Uyarıları sil" },
			message: { "\($0.count) uyarı kalıcı olarak silinir. Silme işlemi denetim kaydına yazılır." }
		) { ids in
			selected.subtract(ids)
			await model.deleteAlerts(ids)
		}
		.confirmDelete(
			$deleteRule,
			title: { "“\($0.name)” kuralını sil" },
			message: { _ in "Kural ve ona bağlı tüm açık ve geçmiş uyarılar silinir. Bu işlem geri alınamaz." }
		) { await model.deleteRule($0.id) }
		.confirmDelete(
			$deleteChannel,
			title: { "“\($0.name)” kanalını sil" },
			message: {
				let used = $0.usedBy ?? []
				return used.isEmpty
					? "Kanal silinir. Bu işlem geri alınamaz."
					: "Kanal silinir ve şu kurallardan çıkarılır: \(used.joined(separator: ", ")). Bu işlem geri alınamaz."
			}
		) { await model.deleteChannel($0.id) }
		.sheet(isPresented: $newRule) { RuleSheet(rule: nil) }
		.sheet(item: $editRule) { rule in RuleSheet(rule: rule) }
		.sheet(isPresented: $newChannel) { ChannelSheet(channel: nil) }
		.sheet(item: $editChannel) { channel in ChannelSheet(channel: channel) }
	}

	private func tabItems(_ counts: AlertCounts?) -> [WebTabItem] {
		let critical = counts?.critical ?? 0
		let warning = counts?.warning ?? 0
		let info = counts?.info ?? 0
		let acknowledged = counts?.acknowledged ?? 0
		let activeCount: Int = critical + warning + info + acknowledged
		return [
			WebTabItem(id: "active", label: "Etkin uyarılar", icon: "bell", badge: "\(activeCount)"),
			WebTabItem(id: "history", label: "Çözülenler (7 gün)", icon: "clock.arrow.circlepath", badge: "\(counts?.resolved ?? 0)")
		] + (canManage ? [
			WebTabItem(id: "rules", label: "Kurallar", icon: "list.bullet.clipboard", badge: "\((model.alertMeta?.rules ?? []).count)"),
			WebTabItem(id: "channels", label: "Bildirim kanalları", icon: "dot.radiowaves.left.and.right", badge: "\((model.alertMeta?.channels ?? []).count)")
		] : [])
	}

	private func filters(_ p: Palette) -> some View {
		let schools = model.me?.schools ?? []
		let rules = model.alerts?.rules ?? []
		return VStack(alignment: .leading, spacing: 8) {
			FlowRow(spacing: 8) {
				WebField("Okul") {
					WebSelect(
						options: [WebSelectOption(id: "", label: "Tüm okullar")]
							+ schools.map { WebSelectOption(id: $0.id, label: $0.name) },
						selection: $filter.school,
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
						selection: $filter.severity,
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
							selection: $filter.status,
							label: "Durum"
						)
						.frame(width: 160)
					}
				}
				WebField("Kural") {
					WebSelect(
						options: [WebSelectOption(id: "", label: "Tümü")]
							+ rules.map { WebSelectOption(id: $0.id, label: $0.name) },
						selection: $filter.rule,
						label: "Kural"
					)
					.frame(width: 170)
				}
				if filtered {
					WebButton(label: "Filtreleri temizle", icon: "line.3.horizontal.decrease.circle", tone: .ghost) {
						filter = AlertQuery()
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
							// Only open alerts can be acknowledged; the rest of the selection is left alone.
							let ids = rows.filter { selected.contains($0.id) && $0.status == "open" }.map(\.id)
							selected.removeAll()
							Task { await model.acknowledge(ids) }
						}
					}
					if canManage && tab == "history" && selected.isEmpty && !rows.isEmpty {
						WebButton(label: "Görünenleri sil (\(rows.count))", icon: "trash", tone: .danger) {
							deleteIds = rows.map(\.id)
						}
					}
					if canManage && !selected.isEmpty {
						WebButton(label: "Seçilenleri sil (\(selected.count))", icon: "trash", tone: .danger) {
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
		let active = tab == "active"
		return VStack(alignment: .leading, spacing: 4) {
			Text(active
				? (filtered ? "Bu filtrelere uyan açık uyarı yok." : "Açık uyarı yok. Tüm tahtalar kurallara uygun çalışıyor.")
				: (filtered ? "Bu filtrelere uyan çözülmüş uyarı yok." : "Son 7 günde çözülen uyarı yok."))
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
										), name: "\(rule.name) kuralını aç/kapat")
									}
								}
								Text(AlertKind.condition(rule))
									.font(.system(size: 11))
									.foregroundStyle(p.baseContent.opacity(0.65))
									.fixedSize(horizontal: false, vertical: true)
								Text("\(AlertKind.label(rule.kind)) · \(severityLabel(rule.severity ?? "warning")) · \(rule.openCount ?? 0) açık uyarı")
									.font(.system(size: 11))
									.foregroundStyle(p.baseContent.opacity(0.6))
								Text(rule.schoolName ?? "Tüm okullar")
									.font(.system(size: 11))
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
			ForEach(missingSetup(channels), id: \.self) { WebAlert(text: $0, tone: p.warning) }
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
										WebButton(label: "Test gönder", icon: "paperplane", tone: .ghost) {
											Task { await model.testChannel(channel.id) }
										}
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

	/// Channels that exist but cannot deliver, because the server lacks their settings.
	private func missingSetup(_ channels: [ChannelRow]) -> [String] {
		guard let caps = model.alertMeta?.capabilities else { return [] }
		var out: [String] = []
		if caps.smtp != true && channels.contains(where: { $0.kind == "email" }) {
			out.append("Sunucuda SMTP_URL tanımlı değil; e-posta gönderilemez.")
		}
		if caps.telegram != true && channels.contains(where: { $0.kind == "telegram" }) {
			out.append("Sunucuda TELEGRAM_BOT_TOKEN tanımlı değil; Telegram bildirimleri gönderilemez.")
		}
		return out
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
	@State private var threshold = "30"
	@State private var duration = "5"
	@State private var schoolId = ""
	@State private var channels: [String] = []
	@State private var enabled = true

	private var limits: AlertKindMeta? { model.alertMeta?.kindMeta?[kind] }
	private var thresholdValue: Double? {
		Double(threshold.replacingOccurrences(of: ",", with: "."))
	}
	private var thresholdValid: Bool {
		guard limits?.unit != nil else { return true }
		guard let value = thresholdValue else { return false }
		return value >= (limits?.min ?? 0) && value <= (limits?.max ?? .infinity)
	}
	private var durationValid: Bool { limits?.usesDuration != true || (Int(duration) ?? 0) > 0 }

	var body: some View {
		let meta = model.alertMeta
		let global = meta?.canManageGlobal == true
		WebSheet(
			title: rule == nil ? "Yeni uyarı kuralı" : "Uyarı kuralını düzenle",
			subtitle: "Kural her dakika değerlendirilir.",
			saveEnabled: meta != nil && !name.trimmingCharacters(in: .whitespaces).isEmpty
				&& thresholdValid && durationValid && (global || !schoolId.isEmpty),
			onCancel: { dismiss() },
			onSave: { await save() }
		) {
			WebField("Kural adı") {
				TextField("ör. Tahta 30 dk çevrimdışı", text: $name).webInput()
			}
			WebField("Ne izlensin?") {
				WebSelect(
					options: (meta?.kinds ?? AlertKind.all).map { WebSelectOption(id: $0, label: AlertKind.label($0)) },
					selection: Binding(
						get: { kind },
						set: { value in
							guard value != kind else { return }
							kind = value
							useDefaults()
						}
					),
					label: "Ne izlensin?"
				)
			}
			if let label = AlertKind.thresholdLabel(limits?.unit) {
				WebField(label) {
					TextField("", text: $threshold).webInput(mono: true).keyboardType(.decimalPad)
				}
				if !thresholdValid, let min = limits?.min, let max = limits?.max {
					WebAlert(
						text: "\(AlertKind.number(min)) ile \(AlertKind.number(max)) arasında bir değer girin.",
						tone: Palette.of(scheme).error,
						icon: "xmark.circle"
					)
				}
			}
			WebNotice(text: AlertKind.hint(kind))
			if limits?.usesDuration == true {
				WebField("Ortalama süresi (dk)") {
					TextField("", text: $duration).webInput(mono: true).keyboardType(.numberPad)
				}
				WebNotice(text: "Kısa süreli ani yükselmeler uyarı açmaz; en az iki ölçüm gerekir.")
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
					options: (global ? [WebSelectOption(id: "", label: "Tüm okullar")] : [])
						+ (meta?.schools ?? []).map { WebSelectOption(id: $0.id, label: $0.name) },
					selection: $schoolId,
					label: "Kapsam"
				)
			}
			if !global { WebNotice(text: "Okul yöneticileri yalnızca kendi okullarına ait kural oluşturabilir.") }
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
			guard let rule else {
				useDefaults()
				if model.alertMeta?.canManageGlobal != true { schoolId = model.alertMeta?.schools?.first?.id ?? "" }
				return
			}
			name = rule.name
			kind = rule.kind ?? "offline"
			severity = rule.severity ?? "warning"
			threshold = AlertKind.number(rule.threshold ?? 0)
			duration = "\(rule.durationMin ?? 10)"
			schoolId = rule.schoolId ?? ""
			channels = rule.channelIds ?? []
			enabled = rule.enabled ?? true
		}
	}

	private func useDefaults() {
		threshold = AlertKind.number(limits?.defaultThreshold ?? 0)
		duration = "\(limits?.defaultDuration ?? 5)"
	}

	private func save() async {
		let body: [String: Any] = [
			"name": name,
			"kind": kind,
			"severity": severity,
			"threshold": limits?.unit == nil ? 0 : thresholdValue ?? 0,
			"durationMin": Int(duration) ?? limits?.defaultDuration ?? 5,
			"channelIds": channels,
			"enabled": enabled,
			"schoolId": schoolId
		]
		if await model.saveRule(rule?.id, body) { dismiss() }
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
			saveEnabled: !name.trimmingCharacters(in: .whitespaces).isEmpty && target,
			onCancel: { dismiss() },
			onSave: { await save() }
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
						.lineLimit(2...6)
						.textInputAutocapitalization(.never)
						.autocorrectionDisabled()
						.keyboardType(.emailAddress)
						.webTextArea()
				}
				setup(ready: caps?.smtp, ok: "Sunucuda SMTP_URL tanımlı; e-postalar bu sunucu üzerinden gider.", missing: "Sunucuda SMTP_URL tanımlı değil; e-posta gönderilemez.")
			}
			if kind == "telegram" {
				WebField("Sohbet kimliği (chat id)") {
					TextField("-1001234567890", text: $chatId)
						.webInput(mono: true)
						.textInputAutocapitalization(.never)
						.autocorrectionDisabled()
				}
				WebNotice(text: "Grup kimlikleri eksiyle başlar (ör. -1001234567890) ya da @kanaladi yazın. Botu önce gruba ekleyin.")
				setup(ready: caps?.telegram, ok: "Sunucuda TELEGRAM_BOT_TOKEN tanımlı.", missing: "Sunucuda TELEGRAM_BOT_TOKEN tanımlı değil; Telegram bildirimleri gönderilemez.")
			}
			if kind == "webhook" {
				WebField("Adres (URL)") {
					TextField("https://…", text: $url)
						.webInput(mono: true)
						.textInputAutocapitalization(.never)
						.autocorrectionDisabled()
						.keyboardType(.URL)
				}
				WebNotice(text: "Uyarı ayrıntıları bu adrese JSON olarak POST edilir.")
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

	private var caps: NotifyCapabilities? { model.alertMeta?.capabilities }

	private var target: Bool {
		switch kind {
		case "email": return !recipients.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
		case "telegram": return !chatId.trimmingCharacters(in: .whitespaces).isEmpty
		default: return !url.trimmingCharacters(in: .whitespaces).isEmpty
		}
	}

	@ViewBuilder
	private func setup(ready: Bool?, ok: String, missing: String) -> some View {
		if ready == true { WebNotice(text: ok) }
		if ready == false { WebAlert(text: missing, tone: Palette.of(scheme).warning) }
	}

	private func save() async {
		var body: [String: Any] = ["name": name, "kind": kind, "enabled": enabled]
		if kind == "email" {
			body["to"] = recipients
				.split(whereSeparator: { $0 == "," || $0 == "\n" })
				.map { $0.trimmingCharacters(in: .whitespaces) }
				.filter { !$0.isEmpty }
		}
		if kind == "telegram" { body["chatId"] = chatId }
		if kind == "webhook" { body["url"] = url }
		if await model.saveChannel(channel?.id, body) { dismiss() }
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
