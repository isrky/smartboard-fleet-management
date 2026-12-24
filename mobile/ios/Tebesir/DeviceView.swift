import Charts
import SwiftUI

struct DeviceView: View {
	let deviceId: String
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var range = "6h"
	@State private var selectedTab = "overview"
	@State private var autoStartRemote = false
	@State private var autoStartTerminal = false

	@State private var draft: CommandDraft?
	@State private var result: CommandRow?
	@State private var renameOpen = false
	@State private var moveOpen = false
	@State private var groupsOpen = false
	@State private var notesOpen = false
	@State private var revokeOpen = false
	@State private var actionName = ""
	@State private var actionRoom = ""
	@State private var actionGroups: [String] = []
	@State private var actionNotes = ""
	@State private var shotWaiting = false
	@State private var shot: UIImage?
	/// Command the shown image belongs to, so a live refresh does not download it again.
	@State private var shotId: String?
	@State private var shotAt: String?
	@State private var shotProblem: String?
	@State private var zoomShot: UIImage?
	@State private var packageQuery = ""

	init(deviceId: String, initialTab: String = "overview", autoStart: Bool = false) {
		self.deviceId = deviceId
		_selectedTab = State(initialValue: initialTab)
		_autoStartRemote = State(initialValue: autoStart && initialTab == "remote")
		_autoStartTerminal = State(initialValue: autoStart && initialTab == "terminal")
	}

