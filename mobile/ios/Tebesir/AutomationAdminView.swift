import SwiftUI

struct AutomationAdminView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var tab: String

	init(initialTab: Int = 0) {
		_tab = State(initialValue: initialTab == 1 ? "schedules" : "automations")
	}

	@State private var newAutomation = false
	@State private var editAutomation: AutomationRow?
	@State private var deleteAutomation: AutomationRow?
	@State private var newSchedule = false
	@State private var editSchedule: ScheduleRow?
	@State private var deleteSchedule: ScheduleRow?
	@State private var boardId = ""

	private var canManage: Bool { model.me?.can("manage_alerts") == true }

	var body: some View {
		let p = Palette.of(scheme)
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Otomasyonlar",
					subtitle: "Zamanlanmış tekrarlayan komutlar ve güç takvimleri",
					trailing: canManage
						? AnyView(
							WebButton(
								label: tab == "schedules" ? "Yeni takvim" : "Yeni otomasyon",
								icon: "plus",
								tone: .primary
							) {
								if tab == "schedules" { newSchedule = true } else { newAutomation = true }
							}
						)
						: nil
				)

				WebTabBar(
					items: [
						WebTabItem(
							id: "automations",
							label: "Komut otomasyonları",
							icon: "repeat",
							badge: "\(model.automations.count)"
						),
						WebTabItem(
							id: "schedules",
							label: "Güç takvimleri",
							icon: "calendar.badge.clock",
							badge: "\(model.schedules.count)"
						)
					],
					selection: $tab
				)

				if tab == "automations" {
					automationsTab(p)
				} else {
					schedulesTab(p)
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.task {
			await model.loadAutomation()
			await model.loadAutomationOptions()
			await model.loadScheduleOptions()
		}
		.refreshable { await model.loadAutomation() }
		.sheet(isPresented: $newAutomation) { AutomationSheet(row: nil).environment(model) }
		.sheet(item: $editAutomation) { row in AutomationSheet(row: row).environment(model) }
		.sheet(isPresented: $newSchedule) { ScheduleSheet(row: nil).environment(model) }
		.sheet(item: $editSchedule) { row in ScheduleSheet(row: row).environment(model) }
		.confirmationDialog(
			"Otomasyonu sil",
			isPresented: Binding(get: { deleteAutomation != nil }, set: { if !$0 { deleteAutomation = nil } }),
			titleVisibility: .visible
		) {
			Button("Sil", role: .destructive) {
				if let deleteAutomation { Task { await model.deleteAutomation(deleteAutomation.id) } }
				deleteAutomation = nil
			}
			Button("Vazgeç", role: .cancel) { deleteAutomation = nil }
		} message: {
			Text("Zamanlama silinir. Daha önce gönderilen komutlar etkilenmez.")
		}
		.confirmationDialog(
			"Güç takvimini sil",
			isPresented: Binding(get: { deleteSchedule != nil }, set: { if !$0 { deleteSchedule = nil } }),
			titleVisibility: .visible
		) {
			Button("Sil", role: .destructive) {
				if let deleteSchedule { Task { await model.deleteSchedule(deleteSchedule.id) } }
				deleteSchedule = nil
			}
			Button("Vazgeç", role: .cancel) { deleteSchedule = nil }
		} message: {
			Text("Takvim silinir ve çevrimiçi tahtalara yeni ayar hemen gönderilir. Bu işlem geri alınamaz.")
		}
	}

	// MARK: - Automations

	private func automationsTab(_ p: Palette) -> some View {
		let rows = model.automations
		let enabled = rows.filter { $0.enabled == true }.count
		let failing = rows.filter { $0.lastError != nil }.count
		return VStack(alignment: .leading, spacing: 12) {
			WebStatusStrip(cells: [
				WebStatusCell(label: "Otomasyon", value: "\(rows.count)", large: true),
				WebStatusCell(label: "Etkin", value: "\(enabled)", large: true, tint: p.success),
				WebStatusCell(label: "Pasif", value: "\(max(0, rows.count - enabled))", large: true),
				WebStatusCell(label: "Son çalışma hatalı", value: "\(failing)", large: true, tint: p.error)
			])

			if rows.isEmpty {
				if model.loading {
					LoadingBox()
				} else {
					WebPanel {
						VStack(alignment: .leading, spacing: 8) {
							Image(systemName: "repeat")
								.font(.system(size: 22))
								.foregroundStyle(p.baseContent.opacity(0.55))
							Text("Henüz otomasyon yok")
								.font(.system(size: 14, weight: .semibold))
								.foregroundStyle(p.baseContent)
							Text("Örneğin tüm tahtalar için haftalık paket güncellemesi gibi tekrarlayan bir komut zamanlayın.")
								.font(.system(size: 13))
								.foregroundStyle(p.baseContent.opacity(0.7))
								.fixedSize(horizontal: false, vertical: true)
							if canManage {
								WebButton(label: "Yeni otomasyon", icon: "plus", tone: .primary) { newAutomation = true }
							}
						}
						.padding(16)
					}
				}
			} else {
				WebPanel {
					ForEach(rows) { row in
						WebTableRow {
							VStack(alignment: .leading, spacing: 4) {
								HStack(alignment: .top, spacing: 8) {
									VStack(alignment: .leading, spacing: 1) {
										Text(row.name)
											.font(.system(size: 13, weight: .medium))
											.foregroundStyle(p.baseContent)
										Text(row.timezone ?? "")
											.font(.system(size: 11, design: .monospaced))
											.foregroundStyle(p.baseContent.opacity(0.6))
									}
									Spacer(minLength: 0)
									if row.manageable == true {
										WebToggle(label: "", checked: Binding(
											get: { row.enabled ?? false },
											set: { value in Task { await model.toggleAutomation(id: row.id, enabled: value) } }
										))
									}
								}
								FlowRow(spacing: 6) {
									WebBadge(text: commandLabel(row.kind ?? ""))
									WebBadge(text: row.targetName ?? "Tüm tahtalar")
								}
								HStack(spacing: 4) {
									Image(systemName: "calendar.badge.clock").font(.system(size: 11))
									Text(scheduleText(row.frequency ?? "daily", row.time ?? "00:00", row.weekday, row.dayOfMonth))
										.font(.system(size: 12, design: .monospaced))
								}
								.foregroundStyle(p.baseContent.opacity(0.7))
								if let next = row.nextRunAt, row.enabled == true {
									Text("Sonraki çalışma: \(Format.dateTime(next))")
										.font(.system(size: 11, design: .monospaced))
										.foregroundStyle(p.baseContent.opacity(0.65))
								}
								if let last = row.lastRunAt {
									HStack(spacing: 6) {
										Text("Son çalışma: \(Format.relative(last))")
											.font(.system(size: 11))
											.foregroundStyle(p.baseContent.opacity(0.65))
										if let jobId = row.lastJobId {
											NavigationLink { JobDetailView(jobId: jobId) } label: {
												Text("Çalışmayı aç")
													.font(.system(size: 11))
													.foregroundStyle(p.primary)
											}
											.buttonStyle(.plain)
										}
									}
								} else {
									Text("Hiç çalışmadı")
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.5))
								}
								if let error = row.lastError {
									Text(error)
										.font(.system(size: 11))
										.foregroundStyle(p.error)
										.lineLimit(2)
								}
								if row.manageable == true {
									HStack(spacing: 8) {
										WebButton(label: "Şimdi çalıştır", icon: "play.fill", tone: .ghost) {
											Task { await model.runAutomation(row.id) }
										}
										WebButton(label: "Düzenle", icon: "pencil", tone: .ghost) { editAutomation = row }
										WebButton(label: "Sil", icon: "trash", tone: .danger) { deleteAutomation = row }
									}
								}
							}
						}
					}
				}
				WebNotice(text: "Çalışmalar normal işler olarak oluşturulur. Çevrimdışı tahtalar komutu yeniden bağlandıklarında, komutun kuyruk süresi içinde alır.")
					.padding(.horizontal, 4)
			}
		}
	}

	// MARK: - Power schedules

	private func schedulesTab(_ p: Palette) -> some View {
		let counts = (
			group: model.schedules.filter { $0.tier == "group" }.count,
			school: model.schedules.filter { $0.tier == "school" }.count,
			global: model.schedules.filter { $0.tier == "global" }.count,
			disabled: model.schedules.filter { $0.enabled != true }.count
		)
		let boards = model.scheduleOptions?.boards ?? []
		let sorted = model.schedules.sorted { a, b in
			let rank: [String: Int] = ["group": 0, "school": 1, "global": 2]
			let ra = rank[a.tier ?? "global"] ?? 2
			let rb = rank[b.tier ?? "global"] ?? 2
			if ra != rb { return ra < rb }
			if (a.targetName ?? "") != (b.targetName ?? "") { return (a.targetName ?? "") < (b.targetName ?? "") }
			return (a.createdAt ?? "") > (b.createdAt ?? "")
		}

		return VStack(alignment: .leading, spacing: 12) {
			WebStatusStrip(cells: [
				WebStatusCell(label: "Grup", value: "\(counts.group)", large: true),
				WebStatusCell(label: "Okul", value: "\(counts.school)", large: true),
				WebStatusCell(label: "Genel", value: "\(counts.global)", large: true),
				WebStatusCell(label: "Devre dışı", value: "\(counts.disabled)", large: true, tint: p.warning)
			])

			WebSection(title: "Hangi takvim geçerli?") {
				VStack(alignment: .leading, spacing: 6) {
					FlowRow(spacing: 4) {
						WebBadge(text: "Grup", icon: "square.3.layers.3d")
						Image(systemName: "chevron.right").font(.system(size: 10)).foregroundStyle(p.baseContent.opacity(0.5))
						WebBadge(text: "Okul", icon: "building.2")
						Image(systemName: "chevron.right").font(.system(size: 10)).foregroundStyle(p.baseContent.opacity(0.5))
						WebBadge(text: "Genel", icon: "globe")
					}
					Text("Bir tahtaya önce üyesi olduğu grubun takvimi, yoksa okulunun takvimi, o da yoksa genel takvim uygulanır. Aynı düzeyde birden çok takvim varsa en yeni oluşturulan geçerlidir.")
						.font(.system(size: 12))
						.foregroundStyle(p.baseContent.opacity(0.7))
						.fixedSize(horizontal: false, vertical: true)
				}
				.padding(12)
			}

			scheduleList(sorted, p)

			WebSection(title: "Tahta için geçerli takvim") {
				VStack(alignment: .leading, spacing: 8) {
					WebField("Tahta") {
						WebSelect(
							options: [WebSelectOption(id: "", label: "Tahta seçin")]
								+ boards.map {
									WebSelectOption(
										id: $0.id,
										label: "\($0.name ?? "")\($0.roomName.map { " · \($0)" } ?? "") · \($0.schoolName ?? "")"
									)
								},
							selection: $boardId,
							label: "Tahta"
						)
						.onChange(of: boardId) { _, value in
							Task { await model.loadEffectiveSchedule(value) }
						}
					}
					if let effective = model.effectiveSchedule {
						effectiveView(effective, p)
					} else if boards.isEmpty {
						Text("Seçili okulda kayıtlı tahta yok.")
							.font(.system(size: 12))
							.foregroundStyle(p.baseContent.opacity(0.6))
					}
				}
				.padding(12)
			}
		}
	}

	@ViewBuilder
	private func scheduleList(_ sorted: [ScheduleRow], _ p: Palette) -> some View {
		if sorted.isEmpty {
			if model.loading {
				LoadingBox()
			} else {
				WebPanel {
					VStack(alignment: .leading, spacing: 8) {
						Image(systemName: "calendar.badge.minus")
							.font(.system(size: 22))
							.foregroundStyle(p.baseContent.opacity(0.55))
						Text("Henüz güç takvimi yok.")
							.font(.system(size: 14, weight: .medium))
							.foregroundStyle(p.baseContent)
						Text("Takvimi olmayan tahtalar kendiliğinden açılıp kapanmaz. Tüm okullar için genel bir takvimle başlayın.")
							.font(.system(size: 13))
							.foregroundStyle(p.baseContent.opacity(0.7))
							.fixedSize(horizontal: false, vertical: true)
						if canManage {
							WebButton(label: "Yeni takvim", icon: "plus", tone: .primary) { newSchedule = true }
						}
					}
					.padding(16)
				}
			}
		} else {
			VStack(alignment: .leading, spacing: 8) {
				WebPanel {
					ForEach(sorted) { row in
						WebTableRow {
							VStack(alignment: .leading, spacing: 4) {
								HStack(alignment: .top, spacing: 8) {
									VStack(alignment: .leading, spacing: 1) {
										Text(row.name)
											.font(.system(size: 13, weight: .medium))
											.foregroundStyle(p.baseContent)
										Text(row.schedule?.timezone ?? "")
											.font(.system(size: 11, design: .monospaced))
											.foregroundStyle(p.baseContent.opacity(0.6))
									}
									Spacer(minLength: 0)
									if row.manageable == true {
										HStack(spacing: 5) {
											WebToggle(label: "", checked: Binding(
												get: { row.enabled ?? false },
												set: { value in Task { await model.toggleSchedule(id: row.id, enabled: value) } }
											))
											Text(row.enabled == true ? "Etkin" : "Devre dışı")
												.font(.system(size: 11))
												.foregroundStyle(p.baseContent.opacity(0.7))
										}
									} else {
										Text(row.enabled == true ? "Etkin" : "Devre dışı")
											.font(.system(size: 11))
											.foregroundStyle(p.baseContent.opacity(0.7))
									}
								}
								HStack(spacing: 5) {
									Image(systemName: tierIcon(row.tier ?? "global")).font(.system(size: 11))
									Text(tierLabel(row.tier ?? "global"))
										.font(.system(size: 12))
									if let target = row.targetName {
										Text("· \(target)")
											.font(.system(size: 12))
											.foregroundStyle(p.baseContent.opacity(0.7))
									}
								}
								.foregroundStyle(p.baseContent)
								if let schedule = row.schedule {
									ScheduleMiniView(schedule: schedule)
									HStack(spacing: 8) {
										Text("\((schedule.holidays ?? []).count) tatil günü")
											.font(.system(size: 11, design: .monospaced))
										if let next = (schedule.holidays ?? []).sorted().first {
											Text("sıradaki: \(next)")
												.font(.system(size: 11, design: .monospaced))
										}
									}
									.foregroundStyle(p.baseContent.opacity(0.6))
								}
								if row.manageable == true {
									HStack(spacing: 8) {
										WebButton(label: "Düzenle", icon: "pencil", tone: .ghost) { editSchedule = row }
										WebButton(label: "Sil", icon: "trash", tone: .danger) { deleteSchedule = row }
									}
								}
							}
						}
					}
				}
				WebNotice(text: "Her değişiklik çevrimiçi tahtalara hemen gönderilir; çevrimdışı tahtalar yeniden bağlandıklarında alır.")
					.padding(.horizontal, 4)
			}
		}
	}

	private func effectiveView(_ e: EffectiveSchedule, _ p: Palette) -> some View {
		VStack(alignment: .leading, spacing: 6) {
			HStack(spacing: 6) {
				Circle().fill(p.primary).frame(width: 7, height: 7)
				Text(e.device?.name ?? "")
					.font(.system(size: 13, weight: .medium))
					.foregroundStyle(p.baseContent)
				Text(e.device?.schoolName ?? "")
					.font(.system(size: 11))
					.foregroundStyle(p.baseContent.opacity(0.65))
			}
			if let groups = e.groups, !groups.isEmpty {
				FlowRow(spacing: 4) {
					ForEach(groups) { group in WebBadge(text: group.name) }
				}
			} else {
				Text("Hiçbir gruba üye değil")
					.font(.system(size: 11))
					.foregroundStyle(p.baseContent.opacity(0.6))
			}
			if let winner = e.winner {
				Text("Uygulanan takvim")
					.font(.system(size: 11))
					.foregroundStyle(p.baseContent.opacity(0.65))
				Text(winner.name)
					.font(.system(size: 13, weight: .medium))
					.foregroundStyle(p.baseContent)
				Text("\(tierLabel(winner.tier ?? "global")) düzeyinden")
					.font(.system(size: 11))
					.foregroundStyle(p.baseContent.opacity(0.7))
				if let schedule = winner.schedule {
					ScheduleMiniView(schedule: schedule)
					Text("\((schedule.holidays ?? []).count) tatil günü")
						.font(.system(size: 11, design: .monospaced))
						.foregroundStyle(p.baseContent.opacity(0.65))
					if let upcoming = nextHolidays(schedule.holidays ?? []) {
						FlowRow(spacing: 4) {
							ForEach(upcoming, id: \.self) { day in
								WebBadge(text: day, mono: true)
							}
						}
					}
				}
			} else {
				WebAlert(
					text: "Bu tahtaya uygulanan etkin bir takvim yok; tahta kendiliğinden açılıp kapanmaz.",
					tone: p.warning,
					icon: "calendar.badge.minus"
				)
			}
			if let shadowed = e.shadowed, !shadowed.isEmpty {
				Text("Geçersiz kalan takvimler")
					.font(.system(size: 11))
					.foregroundStyle(p.baseContent.opacity(0.65))
					.padding(.top, 2)
				ForEach(shadowed) { item in
					HStack(spacing: 5) {
						Image(systemName: tierIcon(item.tier ?? "global")).font(.system(size: 10))
						Text(item.name)
							.font(.system(size: 11))
							.strikethrough()
					}
					.foregroundStyle(p.baseContent.opacity(0.55))
				}
			}
		}
		.padding(.top, 4)
	}

	private func nextHolidays(_ list: [String]) -> [String]? {
		let today = ISO8601DateFormatter().string(from: Date()).prefix(10)
		let upcoming = list.filter { $0 >= String(today) }.sorted().prefix(4)
		return upcoming.isEmpty ? nil : Array(upcoming)
	}

	private func tierIcon(_ tier: String) -> String {
		switch tier {
		case "group": return "square.3.layers.3d"
		case "school": return "building.2"
		default: return "globe"
		}
	}
}

