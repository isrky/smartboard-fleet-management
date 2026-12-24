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
						if model.can("command") {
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
						hubRow("gearshape", "Ayarlar", model.can("manage_users") ? "Hesap, kullanıcılar, ajan ve sürümler" : "Hesap ve parola") {
							SettingsView()
						}
					}
				}

				HStack {
					WebButton(label: "Çıkış yap", icon: "rectangle.portrait.and.arrow.right", tone: .danger) {
						model.signOut()
					}
					Spacer(minLength: 0)
					Text("Sürüm \(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "—")")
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

/// State of a whole job, as in `src/lib/components/jobs/status.ts`.
private func jobState(_ job: JobRow) -> String {
	if (job.pending ?? 0) > 0 { return "running" }
	if (job.total ?? 0) > 0 && job.cancelled == job.total { return "cancelled" }
	if (job.failed ?? 0) > 0 { return "failures" }
	return "completed"
}

struct JobsView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var filter = JobQuery()
	/// Job shown beside the list on a tablet; a phone opens it as a page of its own.
	@State private var open: String?
	@Environment(\.tablet) private var tablet

	private var filtered: Bool { !filter.kind.isEmpty || !filter.status.isEmpty || filter.mine }

	var body: some View {
		if tablet {
			SplitPane(title: "Toplu işler", open: open != nil, onClose: { open = nil }) { narrow in
				page(narrow: narrow)
			} detail: {
				if let open { JobDetailView(jobId: open).id(open) }
			}
		} else {
			page(narrow: false)
		}
	}

	private func page(narrow: Bool) -> some View {
		let p = Palette.of(scheme)
		let items = model.jobs?.items ?? []
		let strip = model.jobs?.strip
		let total = model.jobs?.total ?? 0
		let pageSize = max(model.jobs?.pageSize ?? 40, 1)
		let pages = max(1, Int(ceil(Double(total) / Double(pageSize))))

		return ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Toplu işler",
					subtitle: narrow ? nil : "Birden fazla tahtaya gönderilen komutlar ve tahta bazında sonuçları"
				)

				if !narrow {
					WebStatusStrip(cells: [
						WebStatusCell(label: "Süren iş", value: count(strip?.running), large: true, tint: p.info),
						WebStatusCell(label: "Hatayla biten iş", value: count(strip?.failures), large: true, tint: p.error),
						WebStatusCell(label: "Tamamlanan iş", value: count(strip?.completed), large: true, tint: p.success),
						WebStatusCell(label: "Tahtayı bekleyen komut", value: count(strip?.waiting), large: true, tint: p.warning)
					])
				}

				FlowRow(spacing: 8) {
					WebField("Komut türü") {
						WebSelect(
							options: [WebSelectOption(id: "", label: "Tüm komutlar")]
								+ (model.jobs?.kinds ?? []).map { WebSelectOption(id: $0, label: commandLabel($0)) },
							selection: $filter.kind,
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
								WebSelectOption(id: "failures", label: "Hatalarla tamamlandı"),
								WebSelectOption(id: "cancelled", label: "İptal edildi")
							],
							selection: $filter.status,
							label: "Durum"
						)
						.frame(width: 170)
					}
					WebToggle(label: "Yalnızca benim başlattıklarım", checked: $filter.mine)
						.padding(.top, 21)
					if filtered {
						WebButton(label: "Filtreleri temizle", icon: "xmark", tone: .ghost) { filter = JobQuery() }
							.padding(.top, 15)
					}
				}

				if model.jobs == nil {
					if model.loading {
						LoadingBox()
					} else {
						WebLoadError(text: "Toplu işler yüklenemedi.") { await model.loadJobs(filter) }
					}
				} else if items.isEmpty {
					WebPanel {
						VStack(alignment: .leading, spacing: 4) {
							Text(filtered ? "Bu filtrelerle toplu iş yok" : "Henüz toplu iş gönderilmedi.")
								.font(.system(size: 14, weight: .medium))
								.foregroundStyle(p.baseContent)
							Text("Tahtalar sayfasında birden çok tahta seçip komut gönderdiğinizde iş burada görünür.")
								.font(.system(size: 13))
								.foregroundStyle(p.baseContent.opacity(0.7))
						}
						.padding(12)
						.frame(maxWidth: .infinity, alignment: .leading)
					}
				} else {
					WebPanel {
						ForEach(items) { job in
							Group {
								if tablet {
									Button { open = job.id } label: { row(job, p) }
										.accessibilityAddTraits(open == job.id ? .isSelected : [])
								} else {
									NavigationLink { JobDetailView(jobId: job.id) } label: { row(job, p) }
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
						if pages > 1 {
							WebPager(page: min(filter.page, pages), pages: pages) { filter.page = $0 }
						}
					}
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.refreshable { await model.loadJobs(filter) }
		.liveScreen(.jobs)
		.onChange(of: filter.kind) { _, _ in filter.page = 1 }
		.onChange(of: filter.status) { _, _ in filter.page = 1 }
		.onChange(of: filter.mine) { _, _ in filter.page = 1 }
		.task(id: filter) { await model.loadJobs(filter) }
	}

	private func count(_ value: Int?) -> String { value.map(String.init) ?? "—" }

	private func row(_ job: JobRow, _ p: Palette) -> some View {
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
							.lineLimit(1)
					}
				}
				Text("\(job.createdBy ?? "Sistem") · \(Format.relative(job.createdAt))")
					.font(.system(size: 11))
					.foregroundStyle(p.baseContent.opacity(0.65))
					.lineLimit(1)
				HStack(spacing: 6) {
					progressBar(job, p)
					Text("\((job.total ?? 0) - (job.pending ?? 0)) / \(job.total ?? 0) tahta bitti")
						.font(.system(size: 11, design: .monospaced))
						.foregroundStyle(p.baseContent.opacity(0.7))
				}
			}
			Spacer(minLength: 0)
			statusBadge(job, p)
		}
		.background(open == job.id ? p.base200 : .clear)
		.overlay(alignment: .leading) {
			if open == job.id { Rectangle().fill(p.primary).frame(width: 3) }
		}
	}

	private func statusBadge(_ job: JobRow, _ p: Palette) -> some View {
		switch jobState(job) {
		case "failures": return WebBadge(text: "Hatalarla tamamlandı", tone: p.error)
		case "running": return WebBadge(text: "Sürüyor", tone: p.info)
		case "cancelled": return WebBadge(text: "İptal edildi")
		default: return WebBadge(text: "Tamamlandı", tone: p.success)
		}
	}

	private func progressBar(_ job: JobRow, _ p: Palette) -> some View {
		let total = Double(max(job.total ?? 0, 1))
		let done = Double((job.total ?? 0) - (job.pending ?? 0))
		return ZStack(alignment: .leading) {
			RoundedRectangle(cornerRadius: 2).fill(p.base300)
			RoundedRectangle(cornerRadius: 2)
				.fill((job.failed ?? 0) > 0 ? p.error : p.primary)
				.frame(width: 90 * min(1, max(0, done / total)))
		}
		.frame(width: 90, height: 6)
	}
}

