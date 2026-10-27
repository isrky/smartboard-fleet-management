import SwiftUI

struct LoginView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var email = ""
	@State private var password = ""
	@State private var visible = false
	@State private var showServer = false
	@State private var server = ServerConfig.baseURLString

	var body: some View {
		let p = Palette.of(scheme)
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				Spacer(minLength: 32)

				// Product mark, like the small-screen brand block on the login page.
				HStack(spacing: 10) {
					RoundedRectangle(cornerRadius: 6)
						.fill(p.primary)
						.frame(width: 44, height: 44)
						.overlay(Text("T").font(.system(size: 20, weight: .bold)).foregroundStyle(p.primaryContent))
					VStack(alignment: .leading, spacing: 1) {
						Text("Tebeşir")
							.font(.system(size: 22, weight: .semibold))
							.foregroundStyle(p.baseContent)
						Text("Akıllı tahta filo yönetimi")
							.font(.system(size: 12))
							.foregroundStyle(p.baseContent.opacity(0.7))
					}
				}

				VStack(alignment: .leading, spacing: 3) {
					Text("Oturum aç")
						.font(.system(size: 20, weight: .semibold))
						.foregroundStyle(p.baseContent)
					Text("Okul BT ekibi konsolu. Hesaplar yöneticiniz tarafından açılır.")
						.font(.system(size: 13))
						.foregroundStyle(p.baseContent.opacity(0.7))
						.fixedSize(horizontal: false, vertical: true)
				}
				.padding(.top, 8)

				if let error = model.error {
					WebAlert(text: loginError(error), tone: p.error, icon: "xmark.circle")
				}

				VStack(alignment: .leading, spacing: 6) {
					WebField("Kurum e-postası") {
						HStack(spacing: 6) {
							Image(systemName: "envelope")
								.font(.system(size: 13))
								.foregroundStyle(p.baseContent.opacity(0.55))
							TextField("bt@ornekokul.k12.tr", text: $email)
								.textInputAutocapitalization(.never)
								.keyboardType(.emailAddress)
								.textContentType(.username)
								.autocorrectionDisabled()
						}
						.webInput()
					}

					WebField("Parola") {
						HStack(spacing: 6) {
							Image(systemName: "key")
								.font(.system(size: 13))
								.foregroundStyle(p.baseContent.opacity(0.55))
							Group {
								if visible {
									TextField("", text: $password)
								} else {
									SecureField("", text: $password)
								}
							}
							.textContentType(.password)
							.autocorrectionDisabled()
							.textInputAutocapitalization(.never)
							Button {
								visible.toggle()
							} label: {
								Image(systemName: visible ? "eye.slash" : "eye")
									.font(.system(size: 13))
									.foregroundStyle(p.baseContent.opacity(0.55))
							}
							.buttonStyle(.plain)
							.accessibilityLabel("Parolayı göster")
						}
						.webInput()
					}

					WebToggle(label: "Parolayı göster", checked: $visible)
						.padding(.top, 2)
				}

				WebButton(
					label: model.busy ? "Oturum açılıyor" : "Oturum aç",
					icon: model.busy ? nil : "person.crop.circle.badge.checkmark",
					tone: .primary,
					enabled: !model.busy && !email.isEmpty && !password.isEmpty,
					fullWidth: true
				) {
					ServerConfig.save(server)
					Task { await model.login(email: email, password: password) }
				}
				.padding(.top, 4)
				.overlay(alignment: .leading) {
					if model.busy {
						ProgressView()
							.controlSize(.mini)
							.tint(p.primaryContent)
							.padding(.leading, 12)
					}
				}

				Button {
					showServer.toggle()
				} label: {
					Text(showServer ? "Sunucuyu gizle" : "Sunucu: \(ServerConfig.baseURLString)")
						.font(.system(size: 12))
						.foregroundStyle(p.baseContent.opacity(0.65))
				}
				.buttonStyle(.plain)

				if showServer {
					WebField("Mobil API adresi") {
						TextField("https://mobile-api.example.com", text: $server)
							.textInputAutocapitalization(.never)
							.keyboardType(.URL)
							.autocorrectionDisabled()
							.webInput()
					}
					WebNotice(text: "Sunucudaki mobil API adresi (https://…). Varsayılan: \(ServerConfig.defaultBaseURL)")
				}

				Rectangle()
					.fill(p.base300)
					.frame(height: 1)
					.padding(.vertical, 4)

				VStack(alignment: .leading, spacing: 8) {
					Text("Parolanızı unuttuysanız yöneticiniz sıfırlayabilir.")
					Text("Hesabınız yok mu? İl/ilçe BT yöneticinizden hesap isteyin.")
					HStack(alignment: .top, spacing: 6) {
						Image(systemName: "checkmark.shield")
							.font(.system(size: 13))
							.foregroundStyle(p.baseContent.opacity(0.7))
						Text("Oturum 7 gün boyunca açık kalır. Ortak kullanılan bilgisayarlarda işiniz bitince çıkış yapın.")
					}
				}
				.font(.system(size: 13))
				.foregroundStyle(p.baseContent.opacity(0.7))
				.fixedSize(horizontal: false, vertical: true)

				Spacer(minLength: 16)
			}
			.padding(.horizontal, 20)
			.padding(.vertical, 16)
			.frame(maxWidth: 420, alignment: .leading)
			.frame(maxWidth: .infinity)
		}
		.background(p.base100.ignoresSafeArea())
	}

	private func loginError(_ error: String) -> String {
		let lower = error.lowercased()
		if lower.contains("invalid") || lower.contains("credential") || lower.contains("hatalı") {
			return "E-posta veya parola hatalı."
		}
		return "Oturum açılamadı. Lütfen tekrar deneyin."
	}
}