	var body: some View {
		let p = Palette.of(scheme)
		// Another board may still be loaded from the previous page.
		let detail = model.device?.device?.id == deviceId ? model.device : nil
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				if let detail, let d = detail.device {
					breadcrumb(d, p)
					header(d, detail, p)
					if let revoked = d.revokedAt {
						WebAlert(text: "Kayıt \(Format.dateTime(revoked)) tarihinde iptal edildi.", tone: p.error, icon: "shield.slash")
					}
					WebStatusStrip(cells: statusCells(d, detail, p))
					WebTabBar(items: tabItems(detail, d), selection: $selectedTab)
					tabContent(detail, d, p)
				} else if model.loading {
					LoadingBox()
				} else {
					WebLoadError(text: "Tahta yüklenemedi.") { await model.loadDevice(id: deviceId, range: range) }
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.task(id: "\(deviceId)-\(range)") { await model.loadDevice(id: deviceId, range: range) }
		.refreshable {
			await model.loadDevice(id: deviceId, range: range)
			await loadShot(force: true)
		}
		.liveScreen(.device)
		.task(id: detail?.latestScreenshot?.commandId) { await loadShot() }
		.sheet(item: $draft) { CommandSheet(draft: $0) }
		.sheet(item: $result) { CommandResultSheet(deviceId: deviceId, command: $0) }
		.sheet(isPresented: $renameOpen) {
			DeviceTextSheet(title: "Yeniden adlandır", label: "Tahta adı", text: $actionName) {
				await model.deviceAction(deviceId, ["action": "rename", "name": actionName], notice: "Tahtanın adı kaydedildi")
			}
		}
		.sheet(isPresented: $moveOpen) {
			DevicePickerSheet(
				title: "Sınıf değiştir",
				label: "Sınıf",
				hint: "Tahtayı fiziksel olarak taşıdıysanız burada da güncelleyin.",
				selection: $actionRoom,
				options: [("", "Sınıf atanmamış")] + (detail?.options?.rooms ?? []).map { ($0.id, roomLabel($0)) }
			) {
				await model.deviceAction(deviceId, ["action": "move", "roomId": actionRoom], notice: "Tahtanın sınıfı güncellendi")
			}
		}
		.sheet(isPresented: $groupsOpen) {
			DeviceMultiSheet(
				title: "Grup üyelikleri",
				hint: "Gruplar toplu işlerde ve güç planlarında kullanılır.",
				selection: $actionGroups,
				options: (detail?.options?.groups ?? []).map { ($0.id, $0.name) }
			) {
				await model.deviceAction(deviceId, ["action": "groups", "groupIds": actionGroups], notice: "Grup üyelikleri kaydedildi")
			}
		}
		.sheet(isPresented: $notesOpen) {
			DeviceTextSheet(
				title: "Notlar",
				label: "BT notları (yalnızca konsolda görünür)",
				text: $actionNotes,
				multiline: true,
				allowsEmpty: true
			) {
				await model.deviceAction(deviceId, ["action": "notes", "notes": actionNotes], notice: "Notlar kaydedildi")
			}
		}
		.sheet(isPresented: $revokeOpen) {
			let name = detail?.device?.displayName ?? ""
			DeviceTextSheet(
				title: "\(name) kaydı iptal edilsin mi?",
				label: "Onaylamak için tahtanın adını yazın: \(name)",
				text: $actionName,
				saveLabel: "Kaydı iptal et",
				notes: [
					"Ajanın bağlantısı hemen kesilir ve tekrar bağlanamaz.",
					"Kuyruktaki komutlar iptal edilir.",
					"Geçmiş kayıtlar (komutlar, olaylar) saklanır."
				]
			) {
				await model.deviceAction(deviceId, ["action": "revoke", "confirm": actionName], notice: "Tahtanın kaydı iptal edildi")
			}
		}
		.fullScreenCover(item: Binding(
			get: { zoomShot.map { ZoomImage(image: $0) } },
			set: { if $0 == nil { zoomShot = nil } }
		)) { item in
			ZStack(alignment: .topTrailing) {
				Color.black.ignoresSafeArea()
				Image(uiImage: item.image).resizable().scaledToFit()
				Button { zoomShot = nil } label: {
					Image(systemName: "xmark").foregroundStyle(.white).padding(12)
				}
			}
		}
	}

	// MARK: - Page chrome

	private func breadcrumb(_ d: DeviceFull, _ p: Palette) -> some View {
		ScrollView(.horizontal, showsIndicators: false) {
			HStack(spacing: 6) {
				Label("Tahtalar", systemImage: "display")
				crumbChevron(p)
				Text(d.schoolName ?? "")
				crumbChevron(p)
				Text(placeText(d).ifEmpty("Sınıf atanmamış"))
				crumbChevron(p)
				Text(d.displayName).foregroundStyle(p.baseContent)
			}
			.font(.system(size: 13))
			.foregroundStyle(p.baseContent.opacity(0.7))
			.lineLimit(1)
		}
	}

	private func crumbChevron(_ p: Palette) -> some View {
		Image(systemName: "chevron.right")
			.font(.system(size: 9, weight: .semibold))
			.foregroundStyle(p.baseContent.opacity(0.4))
	}

	private func header(_ d: DeviceFull, _ detail: DeviceDetail, _ p: Palette) -> some View {
		VStack(alignment: .leading, spacing: 3) {
			HStack(spacing: 6) {
				Text(d.displayName)
					.font(.system(size: 20, weight: .semibold))
					.foregroundStyle(p.baseContent)
					.lineLimit(1)
				if detail.can?.manage == true {
					Button {
						actionName = d.displayName
						renameOpen = true
					} label: {
						Image(systemName: "pencil")
							.font(.system(size: 13, weight: .medium))
							.foregroundStyle(p.baseContent.opacity(0.7))
							.padding(4)
					}
					.buttonStyle(.plain)
					.accessibilityLabel("Yeniden adlandır")
				}
				Spacer(minLength: 0)
			}
			Text("\(placeText(d).ifEmpty("Sınıf atanmamış")) · \(d.schoolName ?? "")")
				.font(.system(size: 14))
				.foregroundStyle(p.baseContent.opacity(0.7))
				.lineLimit(2)
		}
		.padding(.bottom, 8)
		.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
	}

	private func statusCells(_ d: DeviceFull, _ detail: DeviceDetail, _ p: Palette) -> [WebStatusCell] {
		let teacher = d.online ? (d.telemetry?.activeUser ?? "Oturum yok") : "Oturum yok"
		return [
			WebStatusCell(
				label: "Durum",
				value: d.online ? "Çevrimiçi" : "Çevrimdışı",
				tint: d.online ? p.success : p.error,
				dot: true
			),
			WebStatusCell(label: "Son görülme", value: Format.relative(d.lastSeenAt), mono: true),
			WebStatusCell(label: "Oturumdaki öğretmen", value: teacher, mono: true),
			WebStatusCell(label: "Açık uyarı", value: "\(detail.counts?.openAlerts ?? 0)", large: true),
			WebStatusCell(label: "Bekleyen komut", value: "\(detail.counts?.pendingCommands ?? 0)", large: true),
			WebStatusCell(label: "Güncelleme bekleyen", value: "\(d.upgradableCount ?? 0)", large: true)
		]
	}

	private func tabItems(_ detail: DeviceDetail, _ d: DeviceFull) -> [WebTabItem] {
		var items = [
			WebTabItem(id: "overview", label: "Genel bakış", icon: "square.grid.2x2"),
			WebTabItem(id: "software", label: "Yazılım", icon: "shippingbox"),
			WebTabItem(id: "commands", label: "Komutlar", icon: "clock.arrow.circlepath"),
			WebTabItem(id: "events", label: "Olaylar", icon: "waveform.path.ecg")
		]
		if detail.can?.remote == true, (d.capabilities ?? []).contains("vnc") {
			items.append(WebTabItem(id: "remote", label: "Uzak masaüstü", icon: "display"))
		}
		if detail.can?.terminal == true, (d.capabilities ?? []).contains("pty") {
			items.append(WebTabItem(id: "terminal", label: "Terminal", icon: "terminal"))
		}
		if detail.can?.manage == true {
			items.append(WebTabItem(id: "admin", label: "Yönetim", icon: "gearshape.2"))
		}
		return items
	}

	@ViewBuilder
	private func tabContent(_ detail: DeviceDetail, _ d: DeviceFull, _ p: Palette) -> some View {
		switch selectedTab {
		case "software": softwareTab(detail, p)
		case "commands": commandsTab(detail, p)
		case "events": eventsTab(detail, p)
		case "remote":
			NativeRemoteDesktopView(
				deviceId: deviceId,
				deviceName: d.displayName,
				online: d.online,
				hasVnc: (d.capabilities ?? []).contains("vnc"),
				canRemote: detail.can?.remote == true,
				displayServer: d.displayServer,
				autoStart: autoStartRemote
			)
		case "terminal":
			NativeTerminalView(
				deviceId: deviceId,
				deviceName: d.displayName,
				online: d.online,
				hasPty: (d.capabilities ?? []).contains("pty"),
				canTerminal: detail.can?.terminal == true,
				autoStart: autoStartTerminal
			)
		case "admin" where detail.can?.manage == true: adminContent(detail, d, p)
		default: overviewContent(detail, d, p)
		}
	}

	// MARK: - Overview tab

	@ViewBuilder
	private func overviewContent(_ detail: DeviceDetail, _ d: DeviceFull, _ p: Palette) -> some View {
		let t = d.telemetry
		let mem = percent(t?.memUsedMb, t?.memTotalMb) ?? t?.memPct
		let disk = percent(t?.diskUsedGb, t?.diskTotalGb) ?? t?.diskPct

		WebPanel {
			EqualGrid(columns: { $0 >= 680 ? 4 : 2 }) {
				gaugeCell(p) {
					WebGauge(
						label: "CPU",
						value: t?.cpuPct,
						detail: t?.load1.map { String(format: "load %.2f", locale: Locale(identifier: "tr_TR"), $0) },
						high: (t?.cpuPct ?? 0) > 90
					)
				}
				gaugeCell(p) {
					WebGauge(label: "Bellek", value: mem, detail: gbPair(t?.memUsedMb, t?.memTotalMb), high: (mem ?? 0) > 90)
				}
				gaugeCell(p) {
					WebGauge(label: "Disk", value: disk, detail: diskPair(t?.diskUsedGb, t?.diskTotalGb), high: (disk ?? 0) > 90)
				}
				gaugeCell(p) { WebGauge(label: "Sıcaklık", value: t?.tempC, unit: "°C", high: (t?.tempC ?? 0) > 80) }
			}
		}
		if !d.online {
			WebNotice(text: "Tahta çevrimdışı; değerler son bağlantıya ait (\(Format.relative(d.lastSeenAt))).")
		}

		alertsPanel(detail, p)
		WebColumns(weights: [3, 2], minWidth: 860) {
			chartsPanel(detail, p)
			if detail.can?.command == true { quickActions(d, p).webColumn(1) }
			screenshotPanel(detail, d, p).webColumn(1)
		}
		identityPanel(detail, d, p)
	}

	private func gaugeCell(_ p: Palette, @ViewBuilder gauge: () -> WebGauge) -> some View {
		gauge()
			.frame(maxWidth: .infinity, maxHeight: .infinity)
			.overlay(alignment: .trailing) { Rectangle().fill(p.base300).frame(width: 1) }
			.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
	}

	/// Same list and dialog as the web: every action is sent from the command dialog, so nothing
	/// reboots or locks a board on a single stray tap.
	private func quickActions(_ d: DeviceFull, _ p: Palette) -> some View {
		var kinds = [
			("message", "message"), ("lock_screen", "lock"), ("unlock_screen", "lock.open"),
			("touch_lock", "hand.raised.slash"), ("touch_unlock", "hand.tap"), ("set_volume", "speaker.wave.2")
		]
		if (d.capabilities ?? []).contains("brightness") { kinds.append(("set_brightness", "sun.max")) }
		kinds += [("push_file", "doc.badge.arrow.up"), ("play_video_url", "play.rectangle"), ("reboot", "arrow.clockwise"), ("shutdown", "power")]
		return WebSection(title: "Hızlı işlemler") {
			EqualGrid(spacing: 6, columns: { min(4, max(2, Int($0 / 160))) }) {
				ForEach(kinds, id: \.0) { kind, icon in
					quickAction(commandLabel(kind), icon, p) {
						draft = CommandDraft(
							kind: kind,
							deviceIds: [deviceId],
							percent: kind == "set_volume" ? d.telemetry?.volumePct : nil
						)
					}
				}
			}
			.padding(8)
			if !d.online {
				Text("Çevrimdışı tahtalar komutu yeniden bağlandıklarında alır (süre dolmadıysa).")
					.font(.system(size: 12))
					.foregroundStyle(p.baseContent.opacity(0.7))
					.frame(maxWidth: .infinity, alignment: .leading)
					.padding(.horizontal, 12)
					.padding(.vertical, 8)
					.overlay(alignment: .top) { Rectangle().fill(p.base300).frame(height: 1) }
			}
		}
	}

	@ViewBuilder
	private func alertsPanel(_ detail: DeviceDetail, _ p: Palette) -> some View {
		let open = (detail.alerts ?? []).filter { $0.status != "resolved" }
		if !open.isEmpty {
			WebSection(title: "Açık uyarılar") {
				ForEach(open) { alert in
					WebTableRow {
						WebBadge(text: severityLabel(alert.severity ?? "info"), tone: p.severity(alert.severity ?? "info"))
						VStack(alignment: .leading, spacing: 2) {
							Text(alert.message ?? "")
								.font(.system(size: 13))
								.foregroundStyle(p.baseContent)
								.fixedSize(horizontal: false, vertical: true)
							Text("\(alert.ruleName ?? "") · \(Format.relative(alert.openedAt))")
								.font(.system(size: 11))
								.foregroundStyle(p.baseContent.opacity(0.65))
						}
						Spacer(minLength: 0)
						if alert.status == "open" && detail.can?.ackAlerts == true {
							WebButton(label: "Onayla", icon: "checkmark") {
								Task { _ = await model.deviceAction(deviceId, ["action": "ack", "alertId": alert.id], notice: "Uyarı onaylandı") }
							}
						} else {
							WebBadge(text: alertStatusLabel(alert.status ?? ""))
						}
					}
				}
			}
		}
	}

	private func quickAction(_ label: String, _ icon: String, _ p: Palette, action: @escaping () -> Void) -> some View {
		Button(action: action) {
			HStack(spacing: 6) {
				Image(systemName: icon).font(.system(size: 13, weight: .medium))
				Text(label).font(.system(size: 13, weight: .medium)).lineLimit(1).minimumScaleFactor(0.75)
				Spacer(minLength: 0)
			}
			.padding(.horizontal, 10)
			.frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
			.foregroundStyle(p.baseContent)
			.background(p.base200)
			.clipShape(RoundedRectangle(cornerRadius: 6))
			.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
		}
		.buttonStyle(.plain)
	}

	private func chartsPanel(_ detail: DeviceDetail, _ p: Palette) -> some View {
		let points = detail.metrics ?? []
		return WebSection(
			title: "Kaynak kullanımı",
			trailing: AnyView(rangeButtons(p))
		) {
			if points.isEmpty {
				WebEmpty(text: "Bu aralıkta ölçüm yok. Tahta çevrimiçi olduğunda veriler birikir.")
			} else {
				HStack(spacing: 12) {
					legend("CPU", p.baseContent, p)
					legend("Bellek", p.primary, p)
					legend("Disk", p.secondary, p)
				}
				.padding(.horizontal, 12)
				.padding(.top, 8)
				MultiLineChart(
					series: [
						ChartSeries(name: "CPU", color: p.baseContent, points: points.map { ($0.ts, $0.cpuPct) }),
						ChartSeries(name: "Bellek", color: p.primary, points: points.map { ($0.ts, $0.memPct) }),
						ChartSeries(name: "Disk", color: p.secondary, points: points.map { ($0.ts, $0.diskPct) })
					],
					days: range == "7d"
				)
				.frame(height: 160)
				.padding(.horizontal, 8)
				.padding(.bottom, 4)

				MultiLineChart(
					series: [ChartSeries(name: "Sıcaklık", color: p.baseContent, points: points.map { ($0.ts, $0.tempC) })],
					days: range == "7d"
				)
				.frame(height: 140)
				.padding(.top, 8)
				.padding(.horizontal, 8)
				.padding(.top, 4)
				.overlay(alignment: .top) { Rectangle().fill(p.base300).frame(height: 1) }

				WebKVRows(rows: [
					("CPU", summary(points.compactMap(\.cpuPct), "%"), true),
					("Bellek", summary(points.compactMap(\.memPct), "%"), true),
					("Disk", summary(points.compactMap(\.diskPct), "%"), true),
					("Sıcaklık", summary(points.compactMap(\.tempC), "°C"), true)
				])
				.overlay(alignment: .top) { Rectangle().fill(p.base300).frame(height: 1) }
			}
		}
	}

	private func rangeButtons(_ p: Palette) -> some View {
		HStack(spacing: 0) {
			rangeButton("6 sa", "6h", p)
			rangeButton("24 sa", "24h", p)
			rangeButton("7 gün", "7d", p)
		}
		.clipShape(RoundedRectangle(cornerRadius: 6))
		.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
	}

	private func rangeButton(_ label: String, _ value: String, _ p: Palette) -> some View {
		Button {
			range = value
		} label: {
			Text(label)
				.font(.system(size: 11, weight: .medium, design: .monospaced))
				.padding(.horizontal, 8)
				.frame(height: 24)
				.foregroundStyle(range == value ? p.baseContent : p.baseContent.opacity(0.65))
				.background(range == value ? p.base300 : p.base100)
		}
		.buttonStyle(.plain)
	}

	private func legend(_ label: String, _ color: Color, _ p: Palette) -> some View {
		HStack(spacing: 4) {
			Circle().fill(color).frame(width: 7, height: 7)
			Text(label).font(.system(size: 12)).foregroundStyle(p.baseContent.opacity(0.75))
		}
	}

	private func summary(_ values: [Double], _ unit: String) -> String {
		let clean = values.filter { $0.isFinite }
		guard let highest = clean.max() else { return "—" }
		let average = clean.reduce(0, +) / Double(clean.count)
		return "ort. \(MetricChart.text(average, unit)) · en yüksek \(MetricChart.text(highest, unit))"
	}

	private func screenshotPanel(_ detail: DeviceDetail, _ d: DeviceFull, _ p: Palette) -> some View {
		let canShoot = detail.can?.command == true && (d.capabilities ?? []).contains("screenshot")
		let trailing: AnyView? = canShoot
			? AnyView(
				WebButton(label: "Şimdi al", icon: "camera", enabled: !shotWaiting) {
					Task { await takeShot() }
				}
			)
			: nil
		return WebSection(title: "Ekran görüntüsü", trailing: trailing) {
			VStack(spacing: 4) {
				// The board's 16:9 frame keeps its size, whatever is in it.
				Color.clear.aspectRatio(16 / 9, contentMode: .fit).overlay {
					if let shot {
						Button { zoomShot = shot } label: {
							Image(uiImage: shot)
								.resizable()
								.scaledToFit()
						}
						.buttonStyle(.plain)
					} else if shotWaiting {
						ProgressView()
					} else {
						VStack(spacing: 6) {
							Image(systemName: "photo").font(.system(size: 20)).foregroundStyle(p.baseContent.opacity(0.5))
							Text("Henüz ekran görüntüsü yok").font(.system(size: 12))
						}
					}
				}
				.foregroundStyle(p.baseContent.opacity(0.6))
				.background(p.base200)
				.clipShape(RoundedRectangle(cornerRadius: 4))
				.overlay(RoundedRectangle(cornerRadius: 4).stroke(p.baseContent.opacity(0.6), lineWidth: 2))

				Rectangle()
					.fill(p.baseContent.opacity(0.25))
					.frame(width: 120, height: 4)
					.clipShape(RoundedCornerShape(bottom: 4))
				if let note = shotNote {
					Text(note)
						.font(.system(size: 12))
						.foregroundStyle(p.baseContent.opacity(0.7))
						.frame(maxWidth: .infinity, alignment: .leading)
				}
			}
			.padding(8)
		}
	}

	private var shotNote: String? {
		if shotWaiting { return "Tahtadan görüntü bekleniyor…" }
		if let shotProblem { return "Görüntü alınamadı (\(shotProblem))" }
		return shot == nil ? nil : "Alındı: \(Format.relative(shotAt))"
	}

	private func takeShot() async {
		shotWaiting = true
		shotProblem = nil
		defer { shotWaiting = false }
		guard let id = await model.sendCommand(deviceIds: [deviceId], kind: "screenshot", notify: false)?.first else { return }
		guard let done = await model.waitForCommand(id, on: deviceId) else { return }
		showShot(done)
	}

	/// Shows the newest finished screenshot once; the page itself only carries its command id.
	private func loadShot(force: Bool = false) async {
		guard let latest = model.device?.latestScreenshot, model.device?.device?.id == deviceId,
			let id = latest.commandId, force || id != shotId, !shotWaiting
		else { return }
		if let row = try? await model.commandDetail(id, on: deviceId) { showShot(row) }
	}

	private func showShot(_ row: CommandRow) {
		switch row.status {
		case "succeeded":
			if let image = commandImage(row) {
				shot = image
				shotId = row.id
				shotAt = row.finishedAt
				shotProblem = nil
			} else {
				shotProblem = "sonuçta görüntü yok"
			}
		case "failed":
			shotProblem = row.result?.dictionary?["error"]?.string ?? "Başarısız"
		case "expired", "cancelled":
			shotProblem = commandStatusLabel(row.status ?? "")
		default:
			// Still waiting: an offline board delivers it when it reconnects.
			shotProblem = "tahta henüz yanıt vermedi"
		}
	}

	private func identityPanel(_ detail: DeviceDetail, _ d: DeviceFull, _ p: Palette) -> some View {
		let t = d.telemetry
		let hw = d.hardware
		let volume = t?.volumePct.map { "%\(Int($0))" } ?? "—"
		let rows: [(String, String, Bool)] = [
			("Hostname", d.hostname ?? "—", true),
			("Seri no", d.serial ?? "—", true),
			("IP adresi", d.lastIp ?? "—", true),
			("MAC adresleri", (d.macs ?? []).joined(separator: ", ").ifEmpty("—"), true),
			("Model", [hw?.vendor, hw?.model].compactMap { $0 }.joined(separator: " ").ifEmpty("—"), false),
			("İşlemci", [hw?.cpuModel, hw?.cpuCores.map { "\($0) çekirdek" }].compactMap { $0 }.joined(separator: " · ").ifEmpty("—"), false),
			("Bellek", hw?.memTotalMb.map { fmt($0 / 1024, 1) + " GB" } ?? "—", true),
			("Disk", diskText(t, hw), true),
			("Çözünürlük", hw?.resolution ?? "—", true),
			("İşletim sistemi", d.osPrettyName ?? "—", false),
			("ETAP sürümü", d.etapVersion ?? "—", true),
			("Çekirdek", d.kernel ?? "—", true),
			("Ajan sürümü", d.agentVersion ?? "—", true),
			("Görüntü sunucusu", d.displayServer ?? "—", true),
			("Yetenekler", (d.capabilities ?? []).joined(separator: ", ").ifEmpty("—"), true),
			("Çalışma süresi", d.online ? durationText(t?.uptimeSec) : "—", true),
			("Açılış", Format.dateTime(d.bootTime), true),
			("Oturumdaki öğretmen", d.online ? (t?.activeUser ?? "Oturum yok") : "—", true),
			("Ses düzeyi", volume, true),
			("Kayıt", Format.dateTime(d.enrolledAt), true),
			("Son görülme", "\(Format.relative(d.lastSeenAt)) · \(Format.dateTime(d.lastSeenAt))", true)
		]
		return WebSection(title: "Kimlik ve donanım") {
			WebKVRows(rows: rows)
			if let notes = d.notes, !notes.isEmpty {
				VStack(alignment: .leading, spacing: 3) {
					Text("Notlar").font(.system(size: 12)).foregroundStyle(p.baseContent.opacity(0.7))
					Text(notes).font(.system(size: 13)).foregroundStyle(p.baseContent)
						.fixedSize(horizontal: false, vertical: true)
				}
				.frame(maxWidth: .infinity, alignment: .leading)
				.padding(.horizontal, 12)
				.padding(.vertical, 8)
				.overlay(alignment: .top) { Rectangle().fill(p.base300).frame(height: 1) }
			}
		}
	}

	// MARK: - Other tabs

	@ViewBuilder
	private func softwareTab(_ detail: DeviceDetail, _ p: Palette) -> some View {
		let upgradable = detail.upgradable ?? []
		let canUpgrade = detail.can?.command == true && model.commandOptions?.kinds?.contains("apt_upgrade") == true
		WebSection(
			title: "Güncellenebilir paketler (\(upgradable.count))",
			trailing: canUpgrade && !upgradable.isEmpty
				? AnyView(
					WebButton(label: "Tümünü güncelle", icon: "arrow.down.circle") {
						draft = CommandDraft(kind: "apt_upgrade", deviceIds: [deviceId])
					}
				)
				: nil
		) {
			if upgradable.isEmpty {
				WebEmpty(text: "Tahta güncel; bekleyen paket yok.")
			} else {
				ForEach(Array(upgradable.enumerated()), id: \.element.id) { index, pkg in
					HStack(spacing: 8) {
						Text(pkg.name).font(.system(size: 13)).foregroundStyle(p.baseContent).lineLimit(1)
						Spacer(minLength: 8)
						Text("\(pkg.current ?? "") → \(pkg.candidate ?? "")")
							.font(.system(size: 11, design: .monospaced))
							.foregroundStyle(p.info)
					}
					.padding(.horizontal, 12)
					.padding(.vertical, 8)
					.overlay(alignment: .bottom) {
						if index < upgradable.count - 1 { Rectangle().fill(p.base300).frame(height: 1) }
					}
				}
			}
		}
		.task { if model.commandOptions == nil { await model.loadCommandOptions() } }
		let packages = detail.packages ?? []
		let needle = packageQuery.trimmingCharacters(in: .whitespaces).lowercased()
		let matching = needle.isEmpty ? packages : packages.filter { $0.name.lowercased().contains(needle) }
		let shown = Array(matching.prefix(200))
		WebSection(title: "Kurulu paketler (\(packages.count))") {
			if packages.isEmpty {
				WebEmpty(text: "Paket envanteri henüz gelmedi. Ajan bağlandığında gönderir.")
			} else {
				WebSearchField(text: $packageQuery, placeholder: "Paket ara", submitLabel: nil)
					.padding(12)
				if shown.isEmpty { WebEmpty(text: "“\(packageQuery)” ile eşleşen paket yok") }
				LazyVStack(spacing: 0) {
					ForEach(shown) { pkg in
						HStack(spacing: 8) {
							Text(pkg.name).font(.system(size: 12, design: .monospaced)).lineLimit(1)
							Spacer(minLength: 8)
							Text(pkg.version ?? "—").font(.system(size: 11, design: .monospaced)).foregroundStyle(p.baseContent.opacity(0.65))
						}
						.padding(.horizontal, 12)
						.padding(.vertical, 6)
						.overlay(alignment: .top) { Rectangle().fill(p.base300).frame(height: 1) }
					}
				}
				if matching.count > shown.count {
					WebNotice(text: "\(matching.count) sonuçtan ilk \(shown.count) tanesi gösteriliyor; aramayı daraltın.")
						.padding(12)
				}
			}
		}
	}

	@ViewBuilder
	private func commandsTab(_ detail: DeviceDetail, _ p: Palette) -> some View {
		let commands = detail.commands ?? []
		WebSection(
			title: "Komut geçmişi",
			trailing: detail.can?.command == true
				? AnyView(WebButton(label: "Komut gönder", icon: "paperplane") { draft = CommandDraft(deviceIds: [deviceId]) })
				: nil
		) {
			if commands.isEmpty {
				WebEmpty(text: "Bu tahtaya henüz komut gönderilmedi.")
			} else {
				ForEach(commands) { cmd in
					WebTableRow {
						Button { result = cmd } label: {
							HStack(spacing: 8) {
								VStack(alignment: .leading, spacing: 2) {
									Text(commandLabel(cmd.kind ?? ""))
										.font(.system(size: 13, weight: .medium))
										.foregroundStyle(p.baseContent)
									Text(Format.relative(cmd.createdAt))
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.6))
									if let error = cmd.error, !error.isEmpty {
										Text(error)
											.font(.system(size: 11))
											.foregroundStyle(p.error)
											.lineLimit(2)
									}
								}
								Spacer(minLength: 8)
								Text(statusText(cmd))
									.font(.system(size: 11))
									.foregroundStyle(cmd.status == "failed" ? p.error : p.baseContent.opacity(0.7))
							}
							.contentShape(Rectangle())
						}
						.buttonStyle(.plain)
						.accessibilityHint("Sonucu göster")
						if (cmd.status == "queued" || cmd.status == "sent") && detail.can?.command == true {
							WebIconButton(icon: "xmark", tone: .danger, label: "İptal et") {
								Task { _ = await model.deviceAction(deviceId, ["action": "cancel", "commandId": cmd.id], notice: "Komut iptal edildi") }
							}
						}
					}
				}
				WebNotice(text: "Son 100 komut gösteriliyor.").padding(12)
			}
		}
	}

	private func statusText(_ cmd: CommandRow) -> String {
		let label = commandStatusLabel(cmd.status ?? "")
		if cmd.status == "acked", let progress = cmd.progress { return "\(label) · %\(progress)" }
		return label
	}

	private func eventsTab(_ detail: DeviceDetail, _ p: Palette) -> some View {
		let events = detail.events ?? []
		return WebSection(title: "Olaylar") {
			if events.isEmpty {
				WebEmpty(text: "Olay kaydı yok.")
			} else {
				ForEach(Array(events.enumerated()), id: \.element.id) { index, event in
					HStack(spacing: 8) {
						VStack(alignment: .leading, spacing: 2) {
							Text(event.message ?? "").font(.system(size: 13)).foregroundStyle(p.baseContent)
							Text(event.kind ?? "").font(.system(size: 11)).foregroundStyle(p.baseContent.opacity(0.6))
						}
						Spacer(minLength: 8)
						Text(Format.shortDate(event.ts)).font(.system(size: 11)).foregroundStyle(p.baseContent.opacity(0.5))
					}
					.padding(.horizontal, 12)
					.padding(.vertical, 8)
					.overlay(alignment: .bottom) {
						if index < events.count - 1 { Rectangle().fill(p.base300).frame(height: 1) }
					}
				}
			}
		}
	}

	@ViewBuilder
	private func adminContent(_ detail: DeviceDetail, _ d: DeviceFull, _ p: Palette) -> some View {
		etaPanel(d.eta, p)
		WebSection(title: "Sınıf", trailing: AnyView(WebButton(label: "Sınıf değiştir", icon: "door.left.hand.open") {
			actionRoom = d.roomId ?? ""
			moveOpen = true
		})) {
			adminText(placeText(d).ifEmpty("Sınıf atanmamış"), p)
		}
		WebSection(title: "Grup üyelikleri", trailing: AnyView(WebButton(label: "Düzenle", icon: "person.3") {
			actionGroups = (detail.groups ?? []).map(\.id)
			groupsOpen = true
		})) {
			let names = (detail.groups ?? []).map(\.name)
			adminText(names.isEmpty ? "Bu tahta hiçbir grupta değil." : names.joined(separator: " · "), p)
		}
		WebSection(title: "Notlar", trailing: AnyView(WebButton(label: "Düzenle", icon: "note.text") {
			actionNotes = d.notes ?? ""
			notesOpen = true
		})) {
			adminText((d.notes ?? "").ifEmpty("Not yok."), p)
		}
		WebSection(title: "Tahtanın kaydını iptal et") {
			VStack(alignment: .leading, spacing: 8) {
				WebNotice(text: "Tahta ağ geçidinden koparılır ve anahtarı geçersiz olur. Yeniden kullanmak için tahta yeniden kaydedilmelidir.")
				WebButton(label: "Kaydı iptal et…", icon: "shield.slash", tone: .danger) {
					actionName = ""
					revokeOpen = true
				}
			}
			.padding(12)
		}
	}

	private func adminText(_ text: String, _ p: Palette) -> some View {
		Text(text)
			.font(.system(size: 13))
			.foregroundStyle(p.baseContent)
			.frame(maxWidth: .infinity, alignment: .leading)
			.padding(12)
	}

	private func etaPanel(_ eta: EtaView?, _ p: Palette) -> some View {
		WebSection(title: "ETA Kayıt") {
			VStack(alignment: .leading, spacing: 8) {
				if let eta {
					let checked = eta.checkedAt.map { Format.relative(Date(timeIntervalSince1970: $0 / 1000)) } ?? "—"
					if eta.registered != true {
						WebNotice(text: "Bu tahta ETA Kayıt'a kayıtlı değil (MAC \(eta.mac ?? "—")). · Sorgulandı \(checked)")
					} else {
						WebNotice(text: "Okul: \(eta.schoolName ?? "—") (\(eta.schoolCode ?? "—")) · \([eta.townName, eta.cityName].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " / "))")
						WebNotice(text: "Sınıf: \((eta.unitName ?? "").ifEmpty("—")) · Sorgulandı \(checked)")
						if eta.schoolMatches != true {
							WebAlert(
								text: "ETA Kayıt bu tahtayı farklı bir okulda gösteriyor (kurum kodu \(eta.schoolCode ?? "—")). Sınıf bilgisi uygulanmadı.",
								tone: p.warning
							)
						} else if eta.inRoom == true {
							WebNotice(text: "Tahtanın sınıfıyla aynı.")
						} else if eta.applicable == true {
							WebButton(label: "\(eta.unitName ?? "") sınıfına taşı", icon: "door.left.hand.open") {
								Task { _ = await model.deviceAction(deviceId, ["action": "applyEta"], notice: "Sınıf ETA Kayıt'tan ayarlandı") }
							}
							WebNotice(text: "Okulda bu adla bir sınıf yoksa oluşturulur.")
						}
					}
				} else {
					WebNotice(text: "Henüz ETA Kayıt bilgisi yok. Ajan MEB kaydını günde bir kez sorgular; ETA Kayıt kurulu olmayan veya kayda erişemeyen tahtalar bilgi göndermez.")
				}
			}
			.padding(12)
		}
	}

	private func roomLabel(_ room: RoomRow) -> String {
		[room.block, room.floor.map { "Kat \($0)" }, room.name]
			.compactMap { $0 }
			.filter { !$0.isEmpty }
			.joined(separator: " · ")
	}

	// MARK: - Formatting helpers

	private func placeText(_ d: DeviceFull) -> String {
		[d.block, d.floor.map { "Kat \($0)" }, d.roomName]
			.compactMap { $0 }
			.filter { !$0.isEmpty }
			.joined(separator: " · ")
	}

	private func percent(_ used: Double?, _ total: Double?) -> Double? {
		guard let used, let total, total > 0 else { return nil }
		return min(100, max(0, used / total * 100))
	}

	private func gbPair(_ used: Double?, _ total: Double?, suffix: String = " GB") -> String? {
		guard let used, let total else { return nil }
		return "\(fmt(used / 1024, 1)) / \(fmt(total / 1024, 1))\(suffix)"
	}

	private func diskPair(_ used: Double?, _ total: Double?) -> String? {
		guard let used, let total else { return nil }
		return "\(fmt(used, 0)) / \(fmt(total, 0)) GB"
	}

	private func diskText(_ t: Telemetry?, _ hw: Hardware?) -> String {
		if let used = t?.diskUsedGb, let total = t?.diskTotalGb {
			return "\(fmt(used, 0)) / \(fmt(total, 0)) GB"
		}
		if let total = hw?.diskTotalGb { return "\(fmt(total, 0)) GB" }
		return "—"
	}

	private func durationText(_ sec: Double?) -> String {
		guard let sec, sec > 0 else { return "—" }
		let s = Int(sec)
		let days = s / 86_400
		let hours = (s % 86_400) / 3600
		let minutes = (s % 3600) / 60
		if days > 0 { return "\(days) gün \(hours) sa" }
		if hours > 0 { return "\(hours) sa \(minutes) dk" }
		return "\(minutes) dk"
	}

	private func fmt(_ value: Double, _ decimals: Int) -> String {
		String(format: "%.\(decimals)f", locale: Locale(identifier: "tr_TR"), value)
	}
}

