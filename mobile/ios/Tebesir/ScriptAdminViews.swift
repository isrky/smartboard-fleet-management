import SwiftUI

struct ScriptsAdminView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme

	private var canManage: Bool { model.me?.can("manage_scripts") == true }

	var body: some View {
		let p = Palette.of(scheme)
		let scripts = model.scripts
		let signed = scripts.filter { $0.signed == true }.count

		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Betikler",
					subtitle: "İmzalı bakım betikleri; tahtadaki ajan yalnızca sunucu anahtarıyla imzalanmış betiği çalıştırır",
					trailing: canManage
						? AnyView(
							NavigationLink { ScriptEditorView(scriptId: nil) } label: {
								HStack(spacing: 6) {
									Image(systemName: "plus").font(.system(size: 13, weight: .medium))
									Text("Yeni betik").font(.system(size: 13, weight: .medium))
								}
								.padding(.horizontal, 10)
								.frame(height: 32)
								.foregroundStyle(p.primaryContent)
								.background(p.primary)
								.clipShape(RoundedRectangle(cornerRadius: 6))
							}
							.buttonStyle(.plain)
						)
						: nil
				)

				WebStatusStrip(cells: [
					WebStatusCell(label: "Betik", value: "\(scripts.count)", large: true),
					WebStatusCell(
						label: "Geçerli imza",
						value: "\(signed)/\(scripts.count)",
						large: true,
						tint: signed == scripts.count ? p.success : p.error
					),
					WebStatusCell(label: "İmza anahtarı", value: "—", mono: true)
				])

				if scripts.isEmpty {
					if model.loading {
						LoadingBox()
					} else {
						emptyState(p)
					}
				} else {
					WebPanel {
						ForEach(scripts) { script in
							NavigationLink { ScriptEditorView(scriptId: script.id) } label: {
								WebTableRow {
									VStack(alignment: .leading, spacing: 3) {
										HStack(spacing: 6) {
											Text(script.name)
												.font(.system(size: 13, weight: .medium))
												.foregroundStyle(p.baseContent)
												.lineLimit(1)
											if script.signed == true {
												WebBadge(text: "İmzalı", tone: p.success, icon: "checkmark.shield")
											} else {
												WebBadge(text: "İmza geçersiz", tone: p.error, icon: "exclamationmark.triangle")
											}
										}
										if let description = script.description, !description.isEmpty {
											Text(description)
												.font(.system(size: 11))
												.foregroundStyle(p.baseContent.opacity(0.7))
												.lineLimit(2)
										}
										HStack(spacing: 8) {
											WebBadge(text: script.interpreter ?? "bash", mono: true)
											WebBadge(text: script.schoolName ?? "Tüm okullar")
											Text("v\(script.version ?? 1)")
												.font(.system(size: 11, design: .monospaced))
											Text("\(script.lines ?? 0) satır · \(script.timeoutSec ?? 300) sn")
												.font(.system(size: 11, design: .monospaced))
											Text("SHA-256 —")
												.font(.system(size: 11, design: .monospaced))
										}
										.foregroundStyle(p.baseContent.opacity(0.65))
										HStack(spacing: 4) {
											Text(Format.relative(script.updatedAt))
												.font(.system(size: 11))
											if let by = script.updatedBy {
												Text("· \(by)").font(.system(size: 11))
											}
										}
										.foregroundStyle(p.baseContent.opacity(0.55))
									}
									Spacer(minLength: 0)
									Image(systemName: "chevron.right")
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.35))
								}
							}
							.buttonStyle(.plain)
						}
					}
					WebNotice(text: "Ajan, gövdenin SHA-256 özetini ve Ed25519 imzasını doğrulamadan betiği çalıştırmaz.")
						.padding(.horizontal, 4)
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.task { if model.scripts.isEmpty { await model.loadMore() } }
		.refreshable { await model.loadMore() }
	}

	private func emptyState(_ p: Palette) -> some View {
		WebPanel {
			VStack(alignment: .leading, spacing: 8) {
				Image(systemName: "doc.text")
					.font(.system(size: 22))
					.foregroundStyle(p.baseContent.opacity(0.55))
				Text("Betik kitaplığı boş")
					.font(.system(size: 14, weight: .semibold))
					.foregroundStyle(p.baseContent)
				Text("Betikler tahtalarda ajan tarafından root olarak çalışır. Başlamak için hazır örnekleri ekleyebilir ya da kendi betiğinizi yazabilirsiniz.")
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent.opacity(0.7))
					.fixedSize(horizontal: false, vertical: true)
				if canManage {
					VStack(alignment: .leading, spacing: 3) {
						Text("• Tüm kullanıcılar için tarayıcı önbelleğini temizle")
						Text("• Oturum yöneticisini (LightDM) yeniden başlat")
						Text("• /home disk kullanım raporu")
					}
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent.opacity(0.75))
					WebButton(label: "Örnek betikleri ekle", icon: "sparkles", tone: .normal) {
						Task { await model.seedScripts() }
					}
				} else {
					Text("Betik eklemek için yazılım yönetimi yetkisi gerekir.")
						.font(.system(size: 13))
						.foregroundStyle(p.baseContent.opacity(0.7))
				}
			}
			.padding(16)
		}
	}
}

struct ScriptEditorView: View {
	let scriptId: String?
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	@State private var name = ""
	@State private var description = ""
	@State private var interpreter = "bash"
	@State private var timeout = "300"
	@State private var bodyText = "#!/bin/bash\n\n"
	@State private var schoolId = ""
	@State private var loaded = false
	@State private var deleteOpen = false