struct ScheduleMiniView: View {
	let schedule: PowerSchedule
	@Environment(\.colorScheme) private var scheme
	private let order = [1, 2, 3, 4, 5, 6, 0]

	var body: some View {
		let p = Palette.of(scheme)
		let summary = order.compactMap { weekday -> String? in
			guard let day = schedule.days?.first(where: { $0.weekday == weekday }) else { return nil }
			let name = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"][order.firstIndex(of: weekday) ?? 0]
			if day.on == nil && day.off == nil { return "\(name) kapalı" }
			if day.on == nil { return "\(name) yalnızca \(day.off ?? "") kapat" }
			if day.off == nil { return "\(name) yalnızca \(day.on ?? "") aç" }
			return "\(name) \(day.on ?? "")–\(day.off ?? "")"
		}.joined(separator: " · ")
		Text(summary.isEmpty ? "Program tanımsız" : summary)
			.font(.system(size: 11, design: .monospaced))
			.foregroundStyle(p.baseContent.opacity(0.65))
			.fixedSize(horizontal: false, vertical: true)
	}
}

private struct AutomationSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let row: AutomationRow?
	@State private var name = ""
	@State private var kind = "reboot"
	@State private var targetKind = "all"
	@State private var schoolId = ""
	@State private var groupId = ""
	@State private var frequency = "daily"
	@State private var time = "03:00"
	@State private var weekday = "1"
	@State private var dayOfMonth = "1"
	@State private var enabled = true
	@State private var messageTitle = "Duyuru"
	@State private var messageBody = ""
	@State private var pct = "50"
	@State private var packages = ""
	@State private var scriptId = ""
	@State private var version = ""
	@State private var sinceHours = "24"
	@State private var macs = ""
	@State private var delaySec = "0"

	var body: some View {
		let p = Palette.of(scheme)
		let options = model.automationOptions
		WebSheet(
			title: row == nil ? "Yeni otomasyon" : "Otomasyonu düzenle",
			subtitle: "Bir komut, hedef ve çalışma zamanı seçin.",
			saveLabel: "Otomasyonu kaydet",
			saveEnabled: !name.isEmpty
				&& !(targetKind == "school" && schoolId.isEmpty)
				&& !(targetKind == "group" && groupId.isEmpty),
			onCancel: { dismiss() },
			onSave: { save() }
		) {
			WebField("Ad") { TextField("", text: $name).webInput() }
			WebField("Komut") {
				WebSelect(
					options: (options?.kinds ?? ["reboot", "shutdown", "message", "screenshot", "lock_screen", "unlock_screen"])
						.map { WebSelectOption(id: $0, label: commandLabel($0)) },
					selection: $kind,
					label: "Komut"
				)
			}
			WebField("Hedef") {
				WebSelect(
					options: [
						WebSelectOption(id: "all", label: "Tüm tahtalar"),
						WebSelectOption(id: "school", label: "Okul"),
						WebSelectOption(id: "group", label: "Grup")
					],
					selection: $targetKind,
					label: "Hedef"
				)
			}
			if targetKind == "school" {
				WebField("Okul") {
					WebSelect(
						options: [WebSelectOption(id: "", label: "Seçin")]
							+ (options?.schools ?? []).map { WebSelectOption(id: $0.id, label: $0.name) },
						selection: $schoolId,
						label: "Okul"
					)
				}
			}
			if targetKind == "group" {
				WebField("Grup") {
					WebSelect(
						options: [WebSelectOption(id: "", label: "Seçin")]
							+ (options?.groups ?? []).map { WebSelectOption(id: $0.id, label: $0.name) },
						selection: $groupId,
						label: "Grup"
					)
				}
			}

			Text("Komut ayarları")
				.font(.system(size: 14, weight: .semibold))
				.foregroundStyle(p.baseContent)
				.padding(.top, 4)
			argumentsSection

			Text("Zamanlama")
				.font(.system(size: 14, weight: .semibold))
				.foregroundStyle(p.baseContent)
				.padding(.top, 4)
			WebField("Sıklık") {
				WebSelect(
					options: [
						WebSelectOption(id: "daily", label: "Her gün"),
						WebSelectOption(id: "weekly", label: "Haftalık"),
						WebSelectOption(id: "monthly", label: "Aylık")
					],
					selection: $frequency,
					label: "Sıklık"
				)
			}
			WebField("Saat") { TextField("03:00", text: $time).webInput(mono: true) }
			if frequency == "weekly" {
				WebField("Hafta günü") {
					WebSelect(
						options: [
							WebSelectOption(id: "1", label: "Pazartesi"),
							WebSelectOption(id: "2", label: "Salı"),
							WebSelectOption(id: "3", label: "Çarşamba"),
							WebSelectOption(id: "4", label: "Perşembe"),
							WebSelectOption(id: "5", label: "Cuma"),
							WebSelectOption(id: "6", label: "Cumartesi"),
							WebSelectOption(id: "0", label: "Pazar")
						],
						selection: $weekday,
						label: "Hafta günü"
					)
				}
			}
			if frequency == "monthly" {
				WebField("Ayın günü") {
					TextField("1", text: $dayOfMonth).webInput(mono: true).keyboardType(.numberPad)
				}
			}
			Text("Saatler Europe/Istanbul’a göredir. Kaçırılan çalışmalar, sunucu yeniden açıldığında bir kez çalıştırılır.")
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))
				.fixedSize(horizontal: false, vertical: true)
			WebToggle(label: "Etkin", checked: $enabled)
		}
		.onAppear {
			guard let row else { return }
			name = row.name
			kind = row.kind ?? "reboot"
			targetKind = row.targetKind ?? "all"
			schoolId = row.target?.schoolIds?.first ?? ""
			groupId = row.target?.groupIds?.first ?? ""
			frequency = row.frequency ?? "daily"
			time = row.time ?? "03:00"
			weekday = "\(row.weekday ?? 1)"
			dayOfMonth = "\(row.dayOfMonth ?? 1)"
			enabled = row.enabled ?? true
			if let args = row.args?.dictionary {
				messageTitle = args["title"]?.string ?? "Duyuru"
				messageBody = args["body"]?.string ?? ""
				pct = "\(args["pct"]?.int ?? 50)"
				if let list = args["packages"]?.objects {
					packages = list.compactMap(\.string).joined(separator: ", ")
				}
				scriptId = args["scriptId"]?.string ?? ""
				version = args["version"]?.string ?? ""
				sinceHours = "\(args["sinceHours"]?.int ?? 24)"
				if let list = args["macs"]?.objects {
					macs = list.compactMap(\.string).joined(separator: ", ")
				}
				delaySec = "\(args["delaySec"]?.int ?? 0)"
			}
		}
	}

	@ViewBuilder
	private var argumentsSection: some View {
		let options = model.automationOptions
		switch kind {
		case "message":
			WebField("Başlık") { TextField("", text: $messageTitle).webInput() }
			WebField("Mesaj") {
				TextField("", text: $messageBody, axis: .vertical)
					.lineLimit(2...4)
					.padding(8)
					.frame(maxWidth: .infinity, alignment: .leading)
					.background(Palette.of(scheme).base100)
					.clipShape(RoundedRectangle(cornerRadius: 6))
					.overlay(RoundedRectangle(cornerRadius: 6).stroke(Palette.of(scheme).base300, lineWidth: 1))
			}
		case "set_volume", "set_brightness":
			WebField("Yüzde") { TextField("50", text: $pct).webInput(mono: true).keyboardType(.numberPad) }
		case "apt_install", "apt_remove":
			WebField("Paketler") { TextField("virgülle", text: $packages).webInput(mono: true) }
		case "apt_upgrade":
			WebField("Paketler") { TextField("boş = tümü", text: $packages).webInput(mono: true) }
		case "run_script":
			WebField("Script") {
				WebSelect(
					options: [WebSelectOption(id: "", label: "Seçin")]
						+ (options?.scripts ?? []).map {
							WebSelectOption(id: $0.id, label: "\($0.name ?? "") · v\($0.version ?? 1)")
						},
					selection: $scriptId,
					label: "Script"
				)
			}
		case "agent_update":
			WebField("Sürüm") {
				WebSelect(
					options: [WebSelectOption(id: "", label: "Seçin")]
						+ (options?.releases ?? []).map {
							WebSelectOption(id: $0.version, label: "\($0.version) · \($0.channel ?? "")")
						},
					selection: $version,
					label: "Sürüm"
				)
			}
		case "collect_logs":
			WebField("Son kaç saat") { TextField("24", text: $sinceHours).webInput(mono: true).keyboardType(.numberPad) }
		case "wake_neighbor":
			WebField("MAC adresleri") { TextField("", text: $macs).webInput(mono: true) }
		case "reboot", "shutdown":
			WebField("Gecikme (sn)") { TextField("0", text: $delaySec).webInput(mono: true).keyboardType(.numberPad) }
		default:
			EmptyView()
		}
	}

	private func save() {
		var args: [String: Any] = [:]
		switch kind {
		case "message":
			args = ["title": messageTitle, "body": messageBody, "style": "toast", "durationSec": 15]
		case "set_volume", "set_brightness":
			args = ["pct": Int(pct) ?? 50]
		case "apt_install", "apt_remove", "apt_upgrade":
			args = ["packages": packages.split(whereSeparator: { $0 == "," || $0 == " " }).map(String.init).filter { !$0.isEmpty }]
		case "run_script":
			args = ["scriptId": scriptId]
		case "agent_update":
			args = ["version": version]
		case "collect_logs":
			args = ["sinceHours": Int(sinceHours) ?? 24]
		case "wake_neighbor":
			args = ["macs": macs.split(whereSeparator: { $0 == "," || $0 == " " }).map(String.init).filter { !$0.isEmpty }]
		case "reboot", "shutdown":
			args = ["delaySec": Int(delaySec) ?? 0]
		default:
			args = [:]
		}
		var target: [String: Any] = ["kind": targetKind]
		if targetKind == "school" { target["schoolId"] = schoolId }
		if targetKind == "group" { target["groupId"] = groupId }
		var schedule: [String: Any] = ["frequency": frequency, "time": time]
		if frequency == "weekly" { schedule["weekday"] = Int(weekday) ?? 1 }
		if frequency == "monthly" { schedule["dayOfMonth"] = Int(dayOfMonth) ?? 1 }
		Task {
			let ok = await model.saveAutomation(row?.id, [
				"name": name,
				"kind": kind,
				"args": args,
				"target": target,
				"schedule": schedule,
				"enabled": enabled
			])
			if ok { dismiss() }
		}
	}
}

