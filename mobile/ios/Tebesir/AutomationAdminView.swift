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
	@State private var runAutomation: AutomationRow?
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
							badge: "\(model.automations?.count ?? 0)"
						),
						WebTabItem(
							id: "schedules",
							label: "Güç takvimleri",
							icon: "calendar.badge.clock",
							badge: "\(model.schedules?.count ?? 0)"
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
			async let rows: Void = model.loadAutomation()
			async let automation: Void = model.loadAutomationOptions()
			async let schedule: Void = model.loadScheduleOptions()
			_ = await (rows, automation, schedule)
		}
		.refreshable {
			await model.loadAutomation()
			if !boardId.isEmpty { await model.loadEffectiveSchedule(boardId) }
		}
		.sheet(isPresented: $newAutomation) { AutomationSheet(row: nil) }
		.sheet(item: $editAutomation) { row in AutomationSheet(row: row) }
		.sheet(isPresented: $newSchedule) { ScheduleSheet(row: nil) }
		.sheet(item: $editSchedule) { row in ScheduleSheet(row: row) }
		.confirmDelete(
			$deleteAutomation,
			title: { "“\($0.name)” otomasyonunu sil" },
			message: { _ in "Zamanlama silinir. Daha önce gönderilen komutlar etkilenmez." }
		) { await model.deleteAutomation($0.id) }
		.confirmDelete(
			$deleteSchedule,
			title: { "“\($0.name)” takvimini sil" },
			message: { _ in "Takvim silinir ve çevrimiçi tahtalara yeni ayar hemen gönderilir. Bu işlem geri alınamaz." }
		) { await model.deleteSchedule($0.id) }
		.confirmationDialog(
			"Otomasyonu şimdi çalıştır",
			isPresented: Binding(get: { runAutomation != nil }, set: { if !$0 { runAutomation = nil } }),
			titleVisibility: .visible,
			presenting: runAutomation
		) { row in
			Button("Şimdi çalıştır") { Task { await model.runAutomation(row.id) } }
			Button("Vazgeç", role: .cancel) {}
		} message: { row in
			Text("“\(commandLabel(row.kind ?? ""))” komutu şu hedefe hemen gönderilir: \(row.targetName ?? "Tüm tahtalar").")
		}
	}

	// MARK: - Automations

	private func automationsTab(_ p: Palette) -> some View {
		let rows = model.automations ?? []
		let enabled = rows.filter { $0.enabled == true }.count
		let failing = rows.filter { $0.lastError != nil }.count
		return VStack(alignment: .leading, spacing: 12) {
			WebStatusStrip(cells: [
				WebStatusCell(label: "Otomasyon", value: "\(rows.count)", large: true),
				WebStatusCell(label: "Etkin", value: "\(enabled)", large: true, tint: p.success),
				WebStatusCell(label: "Pasif", value: "\(max(0, rows.count - enabled))", large: true),
				WebStatusCell(label: "Son çalışma hatalı", value: "\(failing)", large: true, tint: p.error)
			])

			if model.automations == nil && !model.loading {
				WebLoadError(text: "Otomasyonlar yüklenemedi.") { await model.loadAutomation() }
			} else if rows.isEmpty {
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
										), name: "\(row.name): etkin")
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
											runAutomation = row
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
		let all = model.schedules ?? []
		let counts = (
			group: all.filter { $0.tier == "group" }.count,
			school: all.filter { $0.tier == "school" }.count,
			global: all.filter { $0.tier == "global" }.count,
			disabled: all.filter { $0.enabled != true }.count
		)
		let boards = model.scheduleOptions?.boards ?? []
		let sorted = all.sorted { a, b in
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

			WebColumns(weights: [3, 2], minWidth: 860) {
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
						if !boardId.isEmpty, let effective = model.effectiveSchedule {
							effectiveView(effective, p)
						} else if model.scheduleOptions != nil && boards.isEmpty {
							Text("Kayıtlı tahta yok.")
								.font(.system(size: 12))
								.foregroundStyle(p.baseContent.opacity(0.6))
						}
					}
					.padding(12)
				}
				.webColumn(1)
			}
		}
	}

	@ViewBuilder
	private func scheduleList(_ sorted: [ScheduleRow], _ p: Palette) -> some View {
		if model.schedules == nil && !model.loading {
			WebLoadError(text: "Güç takvimleri yüklenemedi.") { await model.loadAutomation() }
		} else if sorted.isEmpty {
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
											), name: "\(row.name): etkin")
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
										if let next = nextHolidays(schedule.holidays ?? [])?.first {
											Text("sıradaki: \(next)")
												.font(.system(size: 11, design: .monospaced))
										}
									}
									.foregroundStyle(p.baseContent.opacity(0.6))
								}
								if let newer = row.shadowedBy {
									WebNotice(text: "Aynı düzeyde daha yeni olan “\(newer)” takvimi uygulanıyor.")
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
		let today = Format.day.string(from: Date())
		let upcoming = list.filter { $0 >= today }.sorted().prefix(4)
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
			let name = weekdayName(weekday)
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
	@State private var messageTitle = ""
	@State private var messageBody = ""
	@State private var messageStyle = "toast"
	@State private var messageDuration = "15"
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
			saveEnabled: options != nil && !name.trimmingCharacters(in: .whitespaces).isEmpty && argsValid
				&& !(targetKind == "school" && schoolId.isEmpty)
				&& !(targetKind == "group" && groupId.isEmpty)
				&& !(frequency == "monthly" && !(1...31).contains(Int(dayOfMonth) ?? 0)),
			onCancel: { dismiss() },
			onSave: { await save() }
		) {
			WebField("Ad") { TextField("", text: $name).webInput() }
			WebField("Komut") {
				WebSelect(
					options: kinds(options).map { WebSelectOption(id: $0, label: commandLabel($0)) },
					selection: $kind,
					label: "Komut"
				)
			}
			WebField("Hedef") {
				WebSelect(
					options: [
						// Only organisation-wide administrators may target every school.
						options?.canManageGlobal == true || row?.targetKind == "all"
							? WebSelectOption(id: "all", label: "Tüm tahtalar") : nil,
						WebSelectOption(id: "school", label: "Okul"),
						WebSelectOption(id: "group", label: "Grup")
					].compactMap { $0 },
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
							+ groups.map(groupOption),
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
			WebField("Saat") { WebDateField(label: "Saat", value: $time, mode: .time, clearable: false, initial: "03:00") }
			if frequency == "weekly" {
				WebField("Hafta günü") {
					WebSelect(
						options: [1, 2, 3, 4, 5, 6, 0].map { WebSelectOption(id: "\($0)", label: weekdayName($0)) },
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
			guard let row else {
				if model.automationOptions?.canManageGlobal != true {
					targetKind = "school"
					let schools = model.automationOptions?.schools ?? []
					if schools.count == 1 { schoolId = schools[0].id }
				}
				return
			}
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
				messageTitle = args["title"]?.string ?? ""
				messageStyle = args["style"]?.string ?? "toast"
				messageDuration = "\(args["durationSec"]?.int ?? 15)"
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
				TextField("", text: $messageBody, axis: .vertical).lineLimit(2...5).webTextArea()
			}
			HStack(spacing: 8) {
				WebField("Görünüm") {
					WebSelect(
						options: [
							WebSelectOption(id: "toast", label: "Bildirim balonu"),
							WebSelectOption(id: "fullscreen", label: "Tam ekran")
						],
						selection: $messageStyle,
						label: "Görünüm"
					)
				}
				WebField("Süre (saniye)") {
					TextField("15", text: $messageDuration).webInput(mono: true).keyboardType(.numberPad)
				}
			}
		case "set_volume", "set_brightness":
			WebField("Yüzde") { TextField("50", text: $pct).webInput(mono: true).keyboardType(.numberPad) }
		case "apt_install", "apt_remove":
			WebField("Paketler (boşlukla ayırın)") { TextField("firefox-esr libreoffice-calc", text: $packages).webInput(mono: true).textInputAutocapitalization(.never).autocorrectionDisabled() }
		case "apt_upgrade":
			WebField("Paketler (boşlukla ayırın)") { TextField("", text: $packages).webInput(mono: true).textInputAutocapitalization(.never).autocorrectionDisabled() }
			WebNotice(text: "Boş bırakılırsa tüm paketler güncellenir.")
		case "run_script":
			WebField("Betik") {
				WebSelect(
					options: [WebSelectOption(id: "", label: "Seçin")]
						+ (options?.scripts ?? []).map {
							WebSelectOption(id: $0.id, label: "\($0.name ?? "") · v\($0.version ?? 1)")
						},
					selection: $scriptId,
					label: "Betik"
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

	private var groups: [TargetGroup] { model.automationOptions?.groups ?? [] }

	private func kinds(_ options: AutomationOptions?) -> [String] {
		let known = options?.kinds ?? []
		return known.contains(kind) ? known : [kind] + known
	}

	private func words(_ value: String) -> [String] {
		value.split { $0.isWhitespace || $0 == "," }.map(String.init)
	}

	private var argsValid: Bool {
		let within = { (text: String, range: ClosedRange<Int>) in Int(text).map(range.contains) ?? false }
		switch kind {
		case "message":
			return !messageTitle.trimmingCharacters(in: .whitespaces).isEmpty
				&& !messageBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
				&& within(messageDuration, 1...3600)
		case "set_volume", "set_brightness": return within(pct, 0...100)
		case "apt_install", "apt_remove": return !words(packages).isEmpty
		case "run_script": return !scriptId.isEmpty
		case "agent_update": return !version.isEmpty
		case "collect_logs": return within(sinceHours, 1...168)
		case "wake_neighbor": return !words(macs).isEmpty
		case "reboot", "shutdown": return within(delaySec, 0...3600)
		default: return true
		}
	}

	private func save() async {
		let args: [String: Any] = switch kind {
		case "message": [
				"title": messageTitle, "body": messageBody, "style": messageStyle, "durationSec": Int(messageDuration) ?? 15
			]
		case "set_volume", "set_brightness": ["pct": Int(pct) ?? 50]
		case "apt_install", "apt_remove", "apt_upgrade": ["packages": words(packages)]
		case "run_script": ["scriptId": scriptId]
		case "agent_update": ["version": version]
		case "collect_logs": ["sinceHours": Int(sinceHours) ?? 24]
		case "wake_neighbor": ["macs": words(macs)]
		case "reboot", "shutdown": ["delaySec": Int(delaySec) ?? 0]
		default: [:]
		}
		var target: [String: Any] = ["kind": targetKind]
		if targetKind == "school" { target["schoolId"] = schoolId }
		if targetKind == "group" { target["groupId"] = groupId }
		var schedule: [String: Any] = ["frequency": frequency, "time": time]
		if frequency == "weekly" { schedule["weekday"] = Int(weekday) ?? 1 }
		if frequency == "monthly" { schedule["dayOfMonth"] = Int(dayOfMonth) ?? 1 }
		let saved = await model.saveAutomation(row?.id, [
			"name": name,
			"kind": kind,
			"args": args,
			"target": target,
			"schedule": schedule,
			"enabled": enabled
		])
		if saved { dismiss() }
	}
}

private func groupOption(_ group: TargetGroup) -> WebSelectOption {
	WebSelectOption(id: group.id, label: "\(group.name) · \(group.schoolName ?? "tüm okullar")")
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
	@State private var holidays: [String] = []
	@State private var newHoliday = Date()
	@State private var days: [DayEdit] = []

	/// Only the schools and groups the caller may set a schedule for.
	private var schools: [TargetSchool] {
		let options = model.scheduleOptions
		guard options?.canManageGlobal != true else { return options?.schools ?? [] }
		let own = Set(options?.manageableSchoolIds ?? [])
		return (options?.schools ?? []).filter { own.contains($0.id) }
	}
	private var groups: [TargetGroup] {
		let options = model.scheduleOptions
		guard options?.canManageGlobal != true else { return options?.groups ?? [] }
		let own = Set(options?.manageableSchoolIds ?? [])
		return (options?.groups ?? []).filter { $0.schoolId.map(own.contains) ?? false }
	}

	var body: some View {
		let p = Palette.of(scheme)
		let options = model.scheduleOptions
		WebSheet(
			title: row == nil ? "Yeni güç takvimi" : "Güç takvimini düzenle",
			saveEnabled: options != nil && !name.trimmingCharacters(in: .whitespaces).isEmpty
				&& !(scopeKind == "school" && schoolId.isEmpty)
				&& !(scopeKind == "group" && groupId.isEmpty),
			onCancel: { dismiss() },
			onSave: { await save() }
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
							+ schools.map { WebSelectOption(id: $0.id, label: $0.name) },
						selection: $schoolId,
						label: "Okul"
					)
				}
			}
			if scopeKind == "group" {
				WebField("Grup") {
					WebSelect(
						options: [WebSelectOption(id: "", label: "Seçin")]
							+ groups.map(groupOption),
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
					WebDateField(label: "\(day.name) açılış", value: $day.on, mode: .time, initial: "07:45")
					Text("–").foregroundStyle(p.baseContent.opacity(0.4))
					WebDateField(label: "\(day.name) kapanış", value: $day.off, mode: .time, initial: "17:30")
					Spacer(minLength: 0)
				}
			}
			Text("Açılış veya kapanıştan birini boş bırakabilirsiniz. Saatler seçilen saat dilimine göre uygulanır; tatil günlerinde tahta açılmaz.")
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))
				.fixedSize(horizontal: false, vertical: true)
			WebField("Tatil günleri") {
				VStack(alignment: .leading, spacing: 8) {
					HStack(spacing: 8) {
						DatePicker("Tatil günü", selection: $newHoliday, displayedComponents: .date)
							.labelsHidden()
							.environment(\.locale, Locale(identifier: "tr_TR"))
						WebButton(label: "Ekle", icon: "plus") {
							let day = Format.day.string(from: newHoliday)
							if !holidays.contains(day) { holidays = (holidays + [day]).sorted() }
						}
					}
					FlowRow(spacing: 6) {
						ForEach(holidays, id: \.self) { day in
							Button { holidays.removeAll { $0 == day } } label: { WebBadge(text: day, icon: "xmark", mono: true) }
								.buttonStyle(.plain)
								.accessibilityLabel("\(day) tatilini kaldır")
						}
					}
				}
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
				holidays = (row.schedule?.holidays ?? []).sorted()
			} else {
				if schools.count == 1 { schoolId = schools[0].id }
			}
			days = [1, 2, 3, 4, 5, 6, 0].map { weekday in
				let weekend = weekday == 0 || weekday == 6
				guard let row else {
					return DayEdit(id: weekday, name: weekdayName(weekday), on: weekend ? "" : "07:45", off: weekend ? "" : "17:30")
				}
				// An empty time means the board stays off (or on) that day; never fill it in.
				let saved = row.schedule?.days?.first { $0.weekday == weekday }
				return DayEdit(id: weekday, name: weekdayName(weekday), on: saved?.on ?? "", off: saved?.off ?? "")
			}
		}
	}

	private func scopeOptions(_ options: ScheduleOptions?) -> [WebSelectOption] {
		var items: [WebSelectOption] = []
		if options?.canManageGlobal == true {
			items.append(WebSelectOption(id: "global", label: "Genel"))
		}
		items.append(WebSelectOption(id: "school", label: "Okul"))
		if !groups.isEmpty {
			items.append(WebSelectOption(id: "group", label: "Grup"))
		}
		return items
	}

	private func save() async {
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
		let saved = await model.saveSchedule(row?.id, [
			"name": name,
			"enabled": enabled,
			"scope": scope,
			"schedule": [
				"enabled": enabled,
				"timezone": timezone,
				"days": dayPayload,
				"holidays": holidays
			] as [String: Any]
		])
		if saved { dismiss() }
	}
}
