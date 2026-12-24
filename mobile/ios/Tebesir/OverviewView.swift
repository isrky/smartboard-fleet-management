import SwiftUI

struct MainTabView: View {
	@Binding var section: AppSection
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		TabView(selection: tab) {
			NavigationStack { OverviewView() }
				.tabItem { Label("Genel bakış", systemImage: "gauge") }
				.tag(AppSection.overview)

			NavigationStack { BoardsView() }
				.tabItem { Label("Tahtalar", systemImage: "rectangle.on.rectangle") }
				.tag(AppSection.boards)

			NavigationStack { AlertsAdminView() }
				.tabItem { Label("Uyarılar", systemImage: "bell") }
				.badge(model.overview?.counts?.openAlerts ?? 0)
				.tag(AppSection.alerts)

			NavigationStack { AutomationAdminView() }
				.tabItem { Label("Otomasyonlar", systemImage: "arrow.triangle.2.circlepath") }
				.tag(AppSection.automation)

			NavigationStack { MoreView() }
				.tabItem { Label("Daha fazla", systemImage: "ellipsis.circle") }
				.tag(AppSection.settings)
		}
		.tint(p.primary)
	}

	/// The pages without a tab of their own are under "Daha fazla".
	private var tab: Binding<AppSection> {
		Binding(
			get: { [.overview, .boards, .alerts, .automation].contains(section) ? section : .settings },
			set: { section = $0 }
		)
	}
}

