import SwiftUI

struct SchoolsAdminView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var query = ""
	@State private var newSchool = false
	@State private var editSchool: SchoolRow?

	var body: some View {
		let p = Palette.of(scheme)
		let all = model.schools?.schools ?? []
		let q = query.trimmingCharacters(in: .whitespaces)
		let rows = q.isEmpty ? all : all.filter { school in
			let needle = q.lowercased()
			return school.name.lowercased().contains(needle)
				|| (school.code ?? "").lowercased().contains(needle)
				|| (school.city ?? "").lowercased().contains(needle)
				|| (school.district ?? "").lowercased().contains(needle)
		}
		let totals = (
			rooms: all.reduce(0) { $0 + ($1.rooms?.count ?? 0) },
			boards: all.reduce(0) { $0 + ($1.devices ?? 0) },
			online: all.reduce(0) { $0 + ($1.online ?? 0) }
		)

		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Okullar ve sınıflar",
					subtitle: "Kapsamınızdaki okullar, sınıfları ve tahtaları",
					trailing: model.schools?.canCreate == true
						? AnyView(WebButton(label: "Okul ekle", icon: "plus", tone: .primary) { newSchool = true })
						: nil
				)

				WebStatusStrip(cells: [
					WebStatusCell(label: "Okul", value: "\(all.count)", large: true),
					WebStatusCell(label: "Sınıf", value: "\(totals.rooms)", large: true),
					WebStatusCell(label: "Tahta", value: "\(totals.boards)", large: true),
					WebStatusCell(label: "Çevrimiçi", value: "\(totals.online)", large: true, tint: p.success),
					WebStatusCell(label: "Çevrimdışı", value: "\(max(0, totals.boards - totals.online))", large: true, tint: p.error)
				])

				VStack(alignment: .leading, spacing: 8) {
					HStack(alignment: .firstTextBaseline, spacing: 6) {
						Text("Okullar")
							.font(.system(size: 14, weight: .semibold))
							.foregroundStyle(p.baseContent)
						Text(q.isEmpty ? "\(rows.count) okul" : "\(all.count) okuldan \(rows.count) tanesi")
							.font(.system(size: 12, design: .monospaced))
							.foregroundStyle(p.baseContent.opacity(0.6))
					}
					FlowRow(spacing: 8) {
						WebSearchField(
							text: $query,
							placeholder: "Okul adı, MEB kodu, il veya ilçe",
							submitLabel: nil
						)
						.frame(width: 300)
						if !q.isEmpty {
							WebButton(label: "Filtreleri temizle", icon: "xmark", tone: .ghost) { query = "" }
						}
					}
				}

				if model.schools == nil {
					if model.loading {
						LoadingBox()
					} else {
						WebLoadError(text: "Okullar yüklenemedi.") { await model.loadSchools() }
					}
				} else if rows.isEmpty {
					emptyState(q, p)
				} else {
					WebPanel {
						ForEach(rows) { school in
							WebTableRow {
								VStack(alignment: .leading, spacing: 3) {
									HStack(spacing: 6) {
										NavigationLink { SchoolDetailView(schoolId: school.id) } label: {
											Text(school.name)
												.font(.system(size: 13, weight: .medium))
												.foregroundStyle(p.baseContent)
												.lineLimit(1)
										}
										.buttonStyle(.plain)
										if (school.devices ?? 0) > 0 {
											WebBadge(text: "\(school.online ?? 0)/\(school.devices ?? 0)", tone: p.success, mono: true)
										}
									}
									HStack(spacing: 6) {
										Text(school.code.map { "MEB \($0)" } ?? "MEB kodu yok")
											.font(.system(size: 11, design: .monospaced))
										Text("·")
										Text("\((school.rooms?.count ?? 0)) sınıf")
											.font(.system(size: 11, design: .monospaced))
										Text("·")
										Text(place(school))
											.font(.system(size: 11))
											.lineLimit(1)
									}
									.foregroundStyle(p.baseContent.opacity(0.65))
									if let contact = school.contactName, !contact.isEmpty {
										HStack(spacing: 4) {
											Image(systemName: "phone").font(.system(size: 10))
											Text(contact).font(.system(size: 11))
											if let phone = school.contactPhone, !phone.isEmpty {
												Text(phone).font(.system(size: 11, design: .monospaced))
											}
										}
										.foregroundStyle(p.baseContent.opacity(0.6))
									}
								}
								Spacer(minLength: 0)
								HStack(spacing: 6) {
									NavigationLink { SchoolDetailView(schoolId: school.id) } label: {
										Text("Binayı aç")
											.font(.system(size: 11, weight: .medium))
											.foregroundStyle(p.baseContent)
											.padding(.horizontal, 8)
											.frame(height: 26)
											.background(p.base200)
											.clipShape(RoundedRectangle(cornerRadius: 6))
											.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
									}
									.buttonStyle(.plain)
									if model.me?.can("manage_school") == true {
										WebIconButton(icon: "pencil", label: "\(school.name) bilgilerini düzenle") {
											editSchool = school
										}
									}
								}
							}
						}
					}
					WebNotice(text: "Tahta sayıları iptal edilmemiş kayıtları gösterir; çevrimiçi durumu canlı güncellenir.")
						.padding(.horizontal, 4)
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.refreshable { await model.loadSchools() }
		.task { await model.loadSchools() }
		.sheet(isPresented: $newSchool) { SchoolSheet(school: nil) }
		.sheet(item: $editSchool) { school in SchoolSheet(school: school) }
	}

	private func place(_ school: SchoolRow) -> String {
		[school.district, school.city].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " / ")
	}

	private func emptyState(_ q: String, _ p: Palette) -> some View {
		VStack(alignment: .leading, spacing: 8) {
			if q.isEmpty {
				Text("Henüz okul yok")
					.font(.system(size: 14, weight: .semibold))
					.foregroundStyle(p.baseContent)
				Text(model.schools?.canCreate == true
					? "İlk okulu ekleyin; ardından sınıfları tanımlayıp tahtaları kaydedebilirsiniz."
					: "Kapsamınıza atanmış okul bulunmuyor. İl/ilçe BT yöneticinizden okul yetkisi isteyin.")
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent.opacity(0.7))
				if model.schools?.canCreate == true {
					WebButton(label: "Okul ekle", icon: "plus", tone: .primary) { newSchool = true }
				}
			} else {
				Text("“\(q)” ile eşleşen okul yok")
					.font(.system(size: 14, weight: .semibold))
					.foregroundStyle(p.baseContent)
				Text("Okul adının bir kısmını, 6 haneli MEB kurum kodunu ya da il/ilçe adını deneyin.")
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent.opacity(0.7))
				WebButton(label: "Filtreleri temizle", icon: "xmark", tone: .normal) { query = "" }
			}
		}
		.frame(maxWidth: .infinity, alignment: .leading)
		.padding(16)
		.background(p.base100)
		.clipShape(RoundedRectangle(cornerRadius: 8))
		.overlay(RoundedRectangle(cornerRadius: 8).stroke(p.base300, style: StrokeStyle(lineWidth: 1, dash: [4])))
	}
}