private struct ZoomImage: Identifiable {
	let id = UUID()
	let image: UIImage
}

private struct ChartSeries {
	let name: String
	let color: Color
	let points: [(ts: String, value: Double?)]
}

/// Lines over time on a 0–100 scale. A missing sample breaks the line instead of dropping to zero.
private struct MultiLineChart: View {
	let series: [ChartSeries]
	/// Label the time axis with days instead of hours.
	var days = false
	@Environment(\.colorScheme) private var scheme

	private struct Sample: Identifiable {
		let id: String
		let name: String
		let segment: String
		let date: Date
		let value: Double
	}

	private var samples: [Sample] {
		series.flatMap { line in
			var segment = 0
			return line.points.enumerated().compactMap { index, point -> Sample? in
				guard let value = point.value, let date = Format.date(point.ts) else {
					segment += 1
					return nil
				}
				return Sample(id: "\(line.name)-\(index)", name: line.name, segment: "\(line.name)-\(segment)", date: date, value: value)
			}
		}
	}

	var body: some View {
		let p = Palette.of(scheme)
		Chart(samples) { sample in
			LineMark(
				x: .value("Zaman", sample.date),
				y: .value("Değer", sample.value),
				series: .value("Bölüm", sample.segment)
			)
			.foregroundStyle(by: .value("Seri", sample.name))
			.lineStyle(StrokeStyle(lineWidth: 1.5))
		}
		.chartForegroundStyleScale(domain: series.map(\.name), range: series.map(\.color))
		.chartLegend(.hidden)
		.chartYScale(domain: 0...100)
		.chartXAxis {
			AxisMarks(preset: .aligned, values: .automatic(desiredCount: 4)) { _ in
				AxisValueLabel(format: days ? .dateTime.day().month(.abbreviated) : .dateTime.hour().minute())
					.font(.system(size: 9))
					.foregroundStyle(p.baseContent.opacity(0.55))
			}
		}
		.chartYAxis {
			AxisMarks(position: .leading, values: [0, 25, 50, 75, 100]) { _ in
				AxisGridLine().foregroundStyle(p.base300)
				AxisValueLabel().font(.system(size: 9)).foregroundStyle(p.baseContent.opacity(0.55))
			}
		}
		.environment(\.locale, Locale(identifier: "tr_TR"))
	}
}