private struct DayEdit: Identifiable {
	let id: Int
	let name: String
	var on: String
	var off: String
}

private struct ScheduleSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let row: ScheduleRow?
	@State private var name = ""
	@State private var scopeKind = "school"
	@State private var schoolId = ""
	@State private var groupId = ""
	@State private var enabled = true
	@State private var timezone = "Europe/Istanbul"
	@State private var holidays = ""
	@State private var days: [DayEdit] = []

	private let weekNames = [
		(1, "Pazartesi"), (2, "Salı"), (3, "Çarşamba"), (4, "Perşembe"),
		(5, "Cuma"), (6, "Cumartesi"), (0, "Pazar")
	]

	var body: some View {
		let p = Palette.of(scheme)
		let options = model.scheduleOptions
		WebSheet(
			title: row == nil ? "Yeni güç takvimi" : "Güç takvimini düzenle",
			saveEnabled: !name.isEmpty
				&& !(scopeKind == "school" && schoolId.isEmpty)
				&& !(scopeKind == "group" && groupId.isEmpty),
			onCancel: { dismiss() },
			onSave: { save() }
		) {
			WebField("Takvim adı") { TextField("ör. Normal öğretim (07:45–17:30)", text: $name).webInput() }
			WebField("Kapsam") {
				WebSelect(
					options: scopeOptions(options),
					selection: $scopeKind,
					label: "Kapsam"
				)
			}
			if scopeKind == "school" {
				WebField("Okul") {
					WebSelect(
						options: [WebSelectOption(id: "", label: "Seçin")]
							+ (options?.schools ?? []).map { WebSelectOption(id: $0.id, label: $0.name) },
						selection: $schoolId,
						label: "Okul"
					)
				}
			}
			if scopeKind == "group" {
				WebField("Grup") {
					WebSelect(
						options: [WebSelectOption(id: "", label: "Seçin")]
							+ (options?.groups ?? []).map { WebSelectOption(id: $0.id, label: $0.name) },
						selection: $groupId,
						label: "Grup"
					)
				}
			}
			WebField("Saat dilimi") { TextField("Europe/Istanbul", text: $timezone).webInput(mono: true) }
			WebToggle(label: "Etkin", checked: $enabled)
			Text("Haftalık program")
				.font(.system(size: 14, weight: .semibold))
				.foregroundStyle(p.baseContent)
				.padding(.top, 4)
			ForEach($days) { $day in
				HStack(spacing: 6) {
					Text(day.name)
						.font(.system(size: 12))
						.foregroundStyle(p.baseContent)
						.frame(width: 72, alignment: .leading)
					TextField("07:45", text: $day.on)
						.webInput(mono: true)
						.keyboardType(.numbersAndPunctuation)
					Text("–").foregroundStyle(p.baseContent.opacity(0.4))
					TextField("17:30", text: $day.off)
						.webInput(mono: true)
						.keyboardType(.numbersAndPunctuation)
				}
			}
			Text("Açılış veya kapanıştan birini boş bırakabilirsiniz. Saatler seçilen saat dilimine göre uygulanır; tatil günlerinde tahta açılmaz.")
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))
				.fixedSize(horizontal: false, vertical: true)
			WebField("Tatil günleri") {
				TextField("YYYY-MM-DD, virgülle", text: $holidays, axis: .vertical)
					.lineLimit(2...4)
					.font(.system(size: 12, design: .monospaced))
					.padding(8)
					.frame(maxWidth: .infinity, alignment: .leading)
					.background(p.base100)
					.clipShape(RoundedRectangle(cornerRadius: 6))
					.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
			}
		}
		.onAppear {
			if let row {
				name = row.name
				scopeKind = row.tier ?? "school"
				schoolId = row.schoolId ?? ""
				groupId = row.groupId ?? ""
				enabled = row.enabled ?? true
				timezone = row.schedule?.timezone ?? "Europe/Istanbul"
				holidays = (row.schedule?.holidays ?? []).joined(separator: ", ")
			}
			days = weekNames.map { item in
				let (weekday, label) = item
				let existing = row?.schedule?.days?.first { $0.weekday == weekday }
				return DayEdit(
					id: weekday,
					name: label,
					on: existing?.on ?? (weekday == 0 || weekday == 6 ? "" : "07:45"),
					off: existing?.off ?? (weekday == 0 || weekday == 6 ? "" : "17:30")
				)
			}
		}
	}

	private func scopeOptions(_ options: ScheduleOptions?) -> [WebSelectOption] {
		var items: [WebSelectOption] = []
		if options?.canManageGlobal == true {
			items.append(WebSelectOption(id: "global", label: "Genel"))
		}
		items.append(WebSelectOption(id: "school", label: "Okul"))
		if (options?.groups ?? []).isEmpty == false {
			items.append(WebSelectOption(id: "group", label: "Grup"))
		}
		return items
	}

	private func save() {
		let dayPayload = days.map { day -> [String: Any] in
			[
				"weekday": day.id,
				"on": day.on.isEmpty ? NSNull() : day.on,
				"off": day.off.isEmpty ? NSNull() : day.off
			]
		}
		var scope: [String: Any] = ["kind": scopeKind]
		if scopeKind == "school" { scope["schoolId"] = schoolId }
		if scopeKind == "group" { scope["groupId"] = groupId }
		let holidayList = holidays.split(whereSeparator: { $0 == "," || $0 == " " })
			.map(String.init)
			.filter { $0.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil }
		Task {
			let ok = await model.saveSchedule(row?.id, [
				"name": name,
				"enabled": enabled,
				"scope": scope,
				"schedule": [
					"enabled": enabled,
					"timezone": timezone,
					"days": dayPayload,
					"holidays": holidayList
				] as [String: Any]
			])
			if ok { dismiss() }
		}
	}
}
