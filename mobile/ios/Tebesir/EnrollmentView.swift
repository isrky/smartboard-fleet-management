import SwiftUI
import UIKit

struct EnrollmentView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var schoolId = ""
	@State private var roomId = ""
	@State private var label = ""
	@State private var maxUses = "1"
	@State private var expiry = "1d"
	@State private var created: CreatedEnrollment?
	@State private var creating = false
	@State private var revoke: EnrollmentTokenRow?

	var body: some View {
		let p = Palette.of(scheme)
		let data = model.enrollment
		let tokens = data?.tokens ?? []
		let schools = data?.schools ?? []
		let rooms = (data?.rooms ?? []).filter { $0.schoolId == schoolId }
		let remaining = tokens.reduce(0) { $0 + max(0, ($1.maxUses ?? 1) - ($1.uses ?? 0)) }
		let step = created != nil ? 3 : (schoolId.isEmpty ? 1 : 2)

		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Tahta ekle",
					subtitle: "Tahtanın başındayken: okulu seçin, kayıt anahtarı oluşturun, komutu tahtanın terminaline yapıştırın."
				)

				WebStatusStrip(cells: [
					WebStatusCell(label: "Geçerli anahtar", value: "\(tokens.count)", large: true),
					WebStatusCell(label: "Kalan kullanım hakkı", value: "\(remaining)", large: true),
					WebStatusCell(label: "Son 7 günde eklenen tahta", value: "\(data?.enrolledWeek ?? 0)", large: true),
					WebStatusCell(
						label: "Kurulacak ajan sürümü",
						value: data?.latestRelease ?? "—",
						mono: true,
						tint: data?.latestRelease == nil ? p.warning : nil
					)
				])

				WebColumns(weights: [7, 5], minWidth: 760) {
					WebSection(title: "Okula tahta ekle") {
						VStack(alignment: .leading, spacing: 10) {
							FlowRow(spacing: 6) {
								stepBadge(1, "Okul ve sınıf", active: step >= 1, p: p)
								stepBadge(2, "Anahtar", active: step >= 2, p: p)
								stepBadge(3, "Tahtada çalıştır", active: step >= 3, p: p)
							}
							if let created {
								createdContent(created, p: p)
							} else {
								createForm(schools: schools, rooms: rooms, p: p)
							}
						}
						.padding(12)
					}

					WebSection(title: "Kayıt sırasında ne olur?") {
						VStack(spacing: 0) {
							explainRow("touchid", "Ajan kendi anahtar çiftini tahtada üretir; gizli anahtar tahtadan hiç çıkmaz, sunucuya yalnızca açık anahtar gönderilir.")
							explainRow("checkmark.shield", "Tahtaya şifre veya kalıcı parola yazılmaz. Kayıt anahtarının kullanım sayısı ve süresi sınırlıdır.")
							explainRow("arrow.counterclockwise", "Yeniden kurulan (imajı basılan) tahta aynı okulda aynı seri numarasıyla kaydolursa kimliğini, sınıfını ve geçmişini korur.")
							explainRow("shippingbox", "Sınıf seçilmediyse tahta \"atanmamış\" olarak gelir; sonradan Okullar ve sınıflar sayfasından yerleştirebilirsiniz.")
						}
					}
					.webColumn(1)

					WebSection(
						title: "Geçerli kayıt anahtarları",
						trailing: AnyView(WebBadge(text: "\(tokens.count)", mono: true))
					) {
						if data == nil {
							if model.loading {
								LoadingBox()
							} else {
								WebLoadError(text: "Kayıt anahtarları yüklenemedi.") { await model.loadEnrollment() }
							}
						} else if tokens.isEmpty {
							WebEmpty(text: "Geçerli anahtar yok. Yukarıdan yeni bir anahtar oluşturun.")
						} else {
							VStack(spacing: 0) {
								ForEach(tokens) { token in
									WebTableRow {
										VStack(alignment: .leading, spacing: 3) {
											Text(token.label)
												.font(.system(size: 13, weight: .medium))
												.foregroundStyle(p.baseContent)
											Text("\(token.schoolName ?? "") · \(token.roomName ?? "Tüm okul")")
												.font(.system(size: 11))
												.foregroundStyle(p.baseContent.opacity(0.65))
											HStack(spacing: 8) {
												Text("\(token.uses ?? 0) / \(token.maxUses ?? 1)")
													.font(.system(size: 11, design: .monospaced))
												progress(value: token.uses ?? 0, max: token.maxUses ?? 1, p: p)
											}
											.foregroundStyle(p.baseContent)
											Text("Oluşturan: \(token.createdBy ?? "—") · \(Format.relative(token.createdAt))")
												.font(.system(size: 10))
												.foregroundStyle(p.baseContent.opacity(0.55))
										}
										Spacer(minLength: 0)
										VStack(alignment: .trailing, spacing: 3) {
											Text(Format.dateTime(token.expiresAt))
												.font(.system(size: 11, design: .monospaced))
												.foregroundStyle(p.baseContent.opacity(0.75))
											if expiresSoon(token.expiresAt) {
												WebBadge(text: "24 saatten az", tone: p.warning, icon: "exclamationmark.triangle")
											}
											let used = boards(of: token.id)
											if !used.isEmpty {
												Text(used.map { $0.name ?? $0.hostname ?? "—" }.joined(separator: ", "))
													.font(.system(size: 10))
													.foregroundStyle(p.baseContent.opacity(0.6))
													.lineLimit(2)
											}
											WebButton(label: "İptal et", icon: "nosign", tone: .danger) { revoke = token }
										}
									}
								}
							}
						}
					}

					WebSection(title: "Son eklenen tahtalar") {
						let recent = data?.recent ?? []
						if recent.isEmpty {
							WebEmpty(text: "Henüz kayıtlı tahta yok. Komutu bir tahtada çalıştırdığınızda burada görünür.")
						} else {
							VStack(spacing: 0) {
								ForEach(recent) { board in
									NavigationLink { DeviceView(deviceId: board.id) } label: {
										WebTableRow {
											Circle()
												.fill(board.status == "online" ? p.success : p.error)
												.frame(width: 7, height: 7)
											VStack(alignment: .leading, spacing: 2) {
												Text(board.name ?? "—")
													.font(.system(size: 13, weight: .medium))
													.foregroundStyle(p.baseContent)
												Text([board.roomName ?? "Atanmamış", board.schoolName].compactMap { $0 }.joined(separator: " · "))
													.font(.system(size: 11))
													.foregroundStyle(p.baseContent.opacity(0.65))
												Text(board.hostname ?? "")
													.font(.system(size: 10, design: .monospaced))
													.foregroundStyle(p.baseContent.opacity(0.5))
											}
											Spacer(minLength: 0)
											VStack(alignment: .trailing, spacing: 2) {
												Text("Ajan \(board.agentVersion ?? "—")")
													.font(.system(size: 10, design: .monospaced))
													.foregroundStyle(p.baseContent.opacity(0.6))
												Text(Format.relative(board.enrolledAt))
													.font(.system(size: 10, design: .monospaced))
													.foregroundStyle(p.baseContent.opacity(0.5))
											}
										}
									}
									.buttonStyle(.plain)
								}
							}
						}
					}
					.webColumn(1)
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.refreshable { await model.loadEnrollment() }
		.task {
			await model.loadEnrollment()
			let schools = model.enrollment?.schools ?? []
			if schoolId.isEmpty, schools.count == 1 { schoolId = schools[0].id }
		}
		.task(id: created?.id) {
			guard created != nil else { return }
			while !Task.isCancelled {
				try? await Task.sleep(for: .seconds(5))
				if Task.isCancelled { return }
				await model.loadEnrollment(quiet: true)
			}
		}
		.onChange(of: schoolId) { _, _ in roomId = "" }
		.confirmationDialog(
			"Kayıt anahtarı iptal edilsin mi?",
			isPresented: Binding(get: { revoke != nil }, set: { if !$0 { revoke = nil } }),
			titleVisibility: .visible,
			presenting: revoke
		) { token in
			Button("İptal et", role: .destructive) { Task { await model.revokeEnrollment(token.id) } }
			Button("Vazgeç", role: .cancel) {}
		} message: { token in
			Text("“\(token.label)” anahtarıyla artık yeni tahta eklenemez. Bu anahtarla daha önce eklenmiş tahtalar etkilenmez.")
		}
	}

	private func boards(of tokenId: String) -> [TokenBoard] {
		(model.enrollment?.boards ?? []).filter { $0.tokenId == tokenId }
	}

	private func stepBadge(_ number: Int, _ text: String, active: Bool, p: Palette) -> some View {
		HStack(spacing: 4) {
			Text("\(number)")
				.font(.system(size: 10, weight: .semibold, design: .monospaced))
				.frame(width: 16, height: 16)
				.background(active ? p.primary : p.base300)
				.foregroundStyle(active ? p.primaryContent : p.baseContent.opacity(0.6))
				.clipShape(Circle())
			Text(text)
				.font(.system(size: 11))
				.foregroundStyle(active ? p.baseContent : p.baseContent.opacity(0.55))
		}
	}

	@ViewBuilder
	private func createForm(schools: [School], rooms: [RoomRow], p: Palette) -> some View {
		VStack(alignment: .leading, spacing: 8) {
			WebField("Okul") {
				WebSelect(
					options: [WebSelectOption(id: "", label: "Okul seçin")]
						+ schools.map { WebSelectOption(id: $0.id, label: $0.name) },
					selection: $schoolId,
					label: "Okul"
				)
			}
			WebField("Sınıf (isteğe bağlı)") {
				WebSelect(
					options: [WebSelectOption(id: "", label: "Sınıf sonra atanacak")]
						+ rooms.map {
							WebSelectOption(
								id: $0.id,
								label: "\($0.block.map { "\($0) · " } ?? "")\($0.name)\($0.floor.map { " · \($0). kat" } ?? "")"
							)
						},
					selection: $roomId,
					label: "Sınıf (isteğe bağlı)"
				)
				.disabled(schoolId.isEmpty)
			}
			Text("Tek bir tahta için sınıfı seçerseniz tahta doğrudan o sınıfa yerleşir.")
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))
			WebField("Etiket") {
				TextField("Örn. A Blok kurulumu – Eylül", text: $label).webInput()
			}
			Text("Denetim kaydında ve anahtar listesinde görünür.")
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))
			WebField("Kaç tahtada kullanılacak") {
				TextField("1", text: $maxUses).webInput(mono: true).keyboardType(.numberPad)
			}
			Text("Tek tahta için 1 bırakın. Bir koridordaki tüm tahtalar için sayıyı artırın (en fazla 500).")
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))
			WebField("Geçerlilik süresi") {
				HStack(spacing: 4) {
					expiryButton("1 gün", "1d", p)
					expiryButton("7 gün", "7d", p)
					expiryButton("30 gün", "30d", p)
				}
			}
			Text("Süre dolan veya hakkı biten anahtar kendiliğinden geçersiz olur.")
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))
			HStack(spacing: 8) {
				WebButton(
					label: creating ? "Oluşturuluyor…" : "Anahtar oluştur",
					icon: creating ? nil : "key",
					tone: .primary,
					enabled: !schoolId.isEmpty && !label.trimmingCharacters(in: .whitespaces).isEmpty
						&& (1...500).contains(Int(maxUses) ?? 0) && !creating
				) {
					create()
				}
				if creating { ProgressView().controlSize(.mini) }
			}
			.padding(.top, 2)
			if model.enrollment != nil && schools.isEmpty {
				Text("Yetkili olduğunuz okul yok. Yöneticinizden okul ataması isteyin.")
					.font(.system(size: 11))
					.foregroundStyle(p.error)
			}
		}
	}

	private func expiryButton(_ label: String, _ value: String, _ p: Palette) -> some View {
		WebButton(label: label, tone: expiry == value ? .primary : .normal) {
			expiry = value
		}
	}

	@ViewBuilder
	private func createdContent(_ created: CreatedEnrollment, p: Palette) -> some View {
		VStack(alignment: .leading, spacing: 10) {
			WebAlert(
				text: "“\(created.label ?? "")” anahtarı hazır. Anahtar yalnızca şimdi gösterilir; sunucuda yalnızca özeti saklanır. Sayfadan ayrılmadan kopyalayın.",
				tone: p.warning,
				icon: "exclamationmark.triangle"
			)
			WebField("Her tahtada Uçbirim'e yazın") {
				WebCopyField(value: created.command ?? "", label: "Komut", multiline: true)
			}
			Text("Komut kısa ve elle yazılabilir; kod büyük/küçük harf ve tire farkı gözetmez. ETAP yönetici şifresini girin; ajan indirilir, kurulur, tahta bu okula kaydolur ve sonunda ✔ işareti görünür.")
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))
				.fixedSize(horizontal: false, vertical: true)
			WebField("Kayıt anahtarı") {
				WebCopyField(value: created.token ?? "", label: "Kayıt anahtarı")
			}
			Text("\(created.maxUses ?? 1) tahtada kullanılabilir · son geçerlilik \(Format.dateTime(created.expiresAt))")
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.6))

			WebSection(title: "Bu kodla kaydolan tahtalar", trailing: AnyView(
				Text("\(boards(of: created.id).count) / \(created.maxUses ?? 1) tahta")
					.font(.system(size: 11, design: .monospaced))
					.foregroundStyle(p.baseContent.opacity(0.7))
			)) {
				let enrolled = boards(of: created.id)
				if enrolled.isEmpty { WebEmpty(text: "Henüz kaydolan tahta yok.") }
				ForEach(enrolled) { board in
					NavigationLink { DeviceView(deviceId: board.id) } label: {
						WebTableRow {
							Circle().fill(board.status == "online" ? p.success : p.error).frame(width: 7, height: 7)
							Text(board.name ?? board.hostname ?? "—")
								.font(.system(size: 13, weight: .medium))
								.foregroundStyle(p.baseContent)
							Spacer(minLength: 0)
							Text([board.roomName ?? "Atanmamış", Format.relative(board.enrolledAt)].joined(separator: " · "))
								.font(.system(size: 11))
								.foregroundStyle(p.baseContent.opacity(0.65))
						}
					}
					.buttonStyle(.plain)
				}
				WebNotice(text: "Liste birkaç saniyede bir yenilenir; kurulum yaptıkça tahtalar burada belirir.")
					.padding(.horizontal, 12)
					.padding(.bottom, 8)
			}

			WebSection(title: "İnternet yavaşsa: USB ile kurulum") {
				VStack(alignment: .leading, spacing: 6) {
					Text("İki dosyayı bir USB belleğe kopyalayın. Her tahtada belleği takıp yalnızca şunu yazın:")
						.font(.system(size: 13))
						.foregroundStyle(p.baseContent)
					Text("sudo sh /media/*/*/kur.sh")
						.font(.system(size: 12, design: .monospaced))
						.foregroundStyle(p.baseContent)
					FlowRow(spacing: 8) {
						WebButton(label: "kur.sh kopyala", icon: "doc.on.doc", tone: .normal) {
							UIPasteboard.general.string = created.script
						}
					}
					.padding(.top, 2)
				}
				.padding(12)
			}

			if model.enrollment?.latestRelease == nil {
				WebAlert(
					text: "Henüz yüklenmiş ajan paketi yok; komuttaki indirme adımı başarısız olur.",
					tone: p.error,
					icon: "exclamationmark.circle"
				)
			}
			WebButton(label: "Yeni anahtar oluştur", icon: "arrow.counterclockwise", tone: .normal) {
				self.created = nil
				label = ""
			}
		}
	}

	private func explainRow(_ icon: String, _ text: String) -> some View {
		let p = Palette.of(scheme)
		return WebTableRow {
			Image(systemName: icon)
				.font(.system(size: 14))
				.foregroundStyle(p.baseContent.opacity(0.6))
			Text(text)
				.font(.system(size: 13))
				.foregroundStyle(p.baseContent)
				.fixedSize(horizontal: false, vertical: true)
			Spacer(minLength: 0)
		}
	}

	private func progress(value: Int, max: Int, p: Palette) -> some View {
		GeometryReader { geo in
			ZStack(alignment: .leading) {
				RoundedRectangle(cornerRadius: 2).fill(p.base300)
				RoundedRectangle(cornerRadius: 2)
					.fill(p.primary)
					.frame(width: geo.size.width * min(1, Double(value) / Double(Swift.max(max, 1))))
			}
		}
		.frame(width: 52, height: 5)
	}

	private func expiresSoon(_ iso: String?) -> Bool {
		guard let date = Format.date(iso) else { return false }
		return date.timeIntervalSinceNow < 86_400
	}

	private func create() {
		creating = true
		Task {
			let token = await model.createEnrollment([
				"schoolId": schoolId,
				"roomId": roomId,
				"label": label,
				"maxUses": Int(maxUses) ?? 1,
				"expiry": expiry
			])
			creating = false
			if let token {
				created = token
				label = ""
			}
		}
	}
}
