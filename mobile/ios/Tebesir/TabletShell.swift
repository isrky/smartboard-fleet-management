import SwiftUI

/// The web console's navigation, in its order and with its groups.
enum AppSection: String, CaseIterable, Identifiable {
	case overview, boards, schools
	case jobs, automation, software, scripts, alerts
	case enrollment, audit, settings

	static let groups: [(title: String, items: [AppSection])] = [
		("Filo", [.overview, .boards, .schools]),
		("Operasyon", [.jobs, .automation, .software, .scripts, .alerts]),
		("Yönetim", [.enrollment, .audit, .settings])
	]

	var id: String { rawValue }

	var label: String {
		switch self {
		case .overview: "Genel bakış"
		case .boards: "Tahtalar"
		case .schools: "Okullar ve sınıflar"
		case .jobs: "Toplu işler"
		case .automation: "Otomasyonlar"
		case .software: "Yazılım"
		case .scripts: "Betikler"
		case .alerts: "Uyarılar"
		case .enrollment: "Tahta ekle"
		case .audit: "Denetim kaydı"
		case .settings: "Ayarlar"
		}
	}

	/// For the narrow sidebar.
	var shortLabel: String {
		switch self {
		case .overview: "Özet"
		case .schools: "Okullar"
		case .jobs: "İşler"
		case .automation: "Otomasyon"
		case .enrollment: "Ekle"
		case .audit: "Denetim"
		default: label
		}
	}

	var icon: String {
		switch self {
		case .overview: "gauge"
		case .boards: "rectangle.on.rectangle"
		case .schools: "building.2"
		case .jobs: "list.bullet.rectangle"
		case .automation: "arrow.triangle.2.circlepath"
		case .software: "shippingbox"
		case .scripts: "doc.text"
		case .alerts: "bell"
		case .enrollment: "plus.rectangle.on.rectangle"
		case .audit: "clock.arrow.circlepath"
		case .settings: "gearshape"
		}
	}

	/// Permission the page needs, as on the phone's "Daha fazla" page.
	var permission: String? {
		switch self {
		case .scripts: "command"
		case .enrollment: "enroll"
		case .audit: "audit"
		default: nil
		}
	}

	/// Section a debug route such as "device/<id>" belongs to.
	init(debugRoute: String) {
		let name = debugRoute.split(whereSeparator: { $0 == "/" || $0 == "-" }).first.map(String.init) ?? ""
		self = ["device": .boards, "school": .schools, "script": .scripts][name] ?? AppSection(rawValue: name) ?? .overview
	}

	@ViewBuilder var page: some View {
		switch self {
		case .overview: OverviewView()
		case .boards: BoardsView()
		case .schools: SchoolsAdminView()
		case .jobs: JobsView()
		case .automation: AutomationAdminView()
		case .software: SoftwareAdminView()
		case .scripts: ScriptsAdminView()
		case .alerts: AlertsAdminView()
		case .enrollment: EnrollmentView()
		case .audit: AuditView()
		case .settings: SettingsView()
		}
	}
}

private struct TabletKey: EnvironmentKey {
	static let defaultValue = false
}

extension EnvironmentValues {
	/// The app is drawn with the sidebar, so lists open their records beside them.
	var tablet: Bool {
		get { self[TabletKey.self] }
		set { self[TabletKey.self] = newValue }
	}
}

/// Tabs on a phone or in a narrow window, the web's sidebar on a tablet.
struct MainView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.horizontalSizeClass) private var horizontal
	@Environment(\.verticalSizeClass) private var vertical
	@Environment(\.scenePhase) private var phase
	@State private var tablet: Bool?
	@State private var section = AppSection.overview

	private var fits: Bool { horizontal == .regular && vertical == .regular }

	var body: some View {
		Group {
			if tablet ?? fits {
				TabletShell(section: $section)
			} else if let route = model.debugRoute {
				NavigationStack { DebugRouteView(route: route) }
			} else {
				MainTabView(section: $section)
			}
		}
		.onAppear {
			tablet = fits
			if let route = model.debugRoute { section = AppSection(debugRoute: route) }
		}
		.onChange(of: model.opened, initial: true) {
			// Without a single board the notification is about several alerts.
			guard let opened = model.opened, opened.deviceId == nil else { return }
			section = .alerts
			model.opened = nil
		}
		.sheet(item: Binding(
			get: { model.opened?.deviceId == nil ? nil : model.opened },
			set: { model.opened = $0 }
		)) { NotificationSheet(deviceId: $0.deviceId ?? "") }
		// In the background the system also draws the app in sizes it does not have; following those
		// would throw away the open page.
		.onChange(of: fits) { if phase == .active { tablet = fits } }
		.onChange(of: phase) { if phase == .active { tablet = fits } }
	}
}

private struct TabletShell: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@Binding var section: AppSection
	/// Goes up with every tap in the sidebar, so the open section goes back to its first page.
	@State private var visit = 0

	var body: some View {
		let p = Palette.of(scheme)
		GeometryReader { geo in
			let wide = geo.size.width >= 1100
			HStack(spacing: 0) {
				Sidebar(wide: wide, section: section) {
					section = $0
					visit += 1
				}
				.frame(width: wide ? 236 : 76)
				.background(p.base200.ignoresSafeArea())
				Rectangle().fill(p.base300).frame(width: 1).ignoresSafeArea()
				NavigationStack {
					if visit == 0, let route = model.debugRoute {
						DebugRouteView(route: route)
					} else {
						section.page
					}
				}
				.id("\(section.rawValue)-\(visit)")
			}
		}
		.background(p.base100.ignoresSafeArea())
		.environment(\.tablet, true)
	}
}

