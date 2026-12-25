import SwiftUI

struct SettingsView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var tab: String

	init(initialTab: String = "profile") {
		_tab = State(initialValue: initialTab)
	}

	@State private var name = ""
	@State private var locale = "tr"
	@State private var currentPassword = ""
	@State private var newPassword = ""
	@State private var confirmPassword = ""
	@State private var heartbeat = "30"
	@State private var telemetry = "60"
	@State private var inventory = "21600"
	@State private var consent = false
	@State private var userQuery = ""
	@State private var roleFilter = ""
	@State private var newUser = false
	@State private var editUser: AdminUserRow?
	@State private var resetUser: AdminUserRow?
	@State private var lockUser: AdminUserRow?
	@State private var deleteUser: AdminUserRow?
	@State private var synced = false

	@State private var saving = false

	private var admin: Bool { model.settings?.admin == true }

	private func intervalsValid() -> Bool {
		(10...300).contains(Int(heartbeat) ?? 0) && (15...3600).contains(Int(telemetry) ?? 0)
			&& (600...86_400).contains(Int(inventory) ?? 0)
	}

	private var visibleTabs: [WebTabItem] {
		var items = [WebTabItem(id: "profile", label: "Profil", icon: "person.crop.circle")]
		if admin {
			items.append(WebTabItem(id: "users", label: "Kullanıcılar", icon: "person.2"))
			items.append(WebTabItem(id: "agent", label: "Ajan ayarları", icon: "cpu"))
			items.append(WebTabItem(id: "releases", label: "Ajan sürümleri", icon: "shippingbox"))
		}
		return items
	}

	var body: some View {
		let p = Palette.of(scheme)
		let current = visibleTabs.contains { $0.id == tab } ? tab : "profile"
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Ayarlar",
					subtitle: admin
						? "Hesabınız, kullanıcılar ve rolleri, tüm tahtalardaki ajan ayarları ve ajan sürümleri."
						: "Hesabınız, diliniz ve şifreniz."
				)
				WebTabBar(items: visibleTabs, selection: $tab)

				if model.settings == nil {
					if model.loading {
						LoadingBox()
					} else {
						WebLoadError(text: "Ayarlar yüklenemedi.") { await model.loadSettings() }
					}
				} else if current == "users" {
					usersTab(p)
				} else if current == "agent" {
					agentTab(p)
				} else if current == "releases" {
					releasesTab(p)
				} else {
					profileTab(p)
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.refreshable { await model.loadSettings() }
		.task {
			await model.loadSettings()
			syncFields()
		}
		.onChange(of: model.settings != nil) { _, _ in syncFields() }
		.sheet(isPresented: $newUser) { UserSheet(user: nil) }
		.sheet(item: $editUser) { user in UserSheet(user: user) }
		.sheet(item: $resetUser) { user in ResetPasswordSheet(user: user) }
		.confirmationDialog(
			"Hesap kilitlensin mi?",
			isPresented: Binding(get: { lockUser != nil }, set: { if !$0 { lockUser = nil } }),
			titleVisibility: .visible,
			presenting: lockUser
		) { user in
			Button("Kilitle", role: .destructive) { Task { _ = await model.userAction(user.id, "lock") } }
			Button("Vazgeç", role: .cancel) {}
		} message: { user in
			Text("\(user.email ?? user.name ?? ""): tüm oturumlar hemen kapatılır ve şifre bilinmeyen rastgele bir değerle değiştirilir. Kullanıcı, siz yeniden şifre belirleyene kadar giriş yapamaz. Denetim kayıtları korunur.")
		}
		.confirmDelete(
			$deleteUser,
			title: { _ in "Kullanıcı kalıcı olarak silinsin mi?" },
			message: { "\($0.email ?? $0.name ?? ""): hesap, oturumlar ve okul atamaları silinir. Denetim kayıtlarında e-posta adresi kalır. Bu işlem geri alınamaz; geçici erişim kesmek için kilitlemeyi tercih edin." }
		) { _ = await model.userAction($0.id, "delete") }
	}

	private func syncFields() {
		guard !synced, let settings = model.settings else { return }
		name = settings.profile?.name ?? model.me?.user?.name ?? ""
		locale = settings.profile?.locale ?? "tr"
		heartbeat = "\(settings.agent?.heartbeatSec ?? 30)"
		telemetry = "\(settings.agent?.telemetrySec ?? 60)"
		inventory = "\(settings.agent?.inventorySec ?? 21600)"
		consent = settings.agent?.remoteConsentRequired == true
		synced = true
	}

	private func run(_ work: @escaping () async -> Void) {
		saving = true
		Task {
			await work()
			saving = false
		}
	}

	// MARK: - Profile

	private func profileTab(_ p: Palette) -> some View {
		let profile = model.settings?.profile
		let schools = model.me?.schools ?? []
		return VStack(alignment: .leading, spacing: 12) {
			WebColumns {
				WebSection(title: "Hesap bilgileri") {
					VStack(alignment: .leading, spacing: 8) {
						WebField("Ad soyad") { TextField("", text: $name).webInput() }
						WebField("E-posta") {
							Text(profile?.email ?? model.me?.user?.email ?? "")
								.webInput(mono: true)
								.frame(maxWidth: .infinity, alignment: .leading)
						}
						Text("E-posta adresinizi yalnızca sistem yöneticisi değiştirebilir.")
							.font(.system(size: 11))
							.foregroundStyle(p.baseContent.opacity(0.6))
						WebField("Arayüz dili") {
							WebSelect(
								options: [
									WebSelectOption(id: "tr", label: "Türkçe"),
									WebSelectOption(id: "en", label: "English")
								],
								selection: $locale,
								label: "Arayüz dili"
							)
						}
						WebKVRows(rows: [
							("Rol", roleLabel(profile?.role ?? model.me?.user?.role ?? "viewer"), false),
							("Okullar", (model.me?.canManageGlobal == true)
								? "Tüm okullar"
								: (schools.isEmpty ? "Okul atanmamış" : schools.map(\.name).joined(separator: ", ")), false)
						])
						.padding(.top, 4)
						Text("Rolünüz ve okullarınız sistem yöneticisi tarafından belirlenir.")
							.font(.system(size: 11))
							.foregroundStyle(p.baseContent.opacity(0.6))
						WebButton(
							label: "Kaydet",
							icon: "square.and.arrow.down",
							tone: .primary,
							enabled: !saving && !name.trimmingCharacters(in: .whitespaces).isEmpty
						) {
							run { _ = await model.updateProfile(["name": name, "locale": locale]) }
						}
						.padding(.top, 2)
					}
					.padding(12)
				}

				PushSection().webColumn(1)

				WebSection(title: "Şifre değiştir") {
					VStack(alignment: .leading, spacing: 8) {
						WebField("Mevcut şifre") { SecureField("", text: $currentPassword).webInput() }
						WebField("Yeni şifre") { SecureField("", text: $newPassword).webInput() }
						WebField("Yeni şifre (tekrar)") { SecureField("", text: $confirmPassword).webInput() }
						if !confirmPassword.isEmpty && confirmPassword != newPassword {
							WebAlert(text: "Yeni şifreler birbiriyle aynı değil.", tone: p.error, icon: "xmark.circle")
						}
						Text("En az 8 karakter. Değiştirdiğinizde diğer cihazlardaki oturumlarınız kapatılır.")
							.font(.system(size: 11))
							.foregroundStyle(p.baseContent.opacity(0.6))
						WebButton(
							label: "Şifreyi değiştir",
							icon: "key",
							tone: .normal,
							enabled: !saving && !currentPassword.isEmpty && newPassword.count >= 8 && newPassword == confirmPassword
						) {
							run {
								let ok = await model.changePassword([
									"currentPassword": currentPassword,
									"newPassword": newPassword,
									"confirmPassword": confirmPassword
								])
								if ok {
									currentPassword = ""
									newPassword = ""
									confirmPassword = ""
								}
							}
						}
						.padding(.top, 2)
					}
					.padding(12)
				}
				.webColumn(1)
			}
		}
	}

	// MARK: - Users

	private func usersTab(_ p: Palette) -> some View {
		let users = model.settings?.users ?? []
		let counts = (
			total: users.count,
			admins: users.filter { $0.role == "superadmin" }.count,
			signedIn: users.filter { ($0.activeSessions ?? 0) > 0 }.count,
			noSchool: users.filter { $0.role != "superadmin" && ($0.schools ?? []).isEmpty }.count
		)
		let q = userQuery.trimmingCharacters(in: .whitespaces).lowercased()
		let rows = users.filter { user in
			(roleFilter.isEmpty || user.role == roleFilter)
				&& (q.isEmpty
					|| (user.name ?? "").lowercased().contains(q)
					|| (user.email ?? "").lowercased().contains(q)
					|| (user.schools ?? []).contains { $0.name.lowercased().contains(q) })
		}
		return VStack(alignment: .leading, spacing: 12) {
			WebStatusStrip(cells: [
				WebStatusCell(label: "Kullanıcı", value: "\(counts.total)", large: true),
				WebStatusCell(label: "Sistem yöneticisi", value: "\(counts.admins)", large: true),
				WebStatusCell(label: "Oturumu açık", value: "\(counts.signedIn)", large: true, tint: p.success),
				WebStatusCell(label: "Okulu olmayan", value: "\(counts.noSchool)", large: true, tint: counts.noSchool > 0 ? p.warning : nil)
			])

			WebSection(
				title: "Kullanıcılar",
				trailing: AnyView(WebButton(label: "Kullanıcı ekle", icon: "person.badge.plus", tone: .primary) {
					newUser = true
				})
			) {
				VStack(alignment: .leading, spacing: 8) {
					FlowRow(spacing: 8) {
						WebSearchField(
							text: $userQuery,
							placeholder: "Ad, e-posta veya okul ara",
							submitLabel: nil
						)
						.frame(width: 260)
						WebSelect(
							options: [
								WebSelectOption(id: "", label: "Tümü"),
								WebSelectOption(id: "superadmin", label: "Sistem yöneticisi"),
								WebSelectOption(id: "school_admin", label: "Okul yöneticisi"),
								WebSelectOption(id: "technician", label: "Teknisyen"),
								WebSelectOption(id: "viewer", label: "Görüntüleyici")
							],
							selection: $roleFilter,
							label: "Rol"
						)
						.frame(width: 150)
						if !q.isEmpty || !roleFilter.isEmpty {
							WebButton(label: "Filtreleri temizle", icon: "xmark", tone: .ghost) {
								userQuery = ""
								roleFilter = ""
							}
						}
					}
					if rows.isEmpty {
						WebEmpty(text: "Aramanıza uyan kullanıcı yok.")
					} else {
						VStack(spacing: 0) {
							ForEach(rows) { user in
								WebTableRow {
									VStack(alignment: .leading, spacing: 2) {
										HStack(spacing: 5) {
											Text(user.name ?? "—")
												.font(.system(size: 13, weight: .medium))
												.foregroundStyle(p.baseContent)
											if user.id == model.settings?.profile?.id {
												WebBadge(text: "siz")
											}
										}
										Text(user.email ?? "")
											.font(.system(size: 11, design: .monospaced))
											.foregroundStyle(p.baseContent.opacity(0.65))
									}
									Spacer(minLength: 0)
									VStack(alignment: .trailing, spacing: 3) {
										WebBadge(text: roleLabel(user.role ?? "viewer"), tone: p.primary)
										Text(schoolText(user))
											.font(.system(size: 10))
											.foregroundStyle(p.baseContent.opacity(0.6))
											.lineLimit(1)
										Text((user.activeSessions ?? 0) > 0
											? "\(user.activeSessions ?? 0) oturum · \(Format.relative(user.lastSeenAt))"
											: "Oturum yok")
											.font(.system(size: 10, design: .monospaced))
											.foregroundStyle(p.baseContent.opacity(0.5))
									}
									VStack(spacing: 4) {
										WebIconButton(icon: "pencil", label: "Rol ve okulları düzenle") { editUser = user }
										WebIconButton(icon: "key", label: "Şifre sıfırla") { resetUser = user }
										if user.id != model.settings?.profile?.id {
											WebIconButton(icon: "lock", label: "Hesabı kilitle") { lockUser = user }
											WebIconButton(icon: "person.badge.minus", tone: .danger, label: "Kullanıcıyı sil") { deleteUser = user }
										}
									}
								}
							}
						}
					}
				}
				.padding(12)
			}
		}
	}

	private func schoolText(_ user: AdminUserRow) -> String {
		if user.role == "superadmin" { return "Tüm okullar" }
		let schools = user.schools ?? []
		if schools.isEmpty { return "Okul atanmamış" }
		let names = schools.prefix(3).map(\.name).joined(separator: ", ")
		return schools.count > 3 ? "\(names) +\(schools.count - 3)" : names
	}

	// MARK: - Agent

	private func agentTab(_ p: Palette) -> some View {
		let settings = model.settings
		return VStack(alignment: .leading, spacing: 12) {
			WebColumns(weights: [3, 2]) {
				WebSection(title: "Ajan raporlama aralıkları") {
					VStack(alignment: .leading, spacing: 8) {
						Text("Tüm okullardaki tüm tahtalara uygulanır; bağlı tahtalara hemen iletilir.")
							.font(.system(size: 11))
							.foregroundStyle(p.baseContent.opacity(0.6))
						FlowRow(spacing: 8) {
							WebField("Nabız (sn)") {
								TextField("30", text: $heartbeat).webInput(mono: true).keyboardType(.numberPad).frame(width: 110)
							}
							WebField("Ölçüm (sn)") {
								TextField("60", text: $telemetry).webInput(mono: true).keyboardType(.numberPad).frame(width: 110)
							}
							WebField("Envanter (sn)") {
								TextField("21600", text: $inventory).webInput(mono: true).keyboardType(.numberPad).frame(width: 130)
							}
						}
						Text("Kısa aralıklar durumu daha canlı gösterir ama okul ağına ve sunucuya daha fazla yük bindirir. Yüzlerce tahta için nabız 30 sn, ölçüm 60 sn uygundur.")
							.font(.system(size: 11))
							.foregroundStyle(p.baseContent.opacity(0.6))
							.fixedSize(horizontal: false, vertical: true)
						Text("Uzak masaüstü")
							.font(.system(size: 14, weight: .semibold))
							.foregroundStyle(p.baseContent)
							.padding(.top, 4)
						WebToggle(label: "Bağlanmadan önce öğretmenden onay iste", checked: $consent)
						Text(consent
							? "Açık: tahtada oturum açmış öğretmen bağlantıyı onaylamadan ekran paylaşılmaz."
							: "Kapalı: yetkili kullanıcılar tahtaya doğrudan bağlanır; tahtada yalnızca bağlantı bildirimi görünür.")
							.font(.system(size: 11))
							.foregroundStyle(p.baseContent.opacity(0.6))
						if !intervalsValid() {
							WebAlert(
								text: "Nabız 10–300, ölçüm 15–3600, envanter 600–86400 saniye arasında olmalı.",
								tone: p.error,
								icon: "xmark.circle"
							)
						}
						WebButton(
							label: "Kaydet ve tahtalara gönder",
							icon: "square.and.arrow.down",
							tone: .primary,
							enabled: !saving && intervalsValid()
						) {
							run {
								_ = await model.saveAgentSettings([
									"heartbeatSec": Int(heartbeat) ?? 30,
									"telemetrySec": Int(telemetry) ?? 60,
									"inventorySec": Int(inventory) ?? 21600,
									"remoteConsentRequired": consent
								])
							}
						}
						.padding(.top, 2)
					}
					.padding(12)
				}

				WebSection(title: "Bağlantı bilgileri") {
					VStack(alignment: .leading, spacing: 8) {
						Text("Ağ geçidi adresi")
							.font(.system(size: 12, weight: .medium))
							.foregroundStyle(p.baseContent)
						WebCopyField(value: model.me?.gateway ?? "—", label: "Ağ geçidi adresi")
						Text("Tahtalar bu adrese bağlanır. Okul güvenlik duvarında giden bağlantıya izin verilmeli.")
							.font(.system(size: 11))
							.foregroundStyle(p.baseContent.opacity(0.6))
						Text("İmza anahtarı parmak izi")
							.font(.system(size: 12, weight: .medium))
							.foregroundStyle(p.baseContent)
							.padding(.top, 4)
						Text(settings?.signingFingerprint ?? "—")
							.textSelection(.enabled)
							.font(.system(size: 12, design: .monospaced))
							.foregroundStyle(p.baseContent.opacity(0.7))
					}
					.padding(12)
				}
					.webColumn(1)
			}
		}
	}

	// MARK: - Releases

	private func releasesTab(_ p: Palette) -> some View {
		let releases = model.settings?.releases ?? []
		let newest = releases.first { $0.channel == "stable" } ?? releases.first
		let latest = newest?.version
		return VStack(alignment: .leading, spacing: 12) {
			WebStatusStrip(cells: [
				WebStatusCell(label: "En yeni sürüm", value: latest ?? "—", mono: true),
				WebStatusCell(label: "En yeni sürümdeki tahta", value: newest.map { "\($0.boards ?? 0)" } ?? "—", large: true),
				WebStatusCell(label: "Yüklü sürüm", value: "\(releases.count)", large: true)
			])

			WebSection(title: "Ajan sürümleri") {
				if releases.isEmpty {
					WebEmpty(text: "Henüz sürüm yok. Tahta kurulumu için önce bir .deb paketi yükleyin veya otomatik derlemeyi açın.")
				} else {
					VStack(spacing: 0) {
						ForEach(releases) { release in
							WebTableRow {
								VStack(alignment: .leading, spacing: 3) {
									HStack(spacing: 6) {
										Text(release.version)
											.font(.system(size: 12, weight: .medium, design: .monospaced))
											.foregroundStyle(p.baseContent)
										WebBadge(
											text: release.channel == "ci" ? "CI derlemesi" : "kararlı",
											tone: release.channel == "ci" ? p.info : p.success
										)
										if release.version == latest {
											WebBadge(text: "en yeni")
										}
									}
									if let notes = release.notes, !notes.isEmpty {
										Text(notes)
											.font(.system(size: 11))
											.foregroundStyle(p.baseContent.opacity(0.65))
											.lineLimit(2)
									}
								}
								Spacer(minLength: 0)
								WebCell(text: "\(release.boards ?? 0) tahta", mono: true, muted: true, width: 70, alignment: .trailing)
								WebCell(text: Format.dateTime(release.uploadedAt), mono: true, muted: true, width: 110, alignment: .trailing)
							}
						}
					}
				}
			}

			Text("Yeni sürüm yükleme web konsolundan yapılır.")
				.font(.system(size: 11))
				.foregroundStyle(p.baseContent.opacity(0.5))
				.padding(.horizontal, 4)
		}
	}
}

