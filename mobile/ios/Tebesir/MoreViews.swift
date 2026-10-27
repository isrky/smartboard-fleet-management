import SwiftUI

struct MoreView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(title: "Daha fazla")

				WebSection(title: "Hesap bilgileri") {
					HStack(alignment: .top, spacing: 10) {
						Circle()
							.fill(p.primary.opacity(0.14))
							.frame(width: 40, height: 40)
							.overlay(
								Text(initials(model.me?.user?.name ?? "—"))
									.font(.system(size: 14, weight: .semibold))
									.foregroundStyle(p.primary)
							)
						VStack(alignment: .leading, spacing: 2) {
							Text(model.me?.user?.name ?? "—")
								.font(.system(size: 14, weight: .semibold))
								.foregroundStyle(p.baseContent)
							Text(model.me?.user?.email ?? "")
								.font(.system(size: 12, design: .monospaced))
								.foregroundStyle(p.baseContent.opacity(0.65))
							HStack(spacing: 6) {
								WebBadge(text: roleLabel(model.me?.user?.role ?? "viewer"), tone: p.primary)
								Text("\(model.me?.schools?.count ?? 0) okul")
									.font(.system(size: 11))
									.foregroundStyle(p.baseContent.opacity(0.6))
							}
						}
						Spacer(minLength: 0)
					}
					.padding(12)
				}

				WebSection(title: "Filo") {
					VStack(spacing: 0) {
						hubRow("building.2", "Okullar ve sınıflar", "Kapsamınızdaki okullar, sınıflar ve tahtalar") {
							SchoolsAdminView()
						}
						hubRow("shippingbox", "Yazılım", "Güncellemeler, sürümler, paketler ve politikalar") {
							SoftwareAdminView()
						}
					}
				}

				WebSection(title: "Operasyon") {
					VStack(spacing: 0) {
						hubRow("list.bullet.rectangle", "Toplu işler", "Birden fazla tahtaya gönderilen komutlar") {
							JobsView()
						}
						if model.me?.can("manage_scripts") == true || model.me?.can("manage_software") == true {
							hubRow("doc.text", "Betikler", "İmzalı bakım betikleri") {
								ScriptsAdminView()
							}
						}
						if model.me?.can("audit") == true {
							hubRow("clock.arrow.circlepath", "Denetim kaydı", "Konsolda kim, ne zaman, ne yaptı") {
								AuditView()
							}
						}
					}
				}

				WebSection(title: "Yönetim") {
					VStack(spacing: 0) {
						if model.me?.can("enroll") == true {
							hubRow("plus.rectangle.on.rectangle", "Tahta ekle", "Kayıt anahtarı ve kurulum komutu") {
								EnrollmentView()
							}
						}
						hubRow("gearshape", "Ayarlar", model.settings?.admin == true ? "Hesap, kullanıcılar, ajan ve sürümler" : "Hesap ve şifre") {
							SettingsView()
						}
					}
				}

				HStack {
					WebButton(label: "Çıkış yap", icon: "rectangle.portrait.and.arrow.right", tone: .danger) {
						model.signOut()
					}
					Spacer(minLength: 0)
					Text("Deneysel mobil istemci · 0.1.0")
						.font(.system(size: 11))
						.foregroundStyle(p.baseContent.opacity(0.45))
				}
				.padding(.top, 4)
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.task { if model.schools == nil { await model.loadMore() } }
	}

	@ViewBuilder
	private func hubRow<Destination: View>(
		_ icon: String,
		_ title: String,
		_ subtitle: String,
		@ViewBuilder destination: () -> Destination
	) -> some View {
		let p = Palette.of(scheme)
		NavigationLink { destination() } label: {
			WebTableRow {
				Image(systemName: icon)
					.font(.system(size: 14))
					.foregroundStyle(p.primary)
					.frame(width: 22)
				VStack(alignment: .leading, spacing: 2) {
					Text(title)
						.font(.system(size: 13, weight: .medium))
						.foregroundStyle(p.baseContent)
					Text(subtitle)
						.font(.system(size: 11))
						.foregroundStyle(p.baseContent.opacity(0.6))
						.lineLimit(1)
				}
				Spacer(minLength: 0)
				Image(systemName: "chevron.right")
					.font(.system(size: 11))
					.foregroundStyle(p.baseContent.opacity(0.35))
			}
		}
		.buttonStyle(.plain)
	}

	private func initials(_ name: String) -> String {
		let parts = name.split(separator: " ")
		return parts.prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased()
	}
}

