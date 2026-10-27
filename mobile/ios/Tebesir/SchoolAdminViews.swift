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
					trailing: model.me?.can("manage_users") == true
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

				if rows.isEmpty {
					emptyState(q, p)
				} else if model.loading && all.isEmpty {
					LoadingBox()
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
		.refreshable { await model.loadMore() }
		.task { if model.schools == nil { await model.loadMore() } }
		.sheet(isPresented: $newSchool) { SchoolSheet(school: nil).environment(model) }
		.sheet(item: $editSchool) { school in SchoolSheet(school: school).environment(model) }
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
				Text(model.me?.can("manage_users") == true
					? "İlk okulu ekleyin; ardından sınıfları tanımlayıp tahtaları kaydedebilirsiniz."
					: "Kapsamınıza atanmış okul bulunmuyor. İl/ilçe BT yöneticinizden okul yetkisi isteyin.")
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent.opacity(0.7))
				if model.me?.can("manage_users") == true {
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

					WebSection(title: "Okul bilgileri") {
						WebKVRows(rows: [
							("Kurum kodu", school.code ?? "—", true),
							("İlçe / İl", place(school), false),
							("Adres", school.address ?? "—", false),
							("İletişim", [school.contactName, school.contactPhone].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "), false)
						])
					}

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
											Circle().fill(Color(hexString: color) ?? p.primary).frame(width: 8, height: 8)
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
				} else if model.loading {
					LoadingBox()
				} else {
					WebEmpty(text: "Okul yüklenemedi.")
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.task { await model.loadSchool(schoolId) }
		.sheet(isPresented: $editSchool) {
			if let school = model.schoolDetail?.school { SchoolSheet(school: school).environment(model) }
		}
		.sheet(item: $roomSheet) { item in
			RoomSheet(schoolId: schoolId, room: item.room).environment(model)
		}
		.sheet(item: $groupSheet) { item in
			GroupSheet(schoolId: schoolId, group: item.group, detail: model.schoolDetail).environment(model)
		}
		.sheet(isPresented: $assignOpen) {
			AssignSheet(schoolId: schoolId, detail: model.schoolDetail).environment(model)
		}
		.confirmationDialog(
			"Sınıfı sil",
			isPresented: Binding(get: { deleteRoom != nil }, set: { if !$0 { deleteRoom = nil } }),
			titleVisibility: .visible
		) {
			Button("Sil", role: .destructive) {
				if let deleteRoom { Task { await model.deleteRoom(schoolId, deleteRoom.id) } }
				deleteRoom = nil
			}
			Button("Vazgeç", role: .cancel) { deleteRoom = nil }
		} message: {
			Text("Sınıftaki tahtalar silinmez, “Sınıfa atanmamış tahtalar” bölümüne taşınır.")
		}
		.confirmationDialog(
			"Grubu sil",
			isPresented: Binding(get: { deleteGroup != nil }, set: { if !$0 { deleteGroup = nil } }),
			titleVisibility: .visible
		) {
			Button("Sil", role: .destructive) {
				if let deleteGroup { Task { await model.deleteGroup(schoolId, deleteGroup.id) } }
				deleteGroup = nil
			}
			Button("Vazgeç", role: .cancel) { deleteGroup = nil }
		} message: {
			Text("Grup ve bu gruba bağlı politika ile güç takvimleri silinir. Tahtalar silinmez; yalnızca gruptan çıkar.")
		}
	}

	private func place(_ school: SchoolRow) -> String {
		[school.district, school.city].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " / ")
	}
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
			saveEnabled: !name.isEmpty,
			onCancel: { dismiss() },
			onSave: { save() }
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
					.padding(8)
					.frame(maxWidth: .infinity, alignment: .leading)
					.background(Palette.of(scheme).base100)
					.clipShape(RoundedRectangle(cornerRadius: 6))
					.overlay(RoundedRectangle(cornerRadius: 6).stroke(Palette.of(scheme).base300, lineWidth: 1))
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

	private func save() {
		Task {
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
			saveEnabled: !name.isEmpty,
			onCancel: { dismiss() },
			onSave: { save() }
		) {
			WebField("Sınıf adı") { TextField("9-A", text: $name).webInput() }
			WebField("Blok") { TextField("", text: $block).webInput() }
			WebField("Kat") { TextField("Zemin 0", text: $floor).webInput(mono: true).keyboardType(.numberPad) }
		}
		.onAppear {
			name = room?.name ?? ""
			block = room?.block ?? ""
			floor = room?.floor.map(String.init) ?? ""
		}
	}

	private func save() {
		let floorValue: Any = floor.isEmpty ? NSNull() : (Int(floor) ?? 0)
		Task {
			let ok = await model.saveRoom(schoolId, room?.id, [
				"name": name,
				"block": block,
				"floor": floorValue
			])
			if ok { dismiss() }
		}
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
			saveEnabled: !name.isEmpty,
			onCancel: { dismiss() },
			onSave: { save() }
		) {
			WebField("Grup adı") { TextField("Laboratuvarlar", text: $name).webInput() }
			WebField("Renk") { TextField("#19604E", text: $color).webInput(mono: true) }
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
			color = group?.color ?? ""
			members = group?.members ?? []
		}
	}

	private func save() {
		Task {
			let ok = await model.saveGroup(schoolId, group?.id, [
				"name": name,
				"color": color,
				"deviceIds": members
			])
			if ok { dismiss() }
		}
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
			onSave: { save() }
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

	private func save() {
		Task {
			await model.assignBoards(schoolId, ["roomId": roomId, "deviceIds": selected])
			dismiss()
		}
	}
}

extension Color {
	init?(hexString: String) {
		var value = hexString.trimmingCharacters(in: .whitespacesAndNewlines)
		if value.hasPrefix("#") { value.removeFirst() }
		guard value.count == 6, let number = UInt32(value, radix: 16) else { return nil }
		self.init(hex: number)
	}
}