	var body: some View {
		let p = Palette.of(scheme)
		let existing = model.scriptDetail
		let current = existing?.id == scriptId ? existing : nil
		let isGlobal = model.me?.canManageGlobal == true
		let schoolOptions: [(String, String)] = isGlobal
			? [("", "Tüm okullar")] + (model.schools?.schools ?? []).map { ($0.id, $0.name) }
			: (model.me?.schools ?? []).map { ($0.id, $0.name) }
		let canEdit = scriptId == nil || current?.canEdit != false
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: scriptId == nil ? "Yeni betik" : (current?.name ?? "Betik"),
					subtitle: scriptId == nil
						? "Kaydettiğinizde betik özetlenir ve sunucu anahtarıyla imzalanır."
						: "Kaydettiğinizde yeni sürüm imzalanır."
				)

				WebSection(title: "Ayrıntılar") {
					VStack(alignment: .leading, spacing: 8) {
						if scriptId == nil, !schoolOptions.isEmpty {
							WebField("Okul") {
								WebSelect(
									options: schoolOptions.map { WebSelectOption(id: $0.0, label: $0.1) },
									selection: $schoolId,
									label: "Okul"
								)
							}
						}
						WebField("Ad") { TextField("ör. Yazıcı kuyruğunu temizle", text: $name).webInput() }
						WebField("Açıklama") {
							TextField("Ne yapar, ders sırasında çalıştırmak güvenli mi?", text: $description, axis: .vertical)
								.lineLimit(2...4)
								.padding(8)
								.frame(maxWidth: .infinity, alignment: .leading)
								.background(p.base100)
								.clipShape(RoundedRectangle(cornerRadius: 6))
								.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
						}
						FlowRow(spacing: 8) {
							WebField("Yorumlayıcı") {
								WebSelect(
									options: [
										WebSelectOption(id: "bash", label: "bash"),
										WebSelectOption(id: "python3", label: "python3")
									],
									selection: $interpreter,
									label: "Yorumlayıcı"
								)
								.frame(width: 140)
							}
							WebField("Zaman aşımı (sn)") {
								TextField("300", text: $timeout)
									.webInput(mono: true)
									.keyboardType(.numberPad)
									.frame(width: 120)
							}
						}
					}
					.padding(12)
					.disabled(!canEdit)
				}

				if !canEdit {
					WebNotice(text: "Bu betik başka bir okula ait; yalnızca görüntüleyebilirsiniz.")
						.padding(.horizontal, 4)
				}

				WebSection(title: "Betik") {
					TextEditor(text: $bodyText)
						.font(.system(size: 12, design: .monospaced))
						.scrollContentBackground(.hidden)
						.frame(minHeight: 280)
						.padding(8)
						.background(p.base100)
						.clipShape(RoundedRectangle(cornerRadius: 8))
						.overlay(RoundedRectangle(cornerRadius: 8).stroke(p.base300, lineWidth: 1))
						.padding(12)
						.disabled(!canEdit)
				}

				if let existing, existing.id == scriptId {
					WebSection(title: "İmza") {
						VStack(alignment: .leading, spacing: 0) {
							WebKVRows(rows: [
								("Sürüm", "v\(existing.version ?? 1)", true),
								("Son güncelleme", Format.relative(existing.updatedAt), false),
								("Güncelleyen", existing.updatedByName ?? "—", false),
								("Okul", existing.schoolName ?? "Tüm okullar", false),
								("İmza", existing.signed == true ? "Geçerli" : "Geçersiz", false)
							])
						}
					}
					WebNotice(text: "İmza anahtarı değişmiş olabilir. Betiği yeniden kaydederek yeni anahtarla imzalayın; o zamana kadar tahtalar bu betiği reddeder.")
						.padding(.horizontal, 4)
				}

				if canEdit {
					FlowRow(spacing: 8) {
						WebButton(
						label: scriptId == nil
							? "Oluştur ve imzala"
							: "v\((current?.version ?? existing?.version ?? 1) + 1) olarak kaydet",
						icon: "square.and.arrow.down",
						tone: .primary,
						enabled: !name.isEmpty && !bodyText.isEmpty && !model.busy
					) {
						save()
					}
						if scriptId != nil {
							WebButton(label: "Sil", icon: "trash", tone: .danger) { deleteOpen = true }
						}
					}
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.task {
			if scriptId == nil {
				if model.me?.canManageGlobal == true, model.schools == nil { await model.loadSchools() }
				if schoolId.isEmpty {
					schoolId = model.me?.schools?.first?.id ?? model.schools?.schools?.first?.id ?? ""
				}
			}
			if let scriptId, !loaded {
				await model.loadScript(id: scriptId)
				if let item = model.scriptDetail, item.id == scriptId {
					name = item.name
					description = item.description ?? ""
					interpreter = item.interpreter ?? "bash"
					timeout = "\(item.timeoutSec ?? 300)"
					bodyText = item.body ?? ""
					loaded = true
				}
			}
		}
		.confirmationDialog("Betik silinsin mi?", isPresented: $deleteOpen, titleVisibility: .visible) {
			Button("Sil", role: .destructive) {
				Task {
					if let scriptId, await model.deleteScript(scriptId) { dismiss() }
				}
			}
			Button("Vazgeç", role: .cancel) {}
		} message: {
			Text("“\(current?.name ?? name)” kitaplıktan silinecek. Daha önce gönderilmiş komutlar etkilenmez.")
		}
	}

	private func save() {
		Task {
			let id = await model.saveScript(scriptId, [
				"schoolId": schoolId,
				"name": name,
				"description": description,
				"interpreter": interpreter,
				"timeoutSec": Int(timeout) ?? 300,
				"body": bodyText
			])
			if id != nil && scriptId == nil { dismiss() }
			if id != nil { loaded = false }
		}
	}
}