private struct UserSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let user: AdminUserRow?
	@State private var name = ""
	@State private var email = ""
	@State private var role = "viewer"
	@State private var password = ""
	@State private var schools: [String] = []

	var body: some View {
		let allSchools = model.settings?.schools ?? []
		let identityReady = user != nil || (!name.isEmpty && !email.isEmpty && password.count >= 8)
		let scopeReady = role == "superadmin" || !schools.isEmpty
		WebSheet(
			title: user == nil ? "Yeni kullanıcı" : "\(user?.name ?? "") – rol ve okullar",
			saveEnabled: identityReady && scopeReady,
			onCancel: { dismiss() },
			onSave: { await save() }
		) {
			if user == nil {
				WebField("Ad soyad") { TextField("", text: $name).webInput() }
				WebField("E-posta") {
					TextField("", text: $email)
						.webInput(mono: true)
						.textInputAutocapitalization(.never)
						.keyboardType(.emailAddress)
				}
				WebField("İlk şifre") { SecureField("", text: $password).webInput() }
			} else {
				Text(user?.email ?? "")
					.font(.system(size: 12, design: .monospaced))
					.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.65))
			}
			WebField("Rol") {
				WebSelect(
					options: [
						WebSelectOption(id: "viewer", label: "Görüntüleyici"),
						WebSelectOption(id: "technician", label: "Teknisyen"),
						WebSelectOption(id: "school_admin", label: "Okul yöneticisi"),
						WebSelectOption(id: "superadmin", label: "Sistem yöneticisi")
					],
					selection: $role,
					label: "Rol"
				)
			}
			if role == "superadmin" {
				Text("Süper yönetici tüm okulları görür; okul ataması gerekmez.")
					.font(.system(size: 11))
					.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.6))
			} else {
				Text("Okullar")
					.font(.system(size: 14, weight: .semibold))
					.foregroundStyle(Palette.of(scheme).baseContent)
					.padding(.top, 4)
				ForEach(allSchools) { school in
					WebToggle(
						label: school.name,
						checked: Binding(
							get: { schools.contains(school.id) },
							set: { value in
								if value { schools.append(school.id) }
								else { schools.removeAll { $0 == school.id } }
							}
						)
					)
				}
				Text("Kullanıcı yalnızca seçilen okullardaki tahtaları görür ve yönetir.")
					.font(.system(size: 11))
					.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.6))
			}
		}
		.onAppear {
			guard let user else { return }
			name = user.name ?? ""
			email = user.email ?? ""
			role = user.role ?? "viewer"
			schools = (user.schools ?? []).map(\.id)
		}
	}

	private func save() async {
		var body: [String: Any] = ["role": role, "schoolIds": schools]
		if user == nil {
			body["name"] = name
			body["email"] = email
			body["password"] = password
		}
		let ok: Bool
		if let user { ok = await model.updateUser(user.id, body) } else { ok = await model.createUser(body) }
		if ok { dismiss() }
	}
}

private struct ResetPasswordSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let user: AdminUserRow
	@State private var password = ""

	var body: some View {
		WebSheet(
			title: "Şifre sıfırla",
			saveLabel: "Sıfırla",
			saveEnabled: password.count >= 8,
			onCancel: { dismiss() },
			onSave: {
				if await model.userAction(user.id, "reset-password", ["password": password]) { dismiss() }
			}
		) {
			Text(user.email ?? "")
				.font(.system(size: 12, design: .monospaced))
				.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.65))
			WebField("Yeni şifre") { SecureField("", text: $password).webInput() }
			Text("Yeni şifre belirlenir ve kullanıcının açık tüm oturumları kapatılır.")
				.font(.system(size: 11))
				.foregroundStyle(Palette.of(scheme).warning)
		}
	}
}