/// `aside` of the web layout; only icons with a short label when the window is not wide enough.
private struct Sidebar: View {
	let wide: Bool
	let section: AppSection
	let onSelect: (AppSection) -> Void
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var signingOut = false

	var body: some View {
		let p = Palette.of(scheme)
		VStack(spacing: 0) {
			HStack(spacing: 8) {
				Image("Logo").resizable().scaledToFit().frame(width: 32, height: 28)
				if wide {
					Text("Tebeşir").font(.system(size: 18, weight: .semibold)).foregroundStyle(p.baseContent)
					Spacer(minLength: 0)
				}
			}
			.padding(.horizontal, wide ? 16 : 0)
			.padding(.top, 16)
			.padding(.bottom, 8)
			.accessibilityElement(children: .ignore)
			.accessibilityLabel("Tebeşir")

			ScrollView {
				VStack(alignment: wide ? .leading : .center, spacing: 4) {
					ForEach(AppSection.groups, id: \.title) { group in
						if wide {
							Text(group.title)
								.font(.system(size: 13, weight: .semibold))
								.foregroundStyle(p.baseContent.opacity(0.4))
								.padding(.horizontal, 12)
								.padding(.top, 10)
								.padding(.bottom, 2)
								.accessibilityAddTraits(.isHeader)
						} else if group.title != AppSection.groups[0].title {
							Rectangle().fill(p.base300).frame(width: 36, height: 1).padding(.vertical, 6)
						}
						ForEach(group.items.filter { $0.permission.map(model.can) ?? true }) { item($0, p) }
					}
				}
				.padding(.horizontal, wide ? 8 : 6)
				.padding(.bottom, 12)
				.frame(maxWidth: .infinity, alignment: wide ? .leading : .center)
			}
			.scrollBounceBehavior(.basedOnSize)

			account(p)
		}
		.ignoresSafeArea(.keyboard)
		// Keeps the alert count current on every page.
		.liveScreen(.overview)
		.confirmationDialog("Oturum kapatılsın mı?", isPresented: $signingOut, titleVisibility: .visible) {
			Button("Çıkış yap", role: .destructive) { model.signOut() }
			Button("Vazgeç", role: .cancel) {}
		}
	}

	private func item(_ item: AppSection, _ p: Palette) -> some View {
		let active = item == section
		let color = active ? p.primaryContent : p.baseContent
		let alerts = item == .alerts ? model.overview?.counts?.openAlerts ?? 0 : 0
		return Button { onSelect(item) } label: {
			Group {
				if wide {
					HStack(spacing: 10) {
						Image(systemName: item.icon).font(.system(size: 15)).frame(width: 20)
						Text(item.label).font(.system(size: 14)).lineLimit(1)
						Spacer(minLength: 0)
						if alerts > 0 { badge(alerts, p) }
					}
					.padding(.horizontal, 12)
					.frame(height: 40)
				} else {
					VStack(spacing: 3) {
						Image(systemName: item.icon).font(.system(size: 17)).frame(height: 20)
						Text(item.shortLabel).font(.system(size: 10, weight: .medium)).lineLimit(1).minimumScaleFactor(0.8)
					}
					.frame(width: 64, height: 50)
				}
			}
			.foregroundStyle(color)
			.background(active ? p.primary : .clear)
			.clipShape(RoundedRectangle(cornerRadius: 8))
			.overlay(alignment: .topTrailing) {
				if alerts > 0, !wide { badge(alerts, p).padding(3) }
			}
			.contentShape(Rectangle())
		}
		.buttonStyle(.plain)
		.hoverEffect(.highlight)
		.accessibilityLabel(alerts > 0 ? "\(item.label), \(alerts) açık uyarı" : item.label)
		.accessibilityAddTraits(active ? .isSelected : [])
	}

	private func badge(_ count: Int, _ p: Palette) -> some View {
		Text(count > 99 ? "99+" : "\(count)")
			.font(.system(size: 10, weight: .semibold, design: .monospaced))
			.foregroundStyle(p.base100)
			.padding(.horizontal, 5)
			.frame(minWidth: 18, minHeight: 16)
			.background(p.error)
			.clipShape(Capsule())
	}

	@ViewBuilder
	private func account(_ p: Palette) -> some View {
		let user = model.me?.user
		Rectangle().fill(p.base300).frame(height: 1)
		if wide {
			VStack(alignment: .leading, spacing: 1) {
				Text(user?.name ?? "—").font(.system(size: 14, weight: .medium)).foregroundStyle(p.baseContent)
				Text(user?.email ?? "").font(.system(size: 12)).foregroundStyle(p.baseContent.opacity(0.7))
				HStack {
					WebBadge(text: roleLabel(user?.role ?? "viewer"))
					Spacer(minLength: 0)
					Button { signingOut = true } label: {
						Label("Çıkış yap", systemImage: "rectangle.portrait.and.arrow.right")
							.font(.system(size: 12, weight: .medium))
							.foregroundStyle(p.baseContent)
							.frame(height: 32)
							.contentShape(Rectangle())
					}
					.buttonStyle(.plain)
				}
			}
			.lineLimit(1)
			.padding(.horizontal, 12)
			.padding(.vertical, 8)
		} else {
			Button { signingOut = true } label: {
				Image(systemName: "rectangle.portrait.and.arrow.right")
					.font(.system(size: 17))
					.foregroundStyle(p.baseContent.opacity(0.7))
					.frame(width: 52, height: 48)
					.contentShape(Rectangle())
			}
			.buttonStyle(.plain)
			.accessibilityLabel("Çıkış yap")
		}
	}
}