struct OverviewView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		let o = model.overview
		ScrollView {
			VStack(alignment: .leading, spacing: 12) {
				WebPageHeader(
					title: "Genel bakış",
					subtitle: "Ders başlamadan önce tahtaların durumu · \(scopeLabel)",
					trailing: (o?.counts?.devices ?? 0) > 0
						? AnyView(
							NavigationLink { BoardsView() } label: {
								HStack(spacing: 6) {
									Image(systemName: "rectangle.on.rectangle").font(.system(size: 13, weight: .medium))
									Text("Tüm tahtalar").font(.system(size: 13, weight: .medium))
								}
								.padding(.horizontal, 10)
								.frame(height: 32)
								.foregroundStyle(p.baseContent)
								.background(p.base200)
								.clipShape(RoundedRectangle(cornerRadius: 6))
								.overlay(RoundedRectangle(cornerRadius: 6).stroke(p.base300, lineWidth: 1))
							}
							.buttonStyle(.plain)
						)
						: nil
				)

				if let o {
					let total = o.counts?.devices ?? 0
					if total == 0 {
						emptyState(p)
					} else {
						WebStatusStrip(cells: statusCells(o, p))
						WebColumns(weights: [2, 1]) {
							attentionPanel(o, p)
							schoolPanel(o, p).webColumn(1)
							trendPanel(o, p)
							versionPanel(o, p).webColumn(1)
						}
						WebColumns {
							alertsPanel(o, p)
							jobsPanel(o, p).webColumn(1)
						}
					}
				} else if model.loading {
					LoadingBox()
				} else {
					WebLoadError(text: "Özet yüklenemedi.") { await model.loadOverview() }
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		}
		.background(p.base100.ignoresSafeArea())
		.navigationBarTitleDisplayMode(.inline)
		.refreshable { await model.loadOverview() }
		.liveScreen(.overview)
		.task { await model.loadOverview(quiet: model.overview != nil) }
	}

	private var scopeLabel: String {
		if model.canManageGlobal { return "Tüm okullar" }
		let schools = model.me?.schools ?? []
		return schools.count == 1 ? schools[0].name : "\(schools.count) okul"
	}

	private func statusCells(_ o: Overview, _ p: Palette) -> [WebStatusCell] {
		let c = o.counts
		return [
			WebStatusCell(label: "Tahta", value: "\(c?.devices ?? 0)", large: true),
			WebStatusCell(label: "Çevrimiçi", value: "\(c?.online ?? 0)", large: true, tint: p.success),
			WebStatusCell(label: "Çevrimdışı", value: "\(c?.offline ?? 0)", large: true, tint: p.error),
			WebStatusCell(label: "Güncelleme bekleyen", value: "\(c?.pendingUpdates ?? 0)", large: true, tint: p.warning),
			WebStatusCell(label: "Açık uyarı", value: "\(c?.openAlerts ?? 0)", large: true, tint: p.warning),
			WebStatusCell(label: "Başarısız komut", value: "\((c?.failedCommands ?? 0) + (c?.expiredCommands ?? 0))", large: true)
		]
	}

	private func emptyState(_ p: Palette) -> some View {
		VStack(alignment: .leading, spacing: 10) {
			HStack(spacing: 12) {
				Image(systemName: "rectangle.on.rectangle.slash")
					.font(.system(size: 26))
					.foregroundStyle(p.baseContent.opacity(0.55))
					.frame(width: 42, height: 42)
				VStack(alignment: .leading, spacing: 3) {
					Text("Henüz tahta eklenmedi")
						.font(.system(size: 14, weight: .semibold))
						.foregroundStyle(p.baseContent)
					Text("Tahtalar, üzerlerine Tebeşir ajanı kurulup bir kayıt anahtarıyla eklendiğinde burada görünür. Önce bir kayıt anahtarı oluşturun, ardından ajanı ETAP tahtalarına kurun.")
						.font(.system(size: 13))
						.foregroundStyle(p.baseContent.opacity(0.7))
						.fixedSize(horizontal: false, vertical: true)
				}
			}
			if model.me?.can("enroll") != true {
				Text("Tahta eklemek için yetkiniz yok; BT yöneticinizden kayıt anahtarı isteyin.")
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent.opacity(0.7))
			}
			if model.me?.can("enroll") == true {
				NavigationLink { EnrollmentView() } label: {
					HStack(spacing: 6) {
						Image(systemName: "plus.circle").font(.system(size: 13, weight: .medium))
						Text("Tahta ekle").font(.system(size: 13, weight: .medium))
					}
					.padding(.horizontal, 10)
					.frame(height: 32)
					.foregroundStyle(p.primaryContent)
					.background(p.primary)
					.clipShape(RoundedRectangle(cornerRadius: 6))
				}
				.buttonStyle(.plain)
			}
		}
		.padding(16)
		.frame(maxWidth: .infinity, alignment: .leading)
		.background(p.base100)
		.clipShape(RoundedRectangle(cornerRadius: 8))
		.overlay(
			RoundedRectangle(cornerRadius: 8)
				.stroke(p.base300, style: StrokeStyle(lineWidth: 1, dash: [4]))
		)
	}

	private func attentionPanel(_ o: Overview, _ p: Palette) -> some View {
		let rows = o.attention ?? []
		return WebSection(
			title: "İlgilenilmesi gerekenler",
			trailing: AnyView(WebBadge(text: "\(rows.count)", mono: true))
		) {
			WebNotice(text: "Çevrimdışı tahtalar en uzun süredir görülmeyenden başlayarak; ardından disk %90 üstü veya sıcaklık 80°C üstü olanlar.")
				.padding(.horizontal, 12)
				.padding(.top, 8)
			if rows.isEmpty {
				WebEmpty(text: "Şu an ilgilenilmesi gereken tahta yok: hepsi çevrimiçi, disk ve sıcaklık sınırların altında.")
			} else {
				VStack(spacing: 0) {
					HStack(spacing: 10) {
						WebTableHead(text: "Tahta")
						Spacer(minLength: 0)
						WebTableHead(text: "Sebep", width: 96)
						WebTableHead(text: "Son görülme", width: 96)
					}
					.padding(.horizontal, 12)
					.padding(.vertical, 6)
					.overlay(alignment: .bottom) { Rectangle().fill(p.base300).frame(height: 1) }

					ForEach(rows) { device in
						NavigationLink { DeviceView(deviceId: device.id) } label: {
							WebTableRow {
								VStack(alignment: .leading, spacing: 2) {
									Text(device.displayName)
										.font(.system(size: 13, weight: .medium))
										.foregroundStyle(p.baseContent)
										.lineLimit(1)
									Text("\(device.place.isEmpty ? "Sınıf atanmamış" : device.place) · \(device.schoolName ?? "")")
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.65))
										.lineLimit(1)
								}
								Spacer(minLength: 0)
								WebBadge(text: attentionReason(device), tone: attentionTone(device, p))
									.frame(width: 96, alignment: .leading)
								WebCell(text: Format.relative(device.lastSeenAt), mono: true, muted: true, width: 96)
							}
						}
						.buttonStyle(.plain)
					}
				}
			}
		}
	}

	private func attentionReason(_ device: DeviceSummary) -> String {
		if !device.online { return "Çevrimdışı" }
		if let disk = device.telemetry?.diskPct, disk >= 90 { return "Disk %\(Int(disk))" }
		if let temp = device.telemetry?.tempC, temp >= 80 { return "\(Int(temp))°C" }
		return "—"
	}

	private func attentionTone(_ device: DeviceSummary, _ p: Palette) -> Color {
		if !device.online { return p.error }
		return p.warning
	}

	private func schoolPanel(_ o: Overview, _ p: Palette) -> some View {
		let rows = o.health ?? []
		return WebSection(title: "Okullara göre durum") {
			if rows.isEmpty {
				WebEmpty(text: "Görebildiğiniz okul yok.")
			} else {
				VStack(spacing: 0) {
					ForEach(rows) { row in
						WebTableRow {
							VStack(alignment: .leading, spacing: 2) {
								WebCell(text: row.schoolName, lineLimit: 2)
								WebCell(text: "\(row.online ?? 0)/\(row.total ?? 0) çevrimiçi", mono: true, muted: true)
							}
							Spacer(minLength: 0)
							if let alerts = row.alerts, alerts > 0 {
								WebBadge(text: "\(alerts) uyarı", tone: p.warning, mono: true)
							}
						}
					}
				}
			}
		}
	}

	private func trendPanel(_ o: Overview, _ p: Palette) -> some View {
		let points = o.trend ?? []
		return WebSection(title: "Son 6 saatte filo ortalaması") {
			WebNotice(text: "15 dakikalık aralıklarla tüm tahtaların ortalaması")
				.padding(.horizontal, 12)
				.padding(.top, 8)
			if points.isEmpty {
				WebEmpty(text: "Son 6 saatte ölçüm gelmedi.")
			} else {
				VStack(alignment: .leading, spacing: 12) {
					MetricChart(title: "İşlemci", unit: "%", points: points.map { ($0.ts, $0.cpuPct) }, color: p.primary)
					MetricChart(title: "Sıcaklık", unit: "°C", points: points.map { ($0.ts, $0.tempC) }, color: p.secondary)
				}
				.padding(12)
			}
		}
	}

	private func versionPanel(_ o: Overview, _ p: Palette) -> some View {
		let total = o.counts?.devices ?? 0
		return WebSection(title: "Sürüm dağılımı") {
			VStack(alignment: .leading, spacing: 0) {
				Text("ETAP sürümü")
					.font(.system(size: 12))
					.foregroundStyle(p.baseContent.opacity(0.65))
					.padding(.horizontal, 12)
					.padding(.top, 8)
				ForEach((o.versions?.etap ?? []).prefix(6)) { item in
					versionRow(item, total: total, color: p.primary, p: p)
				}
				Text("Ajan sürümü")
					.font(.system(size: 12))
					.foregroundStyle(p.baseContent.opacity(0.65))
					.padding(.horizontal, 12)
					.padding(.top, 10)
				ForEach((o.versions?.agent ?? []).prefix(6)) { item in
					versionRow(item, total: total, color: p.secondary, p: p)
				}
			}
			.padding(.bottom, 8)
			.overlay(alignment: .top) { Rectangle().fill(p.base300).frame(height: 1) }
		}
	}

	private func versionRow(_ item: VersionCount, total: Int, color: Color, p: Palette) -> some View {
		let fraction = total > 0 ? min(1, Double(item.count ?? 0) / Double(total)) : 0
		return HStack(spacing: 8) {
			Text(item.version ?? "Bilinmiyor")
				.font(.system(size: 12, design: .monospaced))
				.foregroundStyle(p.baseContent)
				.lineLimit(1)
				.frame(width: 92, alignment: .leading)
			GeometryReader { geo in
				ZStack(alignment: .leading) {
					RoundedRectangle(cornerRadius: 2).fill(p.base300)
					RoundedRectangle(cornerRadius: 2).fill(color).frame(width: geo.size.width * fraction)
				}
			}
			.frame(height: 6)
			Text("\(item.count ?? 0)")
				.font(.system(size: 12, design: .monospaced))
				.foregroundStyle(p.baseContent.opacity(0.7))
				.frame(width: 40, alignment: .trailing)
		}
		.padding(.horizontal, 12)
		.padding(.vertical, 4)
	}

	private func alertsPanel(_ o: Overview, _ p: Palette) -> some View {
		let rows = o.recentAlerts ?? []
		return WebSection(
			title: "Son açık uyarılar",
			trailing: AnyView(
				NavigationLink { AlertsAdminView() } label: {
					Text("Tüm uyarılar")
						.font(.system(size: 13))
						.foregroundStyle(p.primary)
				}
				.buttonStyle(.plain)
			)
		) {
			if rows.isEmpty {
				WebEmpty(text: "Açık uyarı yok.")
			} else {
				VStack(spacing: 0) {
					ForEach(rows) { alert in
						NavigationLink {
							if let id = alert.deviceId { DeviceView(deviceId: id) } else { EmptyView() }
						} label: {
							WebTableRow {
								WebBadge(text: severityLabel(alert.severity ?? "info"), tone: p.severity(alert.severity ?? "info"))
								VStack(alignment: .leading, spacing: 2) {
									Text(alert.message ?? "")
										.font(.system(size: 13))
										.foregroundStyle(p.baseContent)
										.lineLimit(2)
									Text("\(alert.deviceName ?? "") · \(alert.schoolName ?? "")")
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.65))
										.lineLimit(1)
								}
								Spacer(minLength: 0)
								WebCell(text: Format.relative(alert.openedAt), mono: true, muted: true, width: 84, alignment: .trailing)
							}
						}
						.buttonStyle(.plain)
					}
				}
			}
		}
	}

	private func jobsPanel(_ o: Overview, _ p: Palette) -> some View {
		let rows = o.recentJobs ?? []
		return WebSection(
			title: "Son toplu işler",
			trailing: AnyView(
				NavigationLink { JobsView() } label: {
					Text("Tüm işler")
						.font(.system(size: 13))
						.foregroundStyle(p.primary)
				}
				.buttonStyle(.plain)
			)
		) {
			if rows.isEmpty {
				WebEmpty(text: "Henüz toplu iş gönderilmedi.")
			} else {
				VStack(spacing: 0) {
					ForEach(rows) { job in
						NavigationLink { JobDetailView(jobId: job.id) } label: {
							WebTableRow {
								VStack(alignment: .leading, spacing: 2) {
									Text(job.name ?? commandLabel(job.kind ?? ""))
										.font(.system(size: 13, weight: .medium))
										.foregroundStyle(p.baseContent)
										.lineLimit(1)
									Text(commandLabel(job.kind ?? ""))
										.font(.system(size: 11))
										.foregroundStyle(p.baseContent.opacity(0.65))
									Text("\(job.succeeded ?? 0) başarılı · \(job.failed ?? 0) başarısız · \(job.pending ?? 0) bekliyor")
										.font(.system(size: 10, design: .monospaced))
										.foregroundStyle(p.baseContent.opacity(0.5))
								}
								Spacer(minLength: 0)
								WebCell(text: Format.relative(job.createdAt), mono: true, muted: true, width: 84, alignment: .trailing)
							}
						}
						.buttonStyle(.plain)
					}
				}
			}
		}
	}
}