struct JobDetailView: View {
	let jobId: String
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var asking = ""
	@State private var confirming = false

	var body: some View {
		let p = Palette.of(scheme)
		// Another job may still be loaded from the previous page.
		let detail = model.jobDetail?.job?.id == jobId ? model.jobDetail : nil
		let commands = detail?.commands ?? []
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: detail?.job?.name ?? commandLabel(detail?.job?.kind ?? "İş"),
					subtitle: detail?.job.map {
						"\(commandLabel($0.kind ?? "")) · \($0.createdBy ?? "Sistem") · \(Format.relative($0.createdAt))"
					}
				)
				if let job = detail?.job {
					let cancellable = commands.filter { $0.status == "queued" || $0.status == "sent" }.count
					let failed = job.failed ?? 0
					WebStatusStrip(cells: [
						WebStatusCell(label: "Hedef tahta", value: "\(job.total ?? 0)", large: true),
						WebStatusCell(label: "Başarılı", value: "\(job.succeeded ?? 0)", large: true, tint: p.success),
						WebStatusCell(label: "Başarısız", value: "\(failed)", large: true, tint: p.error),
						WebStatusCell(label: "Süren veya bekleyen", value: "\(job.pending ?? 0)", large: true, tint: p.warning)
					])

					if model.can("command"), failed > 0 || cancellable > 0 {
						FlowRow(spacing: 8) {
							if failed > 0 {
								WebButton(label: "Başarısızları yeniden dene", icon: "arrow.clockwise") { ask("retry") }
							}
							if cancellable > 0 {
								WebButton(label: "Bekleyenleri iptal et", icon: "xmark.circle", tone: .danger) { ask("cancel") }
							}
						}
						.confirmationDialog(
							asking == "retry" ? "Başarısız tahtalara yeniden gönder" : "Bekleyen komutları iptal et",
							isPresented: $confirming,
							titleVisibility: .visible,
							presenting: asking
						) { action in
							Button(action == "retry" ? "Yeniden gönder" : "İptal et", role: action == "retry" ? nil : .destructive) {
								Task { _ = await model.jobAction(jobId, action) }
							}
							Button("Vazgeç", role: .cancel) {}
						} message: { action in
							Text(
								action == "retry"
									? "\(commandLabel(job.kind ?? "")) komutu, başarısız olan veya süresi dolan \(failed) tahtaya yeni bir iş olarak gönderilecek. Başarılı tahtalar etkilenmez."
									: "Henüz tahtada çalışmaya başlamamış \(cancellable) komut iptal edilecek. Çalışmakta olanlar ve bitenler etkilenmez. Bu işlem geri alınamaz."
							)
						}
					}

					if let args = job.summary, !args.isEmpty {
						WebSection(title: "Komut ayrıntıları") {
							WebKVRows(rows: args.map { (argLabel($0.key), $0.value, true) })
						}
					}

					WebSection(title: "Komutlar") {
						if commands.isEmpty {
							WebEmpty(text: "Bu durumda tahta yok.")
						} else {
							LazyVStack(spacing: 0) {
								ForEach(commands) { command in commandRow(command, p) }
							}
						}
					}
				} else if model.loading {
					LoadingBox()
				} else {
					WebLoadError(text: "İş yüklenemedi.") { await model.loadJob(id: jobId) }
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.refreshable { await model.loadJob(id: jobId) }
		.liveScreen(.job)
		.task { await model.loadJob(id: jobId) }
	}

