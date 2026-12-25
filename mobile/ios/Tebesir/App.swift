import SwiftUI

@main
struct TebesirApp: App {
	@UIApplicationDelegateAdaptor(PushDelegate.self) private var push
	@State private var model = AppModel()

	var body: some Scene {
		WindowGroup {
			RootView()
				.environment(model)
				.onAppear { push.model = model }
		}
	}
}

struct RootView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@Environment(\.scenePhase) private var phase

	var body: some View {
		let p = Palette.of(scheme)
		Group {
			if model.token == nil {
				LoginView()
			} else if model.me == nil {
				SessionLoadingView()
			} else {
				MainView()
			}
		}
		.background(p.base100.ignoresSafeArea())
		.tint(p.primary)
		.appMessages()
		.onChange(of: phase) { old, new in
			if new == .active && old == .background { model.becameActive() }
		}
	}
}

struct DebugRouteView: View {
	let route: String

	var body: some View {
		Group {
			if route == "overview" {
				OverviewView()
			} else if route == "boards" {
				BoardsView()
			} else if route.hasPrefix("boards/") {
				BoardsView(open: String(route.dropFirst("boards/".count)))
			} else if route.hasPrefix("job/") {
				JobDetailView(jobId: String(route.dropFirst("job/".count)))
			} else if route == "alerts" {
				AlertsAdminView()
			} else if route == "automation" {
				AutomationAdminView()
			} else if route == "automation-schedules" {
				AutomationAdminView(initialTab: 1)
			} else if route == "alerts-rules" {
				AlertsAdminView(initialTab: "rules")
			} else if route == "more" {
				MoreView()
			} else if route == "enrollment" {
				EnrollmentView()
			} else if route == "settings" {
				SettingsView()
			} else if route == "software" {
				SoftwareAdminView()
			} else if route == "schools" {
				SchoolsAdminView()
			} else if route == "scripts" {
				ScriptsAdminView()
			} else if route == "jobs" {
				JobsView()
			} else if route == "audit" {
				AuditView()
			} else if route.hasPrefix("device/") {
				let rest = String(route.dropFirst("device/".count))
				if rest.hasSuffix("/remote") {
					DeviceView(deviceId: String(rest.dropLast("/remote".count)), initialTab: "remote", autoStart: true)
				} else if rest.hasSuffix("/terminal") {
					DeviceView(deviceId: String(rest.dropLast("/terminal".count)), initialTab: "terminal", autoStart: true)
				} else {
					DeviceView(deviceId: rest)
				}
			} else if route.hasPrefix("school/") {
				SchoolDetailView(schoolId: String(route.dropFirst("school/".count)))
			} else if route.hasPrefix("script/") {
				ScriptEditorView(scriptId: String(route.dropFirst("script/".count)))
			} else {
				OverviewView()
			}
		}
	}
}

struct SessionLoadingView: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		VStack(spacing: 14) {
			ProgressView()
			Text("Oturum yükleniyor…").font(.subheadline).foregroundStyle(p.baseContent)
			if let error = model.error {
				Text(error).font(.caption).foregroundStyle(p.error).multilineTextAlignment(.center)
			}
			Text(ServerConfig.baseURLString)
				.font(.caption2)
				.foregroundStyle(p.baseContent.opacity(0.5))
			Button("Tekrar dene") { Task { await model.bootstrap() } }
				.buttonStyle(.borderedProminent)
			Button("Çıkış (sunucuyu değiştir)") { model.signOut() }
				.buttonStyle(.plain)
				.foregroundStyle(p.baseContent.opacity(0.6))
		}
		.padding(24)
		.frame(maxWidth: .infinity, maxHeight: .infinity)
		.background(p.base100.ignoresSafeArea())
	}
}