private extension String {
	func ifEmpty(_ fallback: String) -> String { isEmpty ? fallback : self }
}

// MARK: - Sheets

/// The sheets stay open when saving fails, so what was typed is not lost.
private struct DeviceTextSheet: View {
	@Environment(\.dismiss) private var dismiss
	let title: String
	let label: String
	@Binding var text: String
	var multiline = false
	var allowsEmpty = false
	var saveLabel = "Kaydet"
	var notes: [String] = []
	let onSave: () async -> Bool

	var body: some View {
		WebSheet(
			title: title,
			saveLabel: saveLabel,
			saveEnabled: allowsEmpty || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
			onCancel: { dismiss() },
			onSave: { if await onSave() { dismiss() } }
		) {
			ForEach(notes, id: \.self) { WebNotice(text: "• \($0)") }
			WebField(label) {
				if multiline {
					TextField("", text: $text, axis: .vertical).lineLimit(4...10).webTextArea()
				} else {
					TextField("", text: $text).autocorrectionDisabled().webInput()
				}
			}
		}
	}
}

private struct DevicePickerSheet: View {
	@Environment(\.dismiss) private var dismiss
	let title: String
	let label: String
	let hint: String
	@Binding var selection: String
	let options: [(String, String)]
	let onSave: () async -> Bool

	var body: some View {
		WebSheet(title: title, onCancel: { dismiss() }, onSave: { if await onSave() { dismiss() } }) {
			WebField(label) {
				WebSelect(options: options.map { WebSelectOption(id: $0.0, label: $0.1) }, selection: $selection, label: label)
			}
			WebNotice(text: hint)
		}
	}
}

private struct DeviceMultiSheet: View {
	@Environment(\.dismiss) private var dismiss
	let title: String
	let hint: String
	@Binding var selection: [String]
	let options: [(String, String)]
	let onSave: () async -> Bool

	var body: some View {
		WebSheet(
			title: title,
			saveEnabled: !options.isEmpty,
			onCancel: { dismiss() },
			onSave: { if await onSave() { dismiss() } }
		) {
			if options.isEmpty { WebNotice(text: "Bu okul için tanımlı grup yok.") }
			ForEach(options, id: \.0) { id, name in
				WebToggle(
					label: name,
					checked: Binding(
						get: { selection.contains(id) },
						set: { on in
							selection.removeAll { $0 == id }
							if on { selection.append(id) }
						}
					)
				)
			}
			WebNotice(text: hint)
		}
	}
}