struct SchoolDetailView: View {
	let schoolId: String
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var editSchool = false
	@State private var roomSheet: RoomSheetItem?
	@State private var groupSheet: GroupSheetItem?
	@State private var deleteRoom: RoomRow?
	@State private var deleteGroup: SchoolGroup?
	@State private var assignOpen = false
	@State private var deleteSchool: SchoolRow?
	@Environment(\.dismiss) private var dismiss

	var body: some View {
		let p = Palette.of(scheme)
		let detail = model.schoolDetail?.school?.id == schoolId ? model.schoolDetail : nil
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				if let detail, let school = detail.school {
					let boards = detail.boards ?? []
					WebPageHeader(
						title: school.name,
						subtitle: place(school),
						trailing: detail.canManage == true
							? AnyView(WebButton(label: "Düzenle", icon: "pencil", tone: .normal) { editSchool = true })
							: nil
					)
					WebStatusStrip(cells: [
						WebStatusCell(label: "Tahta", value: "\(boards.count)", large: true),
						WebStatusCell(label: "Çevrimiçi", value: "\(boards.filter(\.online).count)", large: true, tint: p.success),
						WebStatusCell(label: "Sınıf", value: "\((detail.rooms ?? []).count)", large: true),
						WebStatusCell(label: "Grup", value: "\((detail.groups ?? []).count)", large: true)
					])

					WebColumns(weights: [2, 1], minWidth: 760) {
						WebSection(title: "Okul bilgileri") {
							WebKVRows(rows: [
								("Kurum kodu", school.code ?? "—", true),
								("İlçe / İl", place(school), false),
								("Adres", school.address ?? "—", false),
								("İletişim", contact(school), false)
							])
						}
						.webColumn(1)

						WebSection(
							title: "Sınıflar",
							trailing: detail.canManage == true
								? AnyView(WebButton(label: "Sınıf ekle", icon: "plus", tone: .ghost) {
									roomSheet = RoomSheetItem(room: nil)
								})
								: nil
						) {
							if (detail.rooms ?? []).isEmpty {
								WebEmpty(text: "Bu okulda henüz sınıf yok.")
							} else {
								ForEach(detail.rooms ?? []) { room in
									WebTableRow {
										VStack(alignment: .leading, spacing: 2) {
											Text(room.name)
												.font(.system(size: 13, weight: .medium))
												.foregroundStyle(p.baseContent)
											Text([room.block, room.floor.map { "\($0). kat" }].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ") + " · \(boards.filter { $0.roomId == room.id }.count) tahta")
												.font(.system(size: 11))
												.foregroundStyle(p.baseContent.opacity(0.65))
										}
										Spacer(minLength: 0)
										if detail.canManage == true {
											WebIconButton(icon: "pencil", label: "Sınıfı düzenle") { roomSheet = RoomSheetItem(room: room) }
											WebIconButton(icon: "trash", tone: .danger, label: "Sınıfı sil") { deleteRoom = room }
										}
									}
								}
							}
						}

						WebSection(
							title: "Tahta grupları",
							trailing: detail.canManage == true
								? AnyView(WebButton(label: "Grup", icon: "plus", tone: .ghost) {
									groupSheet = GroupSheetItem(group: nil)
								})
								: nil
						) {
							if (detail.groups ?? []).isEmpty {
								WebEmpty(text: "Henüz grup yok. Gruplar; komut, yazılım politikası ve güç takvimi hedefi olarak kullanılır (ör. “Laboratuvarlar”, “Sınav salonları”).")
							} else {
								ForEach(detail.groups ?? []) { group in
									WebTableRow {
										HStack(spacing: 6) {
											if let color = group.color, !color.isEmpty {
												Circle().fill(p.group(color)).frame(width: 8, height: 8)
											}
											Text(group.name)
												.font(.system(size: 13, weight: .medium))
												.foregroundStyle(p.baseContent)
											Text("\((group.members ?? []).count) tahta")
												.font(.system(size: 11, design: .monospaced))
												.foregroundStyle(p.baseContent.opacity(0.65))
										}
										Spacer(minLength: 0)
										if detail.canManage == true {
											WebIconButton(icon: "pencil", label: "Adı ve rengi düzenle") { groupSheet = GroupSheetItem(group: group) }
											WebIconButton(icon: "trash", tone: .danger, label: "Grubu sil") { deleteGroup = group }
										}
									}
								}
							}
						}
						.webColumn(1)

						WebSection(
							title: "Bina görünümü",
							trailing: detail.canManage == true
								? AnyView(WebButton(label: "Tahta ata / taşı", icon: "arrow.right.arrow.left", tone: .ghost) {
									assignOpen = true
								})
								: nil
						) {
							if boards.isEmpty {
								WebEmpty(text: "Bu okulda kayıtlı tahta yok.")
							} else {
								ForEach(boards) { board in
									NavigationLink { DeviceView(deviceId: board.id) } label: {
										WebTableRow {
											Circle().fill(board.online ? p.success : p.error).frame(width: 7, height: 7)
											VStack(alignment: .leading, spacing: 2) {
												Text(board.name ?? "—")
													.font(.system(size: 13, weight: .medium))
													.foregroundStyle(p.baseContent)
												Text([board.roomName, board.hostname, board.etapVersion.map { "ETAP \($0)" }].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
													.font(.system(size: 11))
													.foregroundStyle(p.baseContent.opacity(0.65))
													.lineLimit(1)
											}
											Spacer(minLength: 0)
										}
									}
									.buttonStyle(.plain)
								}
							}
						}

						if detail.canDelete == true {
							WebSection(title: "Okulu sil") {
								VStack(alignment: .leading, spacing: 8) {
									WebNotice(text: boards.isEmpty
										? "Okul; sınıfları, grupları ve kendine ait kurallarıyla birlikte kalıcı olarak silinir."
										: "Kayıtlı tahtası olan okul silinemez. Önce tahtaları başka bir okula taşıyın ya da kayıtlarını silin.")
									WebButton(label: "Okulu sil", icon: "trash", tone: .danger, enabled: boards.isEmpty) { deleteSchool = school }
								}
								.padding(12)
							}
							.webColumn(1)
						}
					}
				} else if model.loading {
					LoadingBox()
				} else {
					WebLoadError(text: "Okul yüklenemedi.") { await model.loadSchool(schoolId) }
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.refreshable { await model.loadSchool(schoolId) }
		.task { await model.loadSchool(schoolId) }
		.sheet(isPresented: $editSchool) {
			if let school = model.schoolDetail?.school { SchoolSheet(school: school) }
		}
		.sheet(item: $roomSheet) { item in
			RoomSheet(schoolId: schoolId, room: item.room)
		}
		.sheet(item: $groupSheet) { item in
			GroupSheet(schoolId: schoolId, group: item.group, detail: model.schoolDetail)
		}
		.sheet(isPresented: $assignOpen) {
			AssignSheet(schoolId: schoolId, detail: model.schoolDetail)
		}
		.confirmDelete(
			$deleteRoom,
			title: { "\($0.name) sınıfını sil" },
			message: { _ in "Sınıftaki tahtalar silinmez, “Sınıfa atanmamış tahtalar” bölümüne taşınır." }
		) { await model.deleteRoom(schoolId, $0.id) }
		.confirmDelete(
			$deleteGroup,
			title: { "\($0.name) grubunu sil" },
			message: { _ in "Grup ve bu gruba bağlı politika ile güç takvimleri silinir. Tahtalar silinmez; yalnızca gruptan çıkar." }
		) { await model.deleteGroup(schoolId, $0.id) }
		.confirmDelete(
			$deleteSchool,
			title: { "\($0.name) silinsin mi?" },
			message: { _ in "Okul; sınıfları, grupları ve kendine ait kurallarıyla birlikte kalıcı olarak silinir. Bu işlem geri alınamaz." }
		) { if await model.deleteSchool($0.id) { dismiss() } }
	}

	private func place(_ school: SchoolRow) -> String {
		[school.district, school.city].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " / ")
	}
}

private func contact(_ school: SchoolRow) -> String {
	let parts = [school.contactName, school.contactPhone].compactMap { $0 }.filter { !$0.isEmpty }
	return parts.isEmpty ? "—" : parts.joined(separator: " · ")
}

private struct RoomSheetItem: Identifiable {
	let id = UUID()
	let room: RoomRow?
}

private struct GroupSheetItem: Identifiable {
	let id = UUID()
	let group: SchoolGroup?
}

private struct SchoolSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let school: SchoolRow?
	@State private var name = ""
	@State private var code = ""
	@State private var city = ""
	@State private var district = ""
	@State private var address = ""
	@State private var contactName = ""
	@State private var contactPhone = ""

	var body: some View {
		WebSheet(
			title: school == nil ? "Yeni okul" : "\(school?.name ?? "") bilgileri",
			subtitle: school == nil ? "Okulu ekledikten sonra sınıfları tanımlayın ve tahta kayıt anahtarı oluşturun." : nil,
			saveLabel: school == nil ? "Okulu ekle" : "Kaydet",
			saveEnabled: !name.trimmingCharacters(in: .whitespaces).isEmpty,
			onCancel: { dismiss() },
			onSave: { await save() }
		) {
			Text("Kurum")
				.font(.system(size: 14, weight: .semibold))
				.foregroundStyle(Palette.of(scheme).baseContent)
			WebField("Okul adı") { TextField("Atatürk Anadolu Lisesi", text: $name).webInput() }
			WebField("MEB kurum kodu") { TextField("6–8 hane", text: $code).webInput(mono: true).keyboardType(.numberPad) }
			Text("Konum")
				.font(.system(size: 14, weight: .semibold))
				.foregroundStyle(Palette.of(scheme).baseContent)
				.padding(.top, 4)
			WebField("İl") { TextField("", text: $city).webInput() }
			WebField("İlçe") { TextField("", text: $district).webInput() }
			WebField("Adres") {
				TextField("", text: $address, axis: .vertical)
					.lineLimit(2...4)
					.webTextArea()
			}
			Text("Okuldaki iletişim kişisi")
				.font(.system(size: 14, weight: .semibold))
				.foregroundStyle(Palette.of(scheme).baseContent)
				.padding(.top, 4)
			WebField("İletişim kişisi") { TextField("Müdür yardımcısı / BT sorumlusu", text: $contactName).webInput() }
			WebField("Telefon") { TextField("", text: $contactPhone).webInput(mono: true).keyboardType(.phonePad) }
		}
		.onAppear {
			guard let school else { return }
			name = school.name
			code = school.code ?? ""
			city = school.city ?? ""
			district = school.district ?? ""
			address = school.address ?? ""
			contactName = school.contactName ?? ""
			contactPhone = school.contactPhone ?? ""
		}
	}

	private func save() async {
		let id = await model.saveSchool(school?.id, [
			"name": name,
			"code": code,
			"city": city,
			"district": district,
			"address": address,
			"contactName": contactName,
			"contactPhone": contactPhone
		])
		if id != nil { dismiss() }
	}
}

private struct RoomSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let schoolId: String
	let room: RoomRow?
	@State private var name = ""
	@State private var block = ""
	@State private var floor = ""