	private func ask(_ action: String) {
		asking = action
		confirming = true
	}

	private func argLabel(_ key: String) -> String {
		switch key {
		case "title": return "Başlık"
		case "body": return "Mesaj"
		case "style": return "Görünüm"
		case "durationSec": return "Süre (saniye)"
		case "delaySec": return "Gecikme (saniye)"
		case "pct": return "Yüzde"
		case "packages": return "Paketler"
		case "scriptId": return "Betik"
		case "version": return "Sürüm"
		case "interpreter": return "Yorumlayıcı"
		case "timeoutSec": return "Zaman aşımı (sn)"
		case "sinceHours": return "Son kaç saat"
		case "macs": return "MAC adresleri"
		case "fileName", "name": return "Dosya"
		case "url": return "Video bağlantısı"
		case "loop": return "Döngü"
		case "volume": return "Ses düzeyi"
		default: return key
		}
	}

	private func commandRow(_ command: CommandRow, _ p: Palette) -> some View {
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
				tone: command.status == "failed" ? p.error : command.status == "succeeded" ? p.success : nil
			)
		}
	}
}

struct AuditView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var filter = AuditQuery()

	private var filtered: Bool {
		var plain = filter
		plain.page = 1
		return plain != AuditQuery()
	}

	/// Changing any filter starts again from the first page.
	private func field(_ path: WritableKeyPath<AuditQuery, String>) -> Binding<String> {
		Binding(
			get: { filter[keyPath: path] },
			set: { value in
				guard filter[keyPath: path] != value else { return }
				filter[keyPath: path] = value
				filter.page = 1
			}
		)
	}

	var body: some View {
		let p = Palette.of(scheme)
		let rows = model.audit?.items ?? []
		let total = model.audit?.total ?? 0
		let pageSize = max(model.audit?.pageSize ?? 40, 1)
		let pages = max(1, Int(ceil(Double(total) / Double(pageSize))))
		let options = model.audit?.options
		let strip = model.audit?.strip

		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(title: "Denetim kaydı", subtitle: "Konsolda kim, ne zaman, hangi tahtada ne yaptı")

				WebStatusStrip(cells: [
					WebStatusCell(label: "Eşleşen kayıt", value: strip?.total.map(String.init) ?? "—", large: true),
					WebStatusCell(label: "Son 24 saat", value: strip?.last24h.map(String.init) ?? "—", large: true),
					WebStatusCell(label: "Farklı kullanıcı", value: strip?.actors.map(String.init) ?? "—", large: true)
				])

				WebSection(title: "Filtreler") {
					VStack(alignment: .leading, spacing: 8) {
						FlowRow(spacing: 8) {
							WebField("Ara") {
								WebSearchField(
									text: field(\.text),
									placeholder: "İşlem, e-posta, hedef, IP veya ayrıntı",
									submitLabel: nil
								)
								.frame(width: 240)
							}
							WebField("Kullanıcı") {
								WebSelect(
									options: [WebSelectOption(id: "", label: "Tüm kullanıcılar")]
										+ (options?.users ?? []).map { WebSelectOption(id: $0.id, label: $0.name ?? $0.email ?? $0.id) },
									selection: field(\.user),
									label: "Kullanıcı"
								)
								.frame(width: 180)
							}
							WebField("İşlem grubu") {
								WebSelect(
									options: [WebSelectOption(id: "", label: "Tüm işlemler")]
										+ (options?.actions ?? []).map { WebSelectOption(id: $0, label: "\($0).*") },
									selection: field(\.action),
									label: "İşlem grubu"
								)
								.frame(width: 160)
							}
							WebField("Hedef türü") {
								WebSelect(
									options: [WebSelectOption(id: "", label: "Tüm hedefler")]
										+ (options?.targetTypes ?? []).map { WebSelectOption(id: $0, label: $0) },
									selection: field(\.target),
									label: "Hedef türü"
								)
								.frame(width: 150)
							}
							WebField("Başlangıç") {
								WebDateField(label: "Başlangıç", value: field(\.from))
							}
							WebField("Bitiş") {
								WebDateField(label: "Bitiş", value: field(\.to))
							}
							if filtered {
								WebButton(label: "Filtreleri temizle", icon: "xmark", tone: .ghost) { filter = AuditQuery() }
								.padding(.top, 15)
							}
						}
					}
					.padding(12)
				}

				if model.audit == nil {
					if model.loading {
						LoadingBox()
					} else {
						WebLoadError(text: "Denetim kaydı yüklenemedi.") { await model.loadAudit(filter) }
					}
				} else if rows.isEmpty {
					WebPanel {
						VStack(alignment: .leading, spacing: 4) {
							Text(filtered ? "Bu filtrelerle kayıt yok" : "Henüz kayıt yok")
								.font(.system(size: 14, weight: .medium))
								.foregroundStyle(p.baseContent)
							if filtered {
								Text("Tarih aralığını genişletin ya da filtreleri temizleyin.")
									.font(.system(size: 13))
									.foregroundStyle(p.baseContent.opacity(0.7))
							}
						}
						.padding(12)
						.frame(maxWidth: .infinity, alignment: .leading)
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
							WebPager(page: min(filter.page, pages), pages: pages) { filter.page = $0 }
						}
					}
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.refreshable { await model.loadAudit(filter) }
		.task(id: filter) {
			if !filter.text.isEmpty {
				try? await Task.sleep(for: .milliseconds(300))
				if Task.isCancelled { return }
			}
			await model.loadAudit(filter)
		}
	}
}