struct JobsView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var kind = ""
	@State private var status = ""
	@State private var mine = false
	@State private var page = 1

	var body: some View {
		let p = Palette.of(scheme)
		let all = model.jobs?.items ?? []
		let filtered = all.filter { job in
			(kind.isEmpty || job.kind == kind)
				&& (status.isEmpty || derivedStatus(job) == status)
				&& (!mine || job.createdBy == model.me?.user?.id)
		}
		let total = all.count
		let pageSize = max(model.jobs?.pageSize ?? 50, 1)
		let pages = page + (all.count >= pageSize ? 1 : 0)

		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Toplu işler",
					subtitle: "Birden fazla tahtaya gönderilen komutlar ve tahta bazında sonuçları"
				)

				WebStatusStrip(cells: [
					WebStatusCell(label: "Süren iş", value: "\(all.filter { derivedStatus($0) == "running" }.count)", large: true, tint: p.info),
					WebStatusCell(label: "Hatayla biten iş", value: "\(all.filter { derivedStatus($0) == "failures" }.count)", large: true, tint: p.error),
					WebStatusCell(label: "Tamamlanan iş", value: "\(all.filter { derivedStatus($0) == "completed" }.count)", large: true, tint: p.success),
					WebStatusCell(label: "Tahtayı bekleyen komut", value: "\(all.reduce(0) { $0 + ($1.pending ?? 0) })", large: true, tint: p.warning)
				])

				FlowRow(spacing: 8) {
					WebField("Komut türü") {
						WebSelect(
							options: [WebSelectOption(id: "", label: "Tüm komutlar")]
								+ Array(Set(all.compactMap(\.kind))).sorted().map {
									WebSelectOption(id: $0, label: commandLabel($0))
								},
							selection: $kind,
							label: "Komut türü"
						)
						.frame(width: 170)
					}
					WebField("Durum") {
						WebSelect(
							options: [
								WebSelectOption(id: "", label: "Tüm durumlar"),
								WebSelectOption(id: "running", label: "Sürüyor"),
								WebSelectOption(id: "completed", label: "Tamamlandı"),
								WebSelectOption(id: "failures", label: "Hatalarla tamamlandı")
							],
							selection: $status,
							label: "Durum"
						)
						.frame(width: 170)
					}
					WebToggle(label: "Yalnızca benim başlattıklarım", checked: $mine)
						.padding(.top, 15)
					if !kind.isEmpty || !status.isEmpty || mine {
						WebButton(label: "Filtreleri temizle", icon: "xmark", tone: .ghost) {
							kind = ""
							status = ""
							mine = false
						}
						.padding(.top, 15)
					}
				}

				if all.isEmpty {
					if model.loading {
						LoadingBox()
					} else {
						WebPanel {
							VStack(alignment: .leading, spacing: 4) {
								Text("Bu filtrelerle toplu iş yok")
									.font(.system(size: 14, weight: .medium))
									.foregroundStyle(p.baseContent)
								Text("Tahtalar sayfasında birden çok tahta seçip komut gönderdiğinizde iş burada görünür.")
									.font(.system(size: 13))
									.foregroundStyle(p.baseContent.opacity(0.7))
							}
							.padding(12)
							.frame(maxWidth: .infinity, alignment: .leading)
						}
					}
				} else {
					WebPanel {
						ForEach(filtered) { job in
							NavigationLink { JobDetailView(jobId: job.id) } label: {
								WebTableRow {
									VStack(alignment: .leading, spacing: 3) {
										HStack(spacing: 6) {
											Text(job.name ?? commandLabel(job.kind ?? ""))
												.font(.system(size: 13, weight: .medium))
												.foregroundStyle(p.baseContent)
												.lineLimit(1)
											if (job.name ?? "") != commandLabel(job.kind ?? "") {
												Text(commandLabel(job.kind ?? ""))
													.font(.system(size: 11))
													.foregroundStyle(p.baseContent.opacity(0.65))
											}
										}
										Text(String(job.id.prefix(8)))
											.font(.system(size: 11, design: .monospaced))
											.foregroundStyle(p.baseContent.opacity(0.5))
										HStack(spacing: 8) {
											Text(Format.relative(job.createdAt))
												.font(.system(size: 11))
											Text(Format.dateTime(job.createdAt))
												.font(.system(size: 11, design: .monospaced))
										}
										.foregroundStyle(p.baseContent.opacity(0.65))
										HStack(spacing: 6) {
											progressBar(job, p)
											Text("\((job.succeeded ?? 0) + (job.failed ?? 0))/\(job.total ?? 0) tahta tamamlandı")
												.font(.system(size: 11, design: .monospaced))
												.foregroundStyle(p.baseContent.opacity(0.7))
										}
									}
									Spacer(minLength: 0)
									statusBadge(job, p)
								}
							}
							.buttonStyle(.plain)
						}
					}
					HStack(spacing: 8) {
						Text("\(total) kayıt")
							.font(.system(size: 11, design: .monospaced))
							.foregroundStyle(p.baseContent.opacity(0.7))
						Spacer(minLength: 0)
						if pages > 1 || page > 1 {
							WebPager(page: page, pages: max(pages, 1)) { next in
								page = next
								Task { await model.loadJobs(page: next) }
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
		.refreshable { await model.loadJobs(page: page) }
		.task { await model.loadJobs(page: page) }
	}

	private func derivedStatus(_ job: JobRow) -> String {
		if (job.pending ?? 0) > 0 { return "running" }
		if (job.failed ?? 0) > 0 { return "failures" }
		return "completed"
	}

	private func statusBadge(_ job: JobRow, _ p: Palette) -> some View {
		switch derivedStatus(job) {
		case "failures": return WebBadge(text: "Hatalarla tamamlandı", tone: p.error)
		case "running": return WebBadge(text: "Sürüyor", tone: p.info)
		default: return WebBadge(text: "Tamamlandı", tone: p.success)
		}
	}

	private func progressBar(_ job: JobRow, _ p: Palette) -> some View {
		let total = max(job.total ?? 0, 1)
		let done = (job.succeeded ?? 0) + (job.failed ?? 0)
		return GeometryReader { geo in
			ZStack(alignment: .leading) {
				RoundedRectangle(cornerRadius: 2).fill(p.base300)
				RoundedRectangle(cornerRadius: 2)
					.fill((job.failed ?? 0) > 0 ? p.error : p.primary)
					.frame(width: geo.size.width * min(1, Double(done) / Double(total)))
			}
		}
		.frame(width: 90, height: 6)
	}
}

struct JobDetailView: View {
	let jobId: String
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		let detail = model.jobDetail
		let commands = detail?.commands ?? []
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: detail?.job?.name ?? "İş",
					subtitle: detail.map { "\(commandLabel($0.job?.kind ?? "")) · \(Format.relative($0.job?.createdAt))" } ?? ""
				)
				if let detail, let job = detail.job {
					let succeeded = commands.filter { $0.status == "succeeded" }.count
					let failed = commands.filter { $0.status == "failed" || $0.status == "expired" }.count
					let pending = commands.filter { $0.status == "queued" || $0.status == "sent" }.count
					WebStatusStrip(cells: [
						WebStatusCell(label: "Tahta", value: "\(commands.count)", large: true),
						WebStatusCell(label: "Başarılı", value: "\(succeeded)", large: true, tint: p.success),
						WebStatusCell(label: "Başarısız", value: "\(failed)", large: true, tint: p.error),
						WebStatusCell(label: "Bekleyen", value: "\(pending)", large: true, tint: p.warning)
					])

					if model.me?.can("command") == true {
						FlowRow(spacing: 8) {
							if failed > 0 {
								WebButton(label: "Başarısızları tekrar dene", icon: "arrow.clockwise", tone: .normal) {
									Task { await model.jobAction(job.id, "retry") }
								}
							}
							if pending > 0 {
								WebButton(label: "Bekleyenleri iptal et", icon: "xmark.circle", tone: .danger) {
									Task { await model.jobAction(job.id, "cancel") }
								}
							}
						}
					}

					WebSection(title: "Komutlar") {
						if commands.isEmpty {
							WebEmpty(text: "Henüz sonuç yok.")
						} else {
							VStack(spacing: 0) {
								ForEach(commands) { command in
									WebTableRow {
										VStack(alignment: .leading, spacing: 3) {
											Text(command.deviceName ?? "—")
												.font(.system(size: 13, weight: .medium))
												.foregroundStyle(p.baseContent)
											Text(command.schoolName ?? "")
												.font(.system(size: 11))
												.foregroundStyle(p.baseContent.opacity(0.65))
											if let message = command.progressMessage, !message.isEmpty {
												Text(message)
													.font(.system(size: 11))
													.foregroundStyle(p.baseContent.opacity(0.6))
													.lineLimit(1)
											}
											if let error = command.error, !error.isEmpty {
												Text(error)
													.font(.system(size: 11, design: .monospaced))
													.foregroundStyle(p.error)
													.lineLimit(4)
											}
											if let output = command.output, !output.isEmpty {
												Text(output.trimmingCharacters(in: .whitespacesAndNewlines))
													.font(.system(size: 11, design: .monospaced))
													.foregroundStyle(p.baseContent.opacity(0.65))
													.lineLimit(6)
											}
										}
										Spacer(minLength: 0)
										WebBadge(
											text: commandStatusLabel(command.status ?? ""),
											tone: command.status == "failed"
												? p.error
												: command.status == "succeeded" ? p.success : p.baseContent.opacity(0.6)
										)
									}
								}
							}
						}
					}
				} else {
					LoadingBox()
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.task { await model.loadJob(id: jobId) }
	}
}

struct AuditView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var query = ""
	@State private var user = ""
	@State private var action = ""
	@State private var target = ""
	@State private var from = ""
	@State private var to = ""
	@State private var page = 1

	var body: some View {
		let p = Palette.of(scheme)
		let all = model.audit?.items ?? []
		let total = model.audit?.total ?? 0
		let pageSize = max(model.audit?.pageSize ?? 50, 1)
		let pages = max(1, Int(ceil(Double(total) / Double(pageSize))))
		let rows = all.filter { row in
			let q = query.lowercased()
			let matchesQuery = q.isEmpty
				|| (row.action ?? "").lowercased().contains(q)
				|| (row.userEmail ?? "").lowercased().contains(q)
				|| (row.targetId ?? "").lowercased().contains(q)
				|| (row.ip ?? "").lowercased().contains(q)
			let matchesUser = user.isEmpty || row.userEmail == user
			let matchesAction = action.isEmpty || (row.action ?? "").hasPrefix(action)
			let matchesTarget = target.isEmpty || row.targetType == target
			let matchesFrom = from.isEmpty || (row.ts ?? "") >= from
			let matchesTo = to.isEmpty || (row.ts ?? "") <= to + "T23:59:59Z"
			return matchesQuery && matchesUser && matchesAction && matchesTarget && matchesFrom && matchesTo
		}
		let users = Array(Set(all.compactMap(\.userEmail))).sorted()
		let actions = Array(Set(all.compactMap { $0.action?.split(separator: ".").first.map(String.init) })).sorted()
		let targets = Array(Set(all.compactMap(\.targetType))).sorted()
		let last24h = all.filter { row in
			guard let date = Format.date(row.ts) else { return false }
			return Date().timeIntervalSince(date) <= 86_400
		}.count
		let actors = Set(all.compactMap(\.userEmail)).count
		let hasFilters = !query.isEmpty || !user.isEmpty || !action.isEmpty || !target.isEmpty || !from.isEmpty || !to.isEmpty

		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(title: "Denetim kaydı", subtitle: "Konsolda kim, ne zaman, hangi tahtada ne yaptı")

				WebStatusStrip(cells: [
					WebStatusCell(label: "Eşleşen kayıt", value: "\(total)", large: true),
					WebStatusCell(label: "Son 24 saat", value: "\(last24h)", large: true),
					WebStatusCell(label: "Farklı kullanıcı", value: "\(actors)", large: true)
				])

				WebSection(title: "Filtreler") {
					VStack(alignment: .leading, spacing: 8) {
						FlowRow(spacing: 8) {
							WebField("Ara") {
								WebSearchField(
									text: $query,
									placeholder: "İşlem, e-posta, hedef, IP veya ayrıntı",
									submitLabel: nil
								)
								.frame(width: 240)
							}
							WebField("Kullanıcı") {
								WebSelect(
									options: [WebSelectOption(id: "", label: "Tüm kullanıcılar")]
										+ users.map { WebSelectOption(id: $0, label: $0) },
									selection: $user,
									label: "Kullanıcı"
								)
								.frame(width: 180)
							}
							WebField("İşlem grubu") {
								WebSelect(
									options: [WebSelectOption(id: "", label: "Tüm işlemler")]
										+ actions.map { WebSelectOption(id: $0, label: "\($0).*") },
									selection: $action,
									label: "İşlem grubu"
								)
								.frame(width: 160)
							}
							WebField("Hedef türü") {
								WebSelect(
									options: [WebSelectOption(id: "", label: "Tüm hedefler")]
										+ targets.map { WebSelectOption(id: $0, label: $0) },
									selection: $target,
									label: "Hedef türü"
								)
								.frame(width: 150)
							}
							WebField("Başlangıç") {
								TextField("YYYY-MM-DD", text: $from).webInput(mono: true).frame(width: 130)
							}
							WebField("Bitiş") {
								TextField("YYYY-MM-DD", text: $to).webInput(mono: true).frame(width: 130)
							}
							if hasFilters {
								WebButton(label: "Filtreleri temizle", icon: "xmark", tone: .ghost) {
									query = ""
									user = ""
									action = ""
									target = ""
									from = ""
									to = ""
								}
								.padding(.top, 15)
							}
						}
					}
					.padding(12)
				}

				if all.isEmpty {
					if model.loading {
						LoadingBox()
					} else {
						WebPanel {
							VStack(alignment: .leading, spacing: 4) {
								Text("Bu filtrelerle kayıt yok")
									.font(.system(size: 14, weight: .medium))
									.foregroundStyle(p.baseContent)
								Text("Tarih aralığını genişletin ya da filtreleri temizleyin.")
									.font(.system(size: 13))
									.foregroundStyle(p.baseContent.opacity(0.7))
							}
							.padding(12)
							.frame(maxWidth: .infinity, alignment: .leading)
						}
					}
				} else {
					WebPanel {
						ForEach(rows) { entry in
							WebTableRow {
								VStack(alignment: .leading, spacing: 2) {
									Text(Format.dateTime(entry.ts))
										.font(.system(size: 12, design: .monospaced))
										.foregroundStyle(p.baseContent)
									Text(Format.relative(entry.ts))
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.6))
								}
								.frame(width: 120, alignment: .leading)
								VStack(alignment: .leading, spacing: 2) {
									Text(entry.userEmail ?? "Sistem")
										.font(.system(size: 12))
										.foregroundStyle(p.baseContent)
										.lineLimit(1)
									WebBadge(text: entry.action ?? "", mono: true)
								}
								Spacer(minLength: 0)
								VStack(alignment: .trailing, spacing: 2) {
									Text(entry.targetType ?? "—")
										.font(.system(size: 10, design: .monospaced))
										.foregroundStyle(p.baseContent.opacity(0.6))
									if let targetId = entry.targetId {
										switch entry.targetType {
										case "device":
											NavigationLink { DeviceView(deviceId: targetId) } label: {
												Text(String(targetId.prefix(8)))
													.font(.system(size: 11, design: .monospaced))
													.foregroundStyle(p.primary)
											}
											.buttonStyle(.plain)
										case "job":
											NavigationLink { JobDetailView(jobId: targetId) } label: {
												Text(String(targetId.prefix(8)))
													.font(.system(size: 11, design: .monospaced))
													.foregroundStyle(p.primary)
											}
											.buttonStyle(.plain)
										default:
											Text(String(targetId.prefix(12)))
												.font(.system(size: 11, design: .monospaced))
												.foregroundStyle(p.baseContent.opacity(0.7))
										}
									}
									Text(entry.ip ?? "—")
										.font(.system(size: 10, design: .monospaced))
										.foregroundStyle(p.baseContent.opacity(0.5))
								}
							}
						}
					}
					HStack(spacing: 8) {
						Text("\(total) kayıt")
							.font(.system(size: 11, design: .monospaced))
							.foregroundStyle(p.baseContent.opacity(0.7))
						Spacer(minLength: 0)
						if pages > 1 {
							WebPager(page: page, pages: pages) { next in
								page = next
								Task { await model.loadAudit(page: next) }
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
		.refreshable { await model.loadAudit(page: page) }
		.task { await model.loadAudit(page: page) }
	}
}