	var body: some View {
		WebSheet(
			title: room == nil ? "Yeni sınıf" : "\(room?.name ?? "") sınıfını düzenle",
			subtitle: "Tahtalar konsolda bu sınıf adıyla görünür (ör. 9-A, Fizik Lab).",
			saveLabel: room == nil ? "Sınıfı ekle" : "Kaydet",
			saveEnabled: !name.trimmingCharacters(in: .whitespaces).isEmpty && floorValid,
			onCancel: { dismiss() },
			onSave: { await save() }
		) {
			WebField("Sınıf adı") { TextField("9-A", text: $name).webInput() }
			WebField("Blok") { TextField("", text: $block).webInput() }
			if !floorValid {
				WebAlert(text: "Kat bir tam sayı olmalı (zemin 0, bodrum −1).", tone: Palette.of(scheme).error, icon: "xmark.circle")
			}
			WebField("Kat") { TextField("Zemin 0", text: $floor).webInput(mono: true).keyboardType(.numbersAndPunctuation) }
		}
		.onAppear {
			name = room?.name ?? ""
			block = room?.block ?? ""
			floor = room?.floor.map(String.init) ?? ""
		}
	}

	private var floorText: String { floor.trimmingCharacters(in: .whitespaces) }
	private var floorValid: Bool { floorText.isEmpty || Int(floorText).map((-99...99).contains) == true }

