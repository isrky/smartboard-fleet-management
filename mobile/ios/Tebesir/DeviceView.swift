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

	@State private var messageOpen = false
	@State private var messageTitle = "Duyuru"
	@State private var messageBody = ""
	@State private var renameOpen = false
	@State private var moveOpen = false
	@State private var groupsOpen = false
	@State private var notesOpen = false
	@State private var revokeOpen = false
	@State private var etaOpen = false
	@State private var percentOpen = false
	@State private var percentKind = "set_volume"
	@State private var percentValue = 50.0
	@State private var actionName = ""
	@State private var actionRoom = ""
	@State private var actionGroups: [String] = []
	@State private var actionNotes = ""
	@State private var shotWaiting = false
	@State private var zoomShot: UIImage?

	init(deviceId: String, initialTab: String = "overview", autoStart: Bool = false) {
		self.deviceId = deviceId
		_selectedTab = State(initialValue: initialTab)
		_autoStartRemote = State(initialValue: autoStart && initialTab == "remote")
		_autoStartTerminal = State(initialValue: autoStart && initialTab == "terminal")
	}

	var body: some View {
		let p = Palette.of(scheme)
		let detail = model.device
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				if let detail, let d = detail.device {
					breadcrumb(d, p)
					header(d, detail, p)
					WebStatusStrip(cells: statusCells(d, detail, p))
					WebTabBar(items: tabItems(detail, d), selection: $selectedTab)
					tabContent(detail, d, p)
				} else if model.loading {
					LoadingBox()
				} else {
					EmptyBox(text: "Tahta yüklenemedi.")
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.task(id: "\(deviceId)-\(range)") { await model.loadDevice(id: deviceId, range: range) }
		.sheet(isPresented: $messageOpen) {
			NavigationStack {
				Form {
					TextField("Başlık", text: $messageTitle)
					TextField("Mesaj", text: $messageBody, axis: .vertical)
						.lineLimit(3...6)
				}
				.navigationTitle("Ekrana mesaj")
				.navigationBarTitleDisplayMode(.inline)
				.toolbar {
					ToolbarItem(placement: .cancellationAction) {
						Button("Vazgeç") { messageOpen = false }
					}
					ToolbarItem(placement: .confirmationAction) {
						Button("Gönder") {
							Task {
								await model.sendCommand(
									deviceId: deviceId,
									kind: "message",
									args: [
										"title": .string(messageTitle),
										"body": .string(messageBody),
										"style": .string("toast"),
										"durationSec": .number(10)
									]
								)
							}
							messageOpen = false
						}
						.disabled(messageBody.isEmpty)
					}
				}
			}
		}
		.sheet(isPresented: $percentOpen) {
			NavigationStack {
				Form {
					Slider(value: $percentValue, in: 0...100, step: 1)
					Text("Yüzde: \(Int(percentValue))%")
						.font(.system(.body, design: .monospaced))
				}
				.navigationTitle(percentKind == "set_volume" ? "Ses düzeyi" : "Parlaklık")
				.navigationBarTitleDisplayMode(.inline)
				.toolbar {
					ToolbarItem(placement: .cancellationAction) { Button("Vazgeç") { percentOpen = false } }
					ToolbarItem(placement: .confirmationAction) {
						Button("Gönder") {
							Task {
								await model.sendCommand(
									deviceId: deviceId,
									kind: percentKind,
									args: ["pct": .number(percentValue)]
								)
							}
							percentOpen = false
						}
					}
				}
			}
		}
		.sheet(isPresented: $renameOpen) { DeviceTextSheet(title: "Yeniden adlandır", label: "Tahta adı", text: $actionName) {
			Task { await model.deviceAction(deviceId, ["action": "rename", "name": actionName]); renameOpen = false }
		} }
		.sheet(isPresented: $moveOpen) { DevicePickerSheet(title: "Odaya taşı", label: "Oda", selection: $actionRoom, options: [("", "Oda seçme")] + (detail?.options?.rooms ?? []).map { ($0.id, [$0.block, $0.name].compactMap { $0 }.joined(separator: " · ")) }) {
			Task { await model.deviceAction(deviceId, ["action": "move", "roomId": actionRoom]); moveOpen = false }
		} }
		.sheet(isPresented: $groupsOpen) { DeviceMultiSheet(title: "Gruplar", label: "Tahta grupları", selection: $actionGroups, options: (detail?.options?.groups ?? []).map { ($0.id, $0.name) }) {
			Task { await model.deviceAction(deviceId, ["action": "groups", "groupIds": actionGroups]); groupsOpen = false }
		} }
		.sheet(isPresented: $notesOpen) { DeviceTextSheet(title: "Tahta notları", label: "Not", text: $actionNotes, multiline: true) {
			Task { await model.deviceAction(deviceId, ["action": "notes", "notes": actionNotes]); notesOpen = false }
		} }
		.sheet(isPresented: $revokeOpen) { DeviceTextSheet(title: "Tahtayı kaldır", label: "Onay için tahtanın adını yazın", text: $actionName, destructive: true) {
			Task { await model.deviceAction(deviceId, ["action": "revoke", "confirm": actionName]); revokeOpen = false }
		} }
		.confirmationDialog("ETA kaydından odaya taşı", isPresented: $etaOpen, titleVisibility: .visible) {
			Button("Uygula") { Task { await model.deviceAction(deviceId, ["action": "applyEta"]) } }
			Button("Vazgeç", role: .cancel) {}
		} message: {
			Text("ETA Kayıt bilgisindeki sınıf adıyla eşleşen oda bulunur, yoksa oluşturulur.")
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
				Text(placeText(d))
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
			Text("\(placeText(d)) · \(d.schoolName ?? "")")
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
			if detail.can?.remote == true, (d.capabilities ?? []).contains("vnc") {
				NativeRemoteDesktopView(
					deviceId: deviceId,
					deviceName: d.displayName,
					online: d.online,
					hasVnc: true,
					canRemote: true,
					displayServer: d.displayServer,
					autoStart: autoStartRemote
				)
			} else {
				WebAlert(text: "Uzak masaüstü yetkiniz yok.", tone: p.error, icon: "shield.slash")
			}
		case "terminal":
			if detail.can?.terminal == true, (d.capabilities ?? []).contains("pty") {
				NativeTerminalView(
					deviceId: deviceId,
					deviceName: d.displayName,
					online: d.online,
					hasPty: true,
					canTerminal: true,
					autoStart: autoStartTerminal
				)
			} else {
				WebAlert(text: "Terminali yalnızca süper yöneticiler açabilir.", tone: p.error, icon: "shield.slash")
			}
		case "admin": adminContent(detail, d, p)
		default: overviewContent(detail, d, p)
		}
	}

	// MARK: - Overview tab

	@ViewBuilder
	private func overviewContent(_ detail: DeviceDetail, _ d: DeviceFull, _ p: Palette) -> some View {
		let t = d.telemetry
		let mem = percent(t?.memUsedMb, t?.memTotalMb) ?? t?.memPct
		let disk = percent(t?.diskUsedGb, t?.diskTotalGb) ?? t?.diskPct
		let cpuHigh = (t?.cpuPct ?? 0) > 90
		let memHigh = (mem ?? 0) > 90
		let diskHigh = (disk ?? 0) > 90
		let tempHigh = (t?.tempC ?? 0) > 80

		WebPanel {
			HStack(spacing: 0) {
				WebGauge(
					label: "CPU",
					value: t?.cpuPct,
					detail: t?.load1.map { String(format: "load %.2f", $0) },
					high: cpuHigh
				)
				.frame(maxWidth: .infinity)
				Rectangle().fill(p.base300).frame(width: 1)
				WebGauge(
					label: "Bellek",
					value: mem,
					detail: gbPair(t?.memUsedMb, t?.memTotalMb),
					high: memHigh
				)
				.frame(maxWidth: .infinity)
			}
			.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }
			HStack(spacing: 0) {
				WebGauge(
					label: "Disk",
					value: disk,
					detail: diskPair(t?.diskUsedGb, t?.diskTotalGb),
					high: diskHigh
				)
				.frame(maxWidth: .infinity)
				Rectangle().fill(p.base300).frame(width: 1)
				WebGauge(label: "Sıcaklık", value: t?.tempC, unit: "°C", high: tempHigh)
					.frame(maxWidth: .infinity)
			}
		}
		if !d.online {
			WebNotice(text: "Tahta çevrimdışı; değerler son bağlantıya ait (\(Format.relative(d.lastSeenAt))).")
		}

		chartsPanel(detail, p)

		WebSection(title: "Hızlı işlemler") {
			LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
				quickAction("Ekrana mesaj", "message", p) { messageOpen = true }
				quickAction("Ekranı kilitle", "lock", p) {
					Task { await model.sendCommand(deviceId: deviceId, kind: "lock_screen") }
				}
				quickAction("Ekran kilidini aç", "lock.open", p) {
					Task { await model.sendCommand(deviceId: deviceId, kind: "unlock_screen") }
				}
				quickAction("Dokunmatiği kilitle", "hand.tap", p) {
					Task { await model.sendCommand(deviceId: deviceId, kind: "touch_lock") }
				}
				quickAction("Dokunmatik kilidini aç", "hand.tap", p) {
					Task { await model.sendCommand(deviceId: deviceId, kind: "touch_unlock") }
				}
				quickAction("Ses düzeyi", "speaker.wave.2", p) {
					percentKind = "set_volume"
					percentValue = Double(t?.volumePct ?? 50)
					percentOpen = true
				}
				if (d.capabilities ?? []).contains("brightness") {
					quickAction("Parlaklık", "sun.max", p) {
						percentKind = "set_brightness"
						percentValue = 70
						percentOpen = true
					}
				}
				quickAction("Yeniden başlat", "arrow.clockwise", p) {
					Task { await model.sendCommand(deviceId: deviceId, kind: "reboot") }
				}
				quickAction("Kapat", "power", p) {
					Task { await model.sendCommand(deviceId: deviceId, kind: "shutdown") }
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

		screenshotPanel(detail, d, p)
		identityPanel(detail, d, p)
	}

	private func quickAction(_ label: String, _ icon: String, _ p: Palette, action: @escaping () -> Void) -> some View {
		Button(action: action) {
			HStack(spacing: 6) {
				Image(systemName: icon).font(.system(size: 13, weight: .medium))
				Text(label).font(.system(size: 13, weight: .medium)).lineLimit(1)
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
						ChartSeries(name: "CPU", color: p.baseContent, points: points.enumerated().map { (Double($0.offset), $0.element.cpuPct ?? 0) }),
						ChartSeries(name: "Bellek", color: p.primary, points: points.enumerated().map { (Double($0.offset), $0.element.memPct ?? 0) }),
						ChartSeries(name: "Disk", color: p.secondary, points: points.enumerated().map { (Double($0.offset), $0.element.diskPct ?? 0) })
					],
					yMax: 100
				)
				.frame(height: 150)
				.padding(.horizontal, 8)
				.padding(.bottom, 4)

				MultiLineChart(
					series: [ChartSeries(name: "Sıcaklık", color: p.baseContent, points: points.enumerated().map { (Double($0.offset), $0.element.tempC ?? 0) })],
					yMax: 100
				)
				.frame(height: 130)
				.padding(.horizontal, 8)
				.padding(.top, 4)
				.overlay(alignment: .top) { Rectangle().fill(p.base300).frame(height: 1) }

				LazyVGrid(columns: [GridItem(.flexible(), spacing: 0), GridItem(.flexible(), spacing: 0)], spacing: 0) {
					summaryCell("CPU", points.map { $0.cpuPct ?? 0 }, "%", p)
					summaryCell("Bellek", points.map { $0.memPct ?? 0 }, "%", p)
					summaryCell("Disk", points.map { $0.diskPct ?? 0 }, "%", p)
					summaryCell("Sıcaklık", points.map { $0.tempC ?? 0 }, "°C", p)
				}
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

	private func summaryCell(_ label: String, _ values: [Double], _ unit: String, _ p: Palette) -> some View {
		let clean = values.filter { $0.isFinite }
		let avg = clean.isEmpty ? nil : clean.reduce(0, +) / Double(clean.count)
		let maxValue = clean.max()
		return VStack(alignment: .leading, spacing: 2) {
			Text(label).font(.system(size: 12)).foregroundStyle(p.baseContent.opacity(0.7))
			Text(
				avg == nil
					? "—"
					: "ort. \(fmt(avg!, 1))\(unit) · en yüksek \(fmt(maxValue ?? 0, 1))\(unit)"
			)
			.font(.system(size: 12, design: .monospaced))
			.foregroundStyle(p.baseContent)
			.lineLimit(1)
		}
		.frame(maxWidth: .infinity, alignment: .leading)
		.padding(.horizontal, 12)
		.padding(.vertical, 6)
	}

	private func screenshotPanel(_ detail: DeviceDetail, _ d: DeviceFull, _ p: Palette) -> some View {
		let canShoot = detail.can?.command == true && (d.capabilities ?? []).contains("screenshot")
		let image = detail.latestScreenshot.flatMap { shot -> UIImage? in
			guard let base64 = shot.pngBase64, let data = Data(base64Encoded: base64) else { return nil }
			return UIImage(data: data)
		}
		let trailing: AnyView? = canShoot
			? AnyView(
				WebButton(label: "Şimdi al", icon: "camera", enabled: !shotWaiting) {
					shotWaiting = true
					Task {
						await model.sendCommand(deviceId: deviceId, kind: "screenshot")
						try? await Task.sleep(for: .seconds(4))
						await model.loadDevice(id: deviceId, range: range)
						shotWaiting = false
					}
				}
			)
			: nil
		return WebSection(title: "Ekran görüntüsü", trailing: trailing) {
			VStack(spacing: 4) {
				Group {
					if let image {
						Button { zoomShot = image } label: {
							Image(uiImage: image)
								.resizable()
								.scaledToFit()
						}
						.buttonStyle(.plain)
					} else if shotWaiting {
						VStack(spacing: 6) {
							ProgressView()
							Text("Tahtadan görüntü bekleniyor…").font(.system(size: 12))
						}
					} else {
						VStack(spacing: 6) {
							Image(systemName: "photo").font(.system(size: 20)).foregroundStyle(p.baseContent.opacity(0.5))
							Text("Henüz ekran görüntüsü yok").font(.system(size: 12))
						}
					}
				}
				.frame(maxWidth: .infinity)
				.aspectRatio(16 / 9, contentMode: .fit)
				.foregroundStyle(p.baseContent.opacity(0.6))
				.background(p.base200)
				.clipShape(RoundedRectangle(cornerRadius: 4))
				.overlay(RoundedRectangle(cornerRadius: 4).stroke(p.baseContent.opacity(0.6), lineWidth: 2))

				Rectangle()
					.fill(p.baseContent.opacity(0.25))
					.frame(width: 120, height: 4)
					.clipShape(RoundedCornerShape(bottom: 4))
				if shotWaiting {
					Text("Tahtadan görüntü bekleniyor…")
						.font(.system(size: 12))
						.foregroundStyle(p.baseContent.opacity(0.7))
						.frame(maxWidth: .infinity, alignment: .leading)
				}
			}
			.padding(8)
		}
	}

	private func identityPanel(_ detail: DeviceDetail, _ d: DeviceFull, _ p: Palette) -> some View {
		let t = d.telemetry
		let hw = d.hardware
		let ups = t?.volumePct.map { "\(Int($0))%" } ?? "—"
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
			("Ses düzeyi", ups, true),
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
		WebSection(title: "Yükseltilebilir (\(upgradable.count))") {
			if upgradable.isEmpty {
				WebEmpty(text: "Bekleyen güncelleme yok.")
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
		let packages = detail.packages ?? []
		WebSection(title: "Kurulu paketler (\(packages.count))") {
			ForEach(Array(packages.prefix(200).enumerated()), id: \.element.id) { index, pkg in
				HStack(spacing: 8) {
					Text(pkg.name).font(.system(size: 12, design: .monospaced)).lineLimit(1)
					Spacer(minLength: 8)
					Text(pkg.version ?? "—").font(.system(size: 11, design: .monospaced)).foregroundStyle(p.baseContent.opacity(0.65))
				}
				.padding(.horizontal, 12)
				.padding(.vertical, 6)
				.overlay(alignment: .bottom) {
					if index < min(packages.count, 200) - 1 { Rectangle().fill(p.base300).frame(height: 1) }
				}
			}
		}
	}

	@ViewBuilder
	private func commandsTab(_ detail: DeviceDetail, _ p: Palette) -> some View {
		let commands = detail.commands ?? []
		WebSection(title: "Komut geçmişi") {
			if commands.isEmpty {
				WebEmpty(text: "Henüz komut gönderilmedi.")
			} else {
				ForEach(Array(commands.enumerated()), id: \.element.id) { index, cmd in
					HStack(spacing: 8) {
						VStack(alignment: .leading, spacing: 2) {
							Text(commandLabel(cmd.kind ?? ""))
								.font(.system(size: 13, weight: .medium))
								.foregroundStyle(p.baseContent)
							Text(Format.relative(cmd.createdAt))
								.font(.system(size: 11))
								.foregroundStyle(p.baseContent.opacity(0.6))
						}
						Spacer(minLength: 8)
						Text(commandStatusLabel(cmd.status ?? ""))
							.font(.system(size: 11))
							.foregroundStyle(cmd.status == "failed" ? p.error : p.baseContent.opacity(0.7))
						if (cmd.status == "queued" || cmd.status == "sent") && detail.can?.command == true {
							Button {
								Task { await model.deviceAction(deviceId, ["action": "cancel", "commandId": cmd.id]) }
							} label: {
								Image(systemName: "xmark.circle").foregroundStyle(p.warning)
							}
							.buttonStyle(.plain)
						}
					}
					.padding(.horizontal, 12)
					.padding(.vertical, 8)
					.overlay(alignment: .bottom) {
						if index < commands.count - 1 { Rectangle().fill(p.base300).frame(height: 1) }
					}
				}
			}
		}
	}

	@ViewBuilder
	private func eventsTab(_ detail: DeviceDetail, _ p: Palette) -> some View {
		let events = detail.events ?? []
		WebSection(title: "Olaylar") {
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
		WebSection(title: "Tahta yönetimi") {
			VStack(spacing: 6) {
				WebButton(label: "Yeniden adlandır", icon: "pencil") {
					actionName = d.displayName
					renameOpen = true
				}
				WebButton(label: "Odaya taşı", icon: "door.left.hand.open") {
					actionRoom = d.roomId ?? ""
					moveOpen = true
				}
				WebButton(label: "Gruplar", icon: "person.3") {
					actionGroups = (detail.groups ?? []).map(\.id)
					groupsOpen = true
				}
				WebButton(label: "Notlar", icon: "note.text") {
					actionNotes = d.notes ?? ""
					notesOpen = true
				}
				WebButton(label: "ETA kaydından odaya taşı", icon: "arrow.triangle.2.circlepath") {
					etaOpen = true
				}
				WebButton(label: "Tahtayı kaldır", icon: "trash", tone: .danger) {
					actionName = ""
					revokeOpen = true
				}
			}
			.padding(10)
		}
		if let groups = detail.groups, !groups.isEmpty {
			WebSection(title: "Gruplar") {
				Text(groups.map(\.name).joined(separator: " · "))
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent)
					.frame(maxWidth: .infinity, alignment: .leading)
					.padding(12)
			}
		}
		if let notes = d.notes, !notes.isEmpty {
			WebSection(title: "Tahta notları") {
				Text(notes)
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent)
					.frame(maxWidth: .infinity, alignment: .leading)
					.padding(12)
			}
		}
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
		String(format: "%.\(decimals)f", value)
	}
}

private struct ZoomImage: Identifiable {
	let id = UUID()
	let image: UIImage
}

private struct ChartSeries {
	let name: String
	let color: Color
	let points: [(Double, Double)]
}

private struct MultiLineChart: View {
	let series: [ChartSeries]
	let yMax: Double
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		Chart {
			ForEach(Array(series.enumerated()), id: \.offset) { _, line in
				ForEach(Array(line.points.enumerated()), id: \.offset) { _, point in
					LineMark(
						x: .value("Index", point.0),
						y: .value("Value", point.1)
					)
					.foregroundStyle(by: .value("Seri", line.name))
					.lineStyle(StrokeStyle(lineWidth: 1.5))
				}
			}
		}
		.chartForegroundStyleScale(
			domain: series.map(\.name),
			range: series.map(\.color)
		)
		.chartLegend(.hidden)
		.chartYScale(domain: 0...max(yMax, 1))
		.chartXAxis(.hidden)
		.chartYAxis {
			AxisMarks(position: .leading, values: [0, yMax / 4, yMax / 2, yMax * 0.75, yMax]) { _ in
				AxisGridLine().foregroundStyle(p.base300)
				AxisValueLabel().font(.system(size: 9)).foregroundStyle(p.baseContent.opacity(0.55))
			}
		}
	}
}

private extension String {
	func ifEmpty(_ fallback: String) -> String { isEmpty ? fallback : self }
}

// MARK: - Sheets

private struct DeviceTextSheet: View {
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let title: String
	let label: String
	@Binding var text: String
	var multiline = false
	var destructive = false
	let onSave: () -> Void

	var body: some View {
		let p = Palette.of(scheme)
		NavigationStack {
			Form {
				if multiline {
					TextField(label, text: $text, axis: .vertical).lineLimit(4...8)
				} else {
					TextField(label, text: $text)
				}
			}
			.scrollContentBackground(.hidden)
			.background(p.base100)
			.navigationTitle(title)
			.navigationBarTitleDisplayMode(.inline)
			.toolbar {
				ToolbarItem(placement: .cancellationAction) { Button("Vazgeç") { dismiss() } }
				ToolbarItem(placement: .confirmationAction) {
					Button(destructive ? "Kaldır" : "Kaydet") {
						onSave()
						dismiss()
					}
					.foregroundStyle(destructive ? p.error : p.primary)
					.disabled(text.isEmpty)
				}
			}
		}
	}
}

private struct DevicePickerSheet: View {
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let title: String
	let label: String
	@Binding var selection: String
	let options: [(String, String)]
	let onSave: () -> Void

	var body: some View {
		let p = Palette.of(scheme)
		NavigationStack {
			Form {
				Picker(label, selection: $selection) {
					ForEach(options, id: \.0) { Text($0.1).tag($0.0) }
				}
			}
			.scrollContentBackground(.hidden)
			.background(p.base100)
			.navigationTitle(title)
			.navigationBarTitleDisplayMode(.inline)
			.toolbar {
				ToolbarItem(placement: .cancellationAction) { Button("Vazgeç") { dismiss() } }
				ToolbarItem(placement: .confirmationAction) {
					Button("Kaydet") {
						onSave()
						dismiss()
					}
				}
			}
		}
	}
}

private struct DeviceMultiSheet: View {
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme
	let title: String
	let label: String
	@Binding var selection: [String]
	let options: [(String, String)]
	let onSave: () -> Void

	var body: some View {
		let p = Palette.of(scheme)
		NavigationStack {
			Form {
				Section(label) {
					ForEach(options, id: \.0) { id, name in
						Button {
							if selection.contains(id) { selection.removeAll { $0 == id } }
							else { selection.append(id) }
						} label: {
							HStack {
								Text(name).foregroundStyle(p.baseContent)
								Spacer()
								if selection.contains(id) { Image(systemName: "checkmark").foregroundStyle(p.primary) }
							}
						}
					}
				}
			}
			.scrollContentBackground(.hidden)
			.background(p.base100)
			.navigationTitle(title)
			.navigationBarTitleDisplayMode(.inline)
			.toolbar {
				ToolbarItem(placement: .cancellationAction) { Button("Vazgeç") { dismiss() } }
				ToolbarItem(placement: .confirmationAction) {
					Button("Kaydet") {
						onSave()
						dismiss()
					}
				}
			}
		}
	}
}
