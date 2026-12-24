import SwiftUI

struct SoftwareAdminView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var tab = "updates"
	@State private var query = ""
	@State private var editPolicy: SoftwarePolicy?
	@State private var newPolicy = false
	@State private var deletePolicy: SoftwarePolicy?

	private let tabs = [
		WebTabItem(id: "updates", label: "Güncellemeler", icon: "arrow.up.circle"),
		WebTabItem(id: "versions", label: "Sürümler", icon: "square.3.layers.3d"),
		WebTabItem(id: "inventory", label: "Paket envanteri", icon: "shippingbox"),
		WebTabItem(id: "policies", label: "Politikalar", icon: "checkmark.shield")
	]

	var body: some View {
		let p = Palette.of(scheme)
		let strip = model.softwareDetail?.strip
		// Right after switching tabs the old tab's rows are still loaded.
		let data = model.softwareDetail?.tab == tab ? model.softwareDetail : nil
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Yazılım",
					subtitle: "Tahtalardaki güncellemeler, ETAP sürümleri, kurulu paketler ve paket politikaları"
				)

				WebStatusStrip(cells: [
					WebStatusCell(label: "Tahta", value: "\(strip?.total ?? 0)", large: true),
					WebStatusCell(label: "Güncelleme bekleyen", value: "\(strip?.pending ?? 0)", large: true, tint: p.warning),
					WebStatusCell(label: "Hedef ETAP altında", value: "\(strip?.belowTarget ?? 0)", large: true, tint: (strip?.belowTarget ?? 0) > 0 ? p.warning : nil),
					WebStatusCell(label: "Politikaya uymayan", value: "\(strip?.nonCompliant ?? 0)", large: true, tint: (strip?.nonCompliant ?? 0) > 0 ? p.error : nil)
				])

				WebTabBar(items: tabs, selection: $tab)

				if data == nil {
					if model.loading {
						LoadingBox()
					} else {
						WebLoadError(text: "Yazılım bilgileri yüklenemedi.") { await model.loadSoftware(tab: tab, query: query) }
					}
				} else if tab == "updates" {
					updatesTab(data, p)
				} else if tab == "versions" {
					versionsTab(data, p)
				} else if tab == "inventory" {
					inventoryTab(data, p)
				} else {
					policiesTab(data, p)
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.task(id: "\(tab)-\(query)") {
			if tab == "inventory", !query.isEmpty {
				try? await Task.sleep(for: .milliseconds(300))
				if Task.isCancelled { return }
			}
			await model.loadSoftware(tab: tab, query: query)
		}
		.refreshable { await model.loadSoftware(tab: tab, query: query) }
		.sheet(isPresented: $newPolicy) { PolicySheet(policy: nil) }
		.sheet(item: $editPolicy) { policy in PolicySheet(policy: policy) }
		.confirmDelete(
			$deletePolicy,
			title: { _ in "Politika silinsin mi?" },
			message: { "“\($0.name)” silinecek. Tahtalardaki paketler değişmez; yalnızca uyum denetimi durur." }
		) { await model.deletePolicy($0.id) }
	}

	private func updatesTab(_ data: SoftwareDetail?, _ p: Palette) -> some View {
		let rows = data?.updates ?? []
		let totalPending = rows.reduce(0) { $0 + ($1.pending ?? 0) }
		return VStack(alignment: .leading, spacing: 8) {
			HStack(alignment: .firstTextBaseline, spacing: 6) {
				Text("Güncelleme bekleyen tahtalar")
					.font(.system(size: 14, weight: .semibold))
					.foregroundStyle(p.baseContent)
				Text("\(rows.count) tahta · \(totalPending) güncelleme")
					.font(.system(size: 11, design: .monospaced))
					.foregroundStyle(p.baseContent.opacity(0.65))
			}
			if rows.isEmpty {
				WebAlert(
					text: "Tüm tahtalar güncel. Ajanlar bekleyen apt güncellemesi bildirmedi. Liste, tahtalar envanter gönderdikçe yenilenir.",
					tone: p.success,
					icon: "checkmark.circle"
				)
			} else {
				WebPanel {
					ForEach(rows) { board in
						NavigationLink { DeviceView(deviceId: board.id) } label: { WebTableRow {
							Circle()
								.fill(board.status == "online" ? p.success : p.error)
								.frame(width: 7, height: 7)
							VStack(alignment: .leading, spacing: 2) {
								Text(board.name ?? "—")
									.font(.system(size: 13, weight: .medium))
									.foregroundStyle(p.baseContent)
								Text([board.schoolName, board.roomName].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
									.font(.system(size: 11))
									.foregroundStyle(p.baseContent.opacity(0.65))
									.lineLimit(1)
							}
							Spacer(minLength: 0)
							WebBadge(text: "\(board.pending ?? 0)", tone: p.info, mono: true)
						} }
						.buttonStyle(.plain)
					}
				}
			}
		}
	}

	private func versionsTab(_ data: SoftwareDetail?, _ p: Palette) -> some View {
		let rows = data?.versions ?? []
		return VStack(alignment: .leading, spacing: 12) {
			WebColumns {
				versionTable(
					title: "Okullara göre ETAP sürümleri",
					rows: totals(rows, \.version),
					p: p
				)
				versionTable(
					title: "Okullara göre ajan sürümleri",
					rows: totals(rows, \.agentVersion),
					p: p
				)
				.webColumn(1)
			}
		}
	}

	private struct VersionTotal: Identifiable {
		let school: String
		let version: String
		var boards: Int
		var id: String { "\(school)|\(version)" }
	}

	/// The server counts boards per ETAP and agent version together; each table shows one of the two.
	private func totals(_ rows: [SoftwareVersionRow], _ version: KeyPath<SoftwareVersionRow, String?>) -> [VersionTotal] {
		var out: [String: VersionTotal] = [:]
		for row in rows {
			var item = VersionTotal(school: row.schoolName ?? "—", version: row[keyPath: version] ?? "Bilinmiyor", boards: 0)
			item.boards = (out[item.id]?.boards ?? 0) + (row.boards ?? 0)
			out[item.id] = item
		}
		return out.values.sorted {
			$0.school == $1.school
				? $0.version.compare($1.version, options: .numeric) == .orderedDescending
				: $0.school.localizedCompare($1.school) == .orderedAscending
		}
	}

	private func versionTable(
		title: String,
		rows: [VersionTotal],
		p: Palette
	) -> some View {
		WebSection(title: title) {
			if rows.isEmpty {
				WebEmpty(text: "Bu kapsamda tahta yok.")
			} else {
				VStack(spacing: 0) {
					ForEach(rows) { row in
						WebTableRow {
							WebCell(text: row.school, lineLimit: 1)
							Spacer(minLength: 0)
							WebCell(text: row.version, mono: true, width: 110, alignment: .trailing)
							WebCell(text: "\(row.boards) tahta", mono: true, muted: true, width: 84, alignment: .trailing)
						}
					}
				}
			}
		}
	}

	private func inventoryTab(_ data: SoftwareDetail?, _ p: Palette) -> some View {
		let rows = data?.inventory ?? []
		let total = max(data?.strip?.total ?? 0, 1)
		let q = query.trimmingCharacters(in: .whitespaces)
		return VStack(alignment: .leading, spacing: 8) {
			FlowRow(spacing: 8) {
				WebField("Paket adı") {
					WebSearchField(
						text: $query,
						placeholder: "libreoffice, firefox-esr, eta-…",
						submitLabel: nil
					)
					.frame(width: 280)
				}
				if !q.isEmpty {
					WebButton(label: "Filtreleri temizle", icon: "xmark", tone: .ghost) { query = "" }
						.padding(.top, 15)
				}
			}
			HStack(alignment: .firstTextBaseline, spacing: 6) {
				Text(q.isEmpty ? "En yaygın paketler" : "“\(q)” için paketler")
					.font(.system(size: 14, weight: .semibold))
					.foregroundStyle(p.baseContent)
				Text("\(rows.count)")
					.font(.system(size: 11, design: .monospaced))
					.foregroundStyle(p.baseContent.opacity(0.6))
			}
			if rows.isEmpty {
				WebPanel {
					VStack(alignment: .leading, spacing: 4) {
						Text(q.isEmpty
							? "Henüz paket envanteri yok. Tahtalar bağlandığında ajan kurulu paketleri bildirir."
							: "“\(q)” içeren bir paket hiçbir tahtada kurulu değil.")
							.font(.system(size: 13))
							.foregroundStyle(p.baseContent.opacity(0.7))
					}
					.padding(12)
					.frame(maxWidth: .infinity, alignment: .leading)
				}
			} else {
				WebPanel {
					ForEach(rows) { pkg in
						WebTableRow {
							Text(pkg.name)
								.font(.system(size: 12, design: .monospaced))
								.foregroundStyle(p.baseContent)
								.lineLimit(1)
							Spacer(minLength: 0)
							Text("\(pkg.boards ?? 0)")
								.font(.system(size: 12, design: .monospaced))
								.foregroundStyle(p.baseContent)
								.frame(width: 40, alignment: .trailing)
							GeometryReader { geo in
								ZStack(alignment: .leading) {
									RoundedRectangle(cornerRadius: 2).fill(p.base300)
									RoundedRectangle(cornerRadius: 2)
										.fill(p.primary)
										.frame(width: geo.size.width * min(1, Double(pkg.boards ?? 0) / Double(total)))
								}
							}
							.frame(width: 64, height: 6)
							Text("\(pkg.versions ?? 0) sürüm")
								.font(.system(size: 11, design: .monospaced))
								.foregroundStyle(p.baseContent.opacity(0.65))
								.frame(width: 70, alignment: .trailing)
						}
					}
				}
			}
		}
	}

	private func compliance(_ s: PolicySummary, _ p: Palette) -> some View {
		let boards = s.boards ?? 0
		let compliant = s.compliant ?? 0
		return FlowRow(spacing: 4) {
			WebBadge(text: "Uyumlu \(compliant)/\(boards)", tone: compliant == boards ? p.success : p.warning)
			if let n = s.missingRequired, n > 0 { WebBadge(text: "Eksik paket: \(n)", tone: p.error) }
			if let n = s.forbiddenPresent, n > 0 { WebBadge(text: "Yasak paket: \(n)", tone: p.error) }
			if let n = s.belowTarget, n > 0 { WebBadge(text: "Hedef sürüm altında: \(n)", tone: p.warning) }
			if let n = s.etapUnknown, n > 0 { WebBadge(text: "Sürümü bilinmeyen: \(n)") }
		}
	}

	private func policiesTab(_ data: SoftwareDetail?, _ p: Palette) -> some View {
		let rows = data?.policies ?? []
		return VStack(alignment: .leading, spacing: 8) {
			HStack(alignment: .firstTextBaseline, spacing: 6) {
				Text("Paket politikaları")
					.font(.system(size: 14, weight: .semibold))
					.foregroundStyle(p.baseContent)
				Text("\(rows.count)")
					.font(.system(size: 11, design: .monospaced))
					.foregroundStyle(p.baseContent.opacity(0.6))
				Spacer(minLength: 0)
				if data?.canManage == true {
					WebButton(label: "Yeni politika", icon: "plus", tone: .primary) { newPolicy = true }
				}
			}
			if rows.isEmpty {
				WebPanel {
					VStack(alignment: .leading, spacing: 4) {
						Text("Henüz paket politikası yok")
							.font(.system(size: 14, weight: .medium))
							.foregroundStyle(p.baseContent)
						Text("Politika; tahtalarda bulunması gereken paketleri (ör. eta-register), yasak paketleri ve hedef ETAP sürümünü tanımlar. Uymayan tahtaların sayısı burada görünür.")
							.font(.system(size: 13))
							.foregroundStyle(p.baseContent.opacity(0.7))
							.fixedSize(horizontal: false, vertical: true)
					}
					.padding(12)
					.frame(maxWidth: .infinity, alignment: .leading)
				}
			} else {
				WebPanel {
					ForEach(rows) { policy in
						WebTableRow {
							VStack(alignment: .leading, spacing: 4) {
								HStack(spacing: 6) {
									Text(policy.name)
										.font(.system(size: 13, weight: .medium))
										.foregroundStyle(p.baseContent)
									if policy.enabled != true {
										WebBadge(text: "Devre dışı")
									}
									Spacer(minLength: 0)
									if policy.manageable == true {
										WebButton(
											label: policy.enabled == true ? "Devre dışı bırak" : "Etkinleştir",
											tone: .ghost
										) {
											Task { await model.togglePolicy(policy.id, enabled: policy.enabled != true) }
										}
									}
								}
								HStack(spacing: 5) {
									Image(systemName: policy.groupId != nil ? "person.3" : policy.schoolId != nil ? "building.2" : "globe")
										.font(.system(size: 11))
									Text(policy.groupName.map { "Grup: \($0)" } ?? policy.schoolName ?? "Tüm okullar")
										.font(.system(size: 11))
								}
								.foregroundStyle(p.baseContent.opacity(0.65))
								HStack(spacing: 6) {
									Text("+\((policy.required ?? []).count)")
									Text("/")
									Text("−\((policy.forbidden ?? []).count)")
									if let target = policy.targetEtapVersion, !target.isEmpty {
										Text("/ ETAP ≥ \(target)")
									}
								}
								.font(.system(size: 11, design: .monospaced))
								.foregroundStyle(p.baseContent.opacity(0.7))
								if let s = policy.summary { compliance(s, p) }
								if policy.manageable == true {
									HStack(spacing: 8) {
										WebButton(label: "Düzenle", icon: "pencil", tone: .ghost) { editPolicy = policy }
										WebButton(label: "Sil", icon: "trash", tone: .danger) { deletePolicy = policy }
									}
								}
							}
						}
					}
				}
			}
		}
	}
}