	private func save() async {
		let floorValue: Any = Int(floorText).map { $0 as Any } ?? NSNull()
		let ok = await model.saveRoom(schoolId, room?.id, [
			"name": name,
			"block": block,
			"floor": floorValue
		])
		if ok { dismiss() }
	}
}

private struct GroupSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let schoolId: String
	let group: SchoolGroup?
	let detail: SchoolDetail?
	@State private var name = ""
	@State private var color = ""
	@State private var members: [String] = []

	var body: some View {
		WebSheet(
			title: group == nil ? "Yeni tahta grubu" : "\(group?.name ?? "") grubunu düzenle",
			subtitle: "Grup yalnızca bu okulun tahtalarını içerir.",
			saveLabel: group == nil ? "Grubu oluştur" : "Kaydet",
			saveEnabled: !name.trimmingCharacters(in: .whitespaces).isEmpty,
			onCancel: { dismiss() },
			onSave: { await save() }
		) {
			WebField("Grup adı") { TextField("Laboratuvarlar", text: $name).webInput() }
			WebField("Renk") {
				HStack(spacing: 10) {
					ForEach(groupColors, id: \.id) { item in
						Button { color = item.id } label: {
							Circle()
								.fill(Palette.of(scheme).group(item.id))
								.frame(width: 24, height: 24)
								.overlay(Circle().stroke(Palette.of(scheme).baseContent, lineWidth: color == item.id ? 2 : 0).padding(-3))
						}
						.buttonStyle(.plain)
						.accessibilityLabel(item.label)
						.accessibilityAddTraits(color == item.id ? .isSelected : [])
					}
				}
				.padding(.vertical, 4)
			}
			Text("Gruba eklenecek tahtalar")
				.font(.system(size: 14, weight: .semibold))
				.foregroundStyle(Palette.of(scheme).baseContent)
				.padding(.top, 4)
			ForEach(detail?.boards ?? []) { board in
				WebToggle(
					label: board.name ?? "—",
					checked: Binding(
						get: { members.contains(board.id) },
						set: { value in
							if value { members.append(board.id) }
							else { members.removeAll { $0 == board.id } }
						}
					)
				)
			}
		}
		.onAppear {
			name = group?.name ?? ""
			color = group?.color ?? "primary"
			members = group?.members ?? []
		}
	}

	private func save() async {
		let ok = await model.saveGroup(schoolId, group?.id, [
			"name": name,
			"color": color,
			"deviceIds": members
		])
		if ok { dismiss() }
	}
}