private struct PolicySheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let policy: SoftwarePolicy?
	@State private var name = ""
	@State private var scope = "global"
	@State private var schoolId = ""
	@State private var groupId = ""
	@State private var required = ""
	@State private var forbidden = ""
	@State private var target = ""
	@State private var enabled = true

	var body: some View {
		let data = model.softwareDetail
		WebSheet(
			title: policy == nil ? "Yeni paket politikası" : "Politikayı düzenle",
			saveEnabled: !name.trimmingCharacters(in: .whitespaces).isEmpty
				&& !(scope == "school" && schoolId.isEmpty)
				&& !(scope == "group" && groupId.isEmpty),
			onCancel: { dismiss() },
			onSave: { await save() }
		) {
			WebField("Politika adı") { TextField("ör. MEB temel paketler", text: $name).webInput() }
			WebField("Kapsam") {
				WebSelect(
					options: scopeOptions(data),
					selection: $scope,
					label: "Kapsam"
				)
			}
			if scope == "school" {
				WebField("Okul") {
					WebSelect(
						options: schoolOptions(data),
						selection: $schoolId,
						label: "Okul"
					)
				}
			}
			if scope == "group" {
				WebField("Tahta grubu") {
					WebSelect(
						options: groupOptions(data),
						selection: $groupId,
						label: "Tahta grubu"
					)
				}
			}
			WebField("Zorunlu paketler") {
				TextField("Her satıra bir paket", text: $required, axis: .vertical)
					.lineLimit(3...8)
					.webTextArea(mono: true)
			}
			WebField("Yasak paketler") {
				TextField("Her satıra bir paket", text: $forbidden, axis: .vertical)
					.lineLimit(3...8)
					.webTextArea(mono: true)
			}
			Text("Paket adlarını boşluk, virgül veya satır ile ayırın.")
				.font(.system(size: 11))
				.foregroundStyle(Palette.of(scheme).baseContent.opacity(0.6))
			WebField("Hedef ETAP sürümü") {
				TextField("Boş bırakılırsa sürüm denetlenmez. Ör. 23.4", text: $target).webInput(mono: true)
			}
			WebToggle(label: "Etkin", checked: $enabled)
		}
		.onAppear {
			guard let policy else {
				if model.softwareDetail?.canCreateGlobal != true { scope = "school" }
				let schools = model.softwareDetail?.schools ?? []
				if schools.count == 1 { schoolId = schools[0].id }
				return
			}
			name = policy.name
			scope = policy.groupId != nil ? "group" : policy.schoolId != nil ? "school" : "global"
			schoolId = policy.schoolId ?? ""
			groupId = policy.groupId ?? ""
			required = (policy.required ?? []).joined(separator: "\n")
			forbidden = (policy.forbidden ?? []).joined(separator: "\n")
			target = policy.targetEtapVersion ?? ""
			enabled = policy.enabled ?? true
		}
	}

	private func scopeOptions(_ data: SoftwareDetail?) -> [WebSelectOption] {
		var items: [WebSelectOption] = []
		if data?.canCreateGlobal == true {
			items.append(WebSelectOption(id: "global", label: "Tüm okullar"))
		}
		items.append(WebSelectOption(id: "school", label: "Okul"))
		if (data?.groups ?? []).isEmpty == false {
			items.append(WebSelectOption(id: "group", label: "Grup"))
		}
		return items
	}

	private func schoolOptions(_ data: SoftwareDetail?) -> [WebSelectOption] {
		var items = [WebSelectOption(id: "", label: "Seçin")]
		let schools = data?.schools ?? []
		items.append(contentsOf: schools.map { WebSelectOption(id: $0.id, label: $0.name) })
		return items
	}

	private func groupOptions(_ data: SoftwareDetail?) -> [WebSelectOption] {
		var items = [WebSelectOption(id: "", label: "Seçin")]
		let groups = data?.groups ?? []
		items.append(contentsOf: groups.map { group in
			WebSelectOption(id: group.id, label: group.schoolName.map { "\($0) · \(group.name)" } ?? group.name)
		})
		return items
	}

	private func words(_ text: String) -> [String] {
		text.split { $0.isWhitespace || $0 == "," }.map(String.init)
	}

	private func save() async {
		var body: [String: Any] = [
			"name": name,
			"scope": scope,
			"required": words(required),
			"forbidden": words(forbidden),
			"targetEtapVersion": target,
			"enabled": enabled
		]
		if scope == "school" { body["schoolId"] = schoolId }
		if scope == "group" { body["groupId"] = groupId }
		if await model.savePolicy(policy?.id, body) { dismiss() }
	}
}