private struct AssignSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let schoolId: String
	let detail: SchoolDetail?
	@State private var roomId = ""
	@State private var selected: [String] = []

	var body: some View {
		WebSheet(
			title: "Tahtaları sınıfa ata",
			subtitle: "Seçtiğiniz tahtalar hedef sınıfa taşınır. Tahta adı ve ayarları değişmez.",
			saveLabel: selected.isEmpty ? "Ata" : "\(selected.count) tahtayı taşı",
			saveEnabled: !selected.isEmpty,
			onCancel: { dismiss() },
			onSave: { await save() }
		) {
			WebField("Hedef sınıf") {
				WebSelect(
					options: [WebSelectOption(id: "", label: "— Sınıftan çıkar (atanmamış)")]
						+ (detail?.rooms ?? []).map { WebSelectOption(id: $0.id, label: $0.name) },
					selection: $roomId,
					label: "Hedef sınıf"
				)
			}
			Text("Tahtalar")
				.font(.system(size: 14, weight: .semibold))
				.foregroundStyle(Palette.of(scheme).baseContent)
				.padding(.top, 4)
			ForEach(detail?.boards ?? []) { board in
				WebToggle(
					label: board.name ?? "—",
					checked: Binding(
						get: { selected.contains(board.id) },
						set: { value in
							if value { selected.append(board.id) }
							else { selected.removeAll { $0 == board.id } }
						}
					)
				)
			}
		}
	}

	private func save() async {
		if await model.assignBoards(schoolId, ["roomId": roomId, "deviceIds": selected]) { dismiss() }
	}
}
