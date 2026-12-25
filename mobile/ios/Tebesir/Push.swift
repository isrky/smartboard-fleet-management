import SwiftUI
import UserNotifications

struct PushStatus: Decodable {
	struct Device: Decodable {
		let minSeverity: String?
		let resolved: Bool?
	}

	/// The server has a key to send with.
	let available: Bool?
	let device: Device?
}

struct OpenedNotification: Identifiable, Equatable {
	let id = UUID()
	let deviceId: String?
}

/// What the user wants on this device. Kept here and not only on the server, because the server
/// forgets the device when the session ends.
enum PushChoice {
	private static let defaults = UserDefaults.standard

	static var on: Bool {
		get { defaults.bool(forKey: "push.on") }
		set { defaults.set(newValue, forKey: "push.on") }
	}

	static var minSeverity: String {
		get { defaults.string(forKey: "push.minSeverity") ?? "warning" }
		set { defaults.set(newValue, forKey: "push.minSeverity") }
	}

	static var resolved: Bool {
		get { defaults.bool(forKey: "push.resolved") }
		set { defaults.set(newValue, forKey: "push.resolved") }
	}

	static var hintDismissed: Bool {
		get { defaults.bool(forKey: "push.hintDismissed") }
		set { defaults.set(newValue, forKey: "push.hintDismissed") }
	}
}

@MainActor
final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
	weak var model: AppModel? {
		didSet {
			if let tapped { model?.opened = tapped }
			tapped = nil
		}
	}
	/// A tap that started the app arrives before its first view.
	private var tapped: OpenedNotification?

	func application(
		_ application: UIApplication,
		didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
	) -> Bool {
		let center = UNUserNotificationCenter.current()
		center.delegate = self
		center.setNotificationCategories([
			UNNotificationCategory(
				identifier: "alert",
				actions: [
					UNNotificationAction(
						identifier: "ack",
						title: "Görüldü",
						options: .authenticationRequired,
						icon: UNNotificationActionIcon(systemImageName: "checkmark")
					)
				],
				intentIdentifiers: []
			)
		])
		return true
	}

	func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
		let token = deviceToken.map { String(format: "%02x", $0) }.joined()
		Task { await model?.registerPush(token) }
	}

	func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
		model?.pushFailed(error)
	}

	nonisolated func userNotificationCenter(
		_ center: UNUserNotificationCenter,
		willPresent notification: UNNotification
	) async -> UNNotificationPresentationOptions {
		[.banner, .list, .sound]
	}

	nonisolated func userNotificationCenter(
		_ center: UNUserNotificationCenter,
		didReceive response: UNNotificationResponse
	) async {
		let info = response.notification.request.content.userInfo
		let ids = info["alertIds"] as? [String] ?? []
		let deviceId = info["deviceId"] as? String
		if response.actionIdentifier == "ack" {
			await Self.acknowledge(ids)
		} else if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
			await open(OpenedNotification(deviceId: deviceId))
		}
	}

	private func open(_ notification: OpenedNotification) {
		if let model { model.opened = notification } else { tapped = notification }
	}

	/// Runs without the app on the screen, so a failure has to be told by a notification as well.
	private nonisolated static func acknowledge(_ ids: [String]) async {
		do {
			guard let token = Keychain.load() else {
				throw APIError(status: 401, message: "Oturumunuz sona erdi. Yeniden giriş yapın.")
			}
			_ = try await APIClient(token: token).acknowledge(ids: ids)
		} catch {
			let content = UNMutableNotificationContent()
			content.title = "Uyarı onaylanamadı"
			content.body = (error as? APIError)?.message ?? "Sunucuya ulaşılamadı"
			try? await UNUserNotificationCenter.current().add(
				UNNotificationRequest(identifier: "ack-failed", content: content, trigger: nil)
			)
		}
	}
}

extension AppModel {
	/// After signing in: the new session has to know this device again, and Apple may have changed the
	/// token since the last start.
	func startPush() async {
		push = try? await api.get("/api/v1/push")
		await checkPushPermission()
		if PushChoice.on && !pushDenied && push != nil { UIApplication.shared.registerForRemoteNotifications() }
	}

	func checkPushPermission() async {
		let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
		let was = pushDenied
		pushDenied = status == .denied
		// Allowed again in the iOS settings.
		if was && !pushDenied && PushChoice.on { UIApplication.shared.registerForRemoteNotifications() }
	}

	/// Asks for permission the first time. The device is registered when Apple's token arrives.
	func turnPushOn() async {
		error = nil
		let center = UNUserNotificationCenter.current()
		let granted = (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
		await checkPushPermission()
		guard granted else { return }
		PushChoice.on = true
		UIApplication.shared.registerForRemoteNotifications()
	}

	func turnPushOff() async {
		let done = await change("Bildirimler kapatıldı") {
			let _: ActionOK = try await api.delete("/api/v1/push")
		}
		guard done else { return }
		PushChoice.on = false
		push = PushStatus(available: push?.available, device: nil)
		UIApplication.shared.unregisterForRemoteNotifications()
	}

	func registerPush(_ token: String) async {
		guard self.token != nil, PushChoice.on else { return }
		await change {
			push = try await api.post("/api/v1/push", body: payload([
				"token": token,
				"platform": "ios",
				"minSeverity": PushChoice.minSeverity,
				"resolved": PushChoice.resolved
			]))
		}
	}

	func pushFailed(_ reason: Error) {
		print("push registration failed: \(reason)")
		error = "Bu cihaz bildirimler için kaydedilemedi. İnternet bağlantısını kontrol edip yeniden deneyin."
	}

	func testPush() async {
		await change("Deneme bildirimi gönderildi") {
			let _: ActionOK = try await api.post("/api/v1/push/test")
		}
	}

	/// The server drops the device with the session; this also covers signing out without a connection.
	func stopPush() {
		push = nil
		opened = nil
		UIApplication.shared.unregisterForRemoteNotifications()
		UNUserNotificationCenter.current().removeAllDeliveredNotifications()
	}
}

/// "Bildirimler" in the user's settings.
struct PushSection: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var working = false
	@State private var minSeverity = PushChoice.minSeverity
	@State private var resolved = PushChoice.resolved

	var body: some View {
		let p = Palette.of(scheme)
		let on = model.push?.device != nil && !model.pushDenied
		WebSection(title: "Bildirimler") {
			VStack(alignment: .leading, spacing: 10) {
				WebToggle(
					label: "Uyarıları bu cihaza bildir",
					checked: Binding(get: { on }, set: { new in
						run { if new { await model.turnPushOn() } else { await model.turnPushOff() } }
					}),
					enabled: !working && model.push != nil
				)
				if model.push == nil {
					WebNotice(text: "Sunucunun bu sürümü anlık bildirim göndermiyor.")
				} else if model.pushDenied {
					WebAlert(text: "iOS ayarlarında Tebeşir bildirimlerine izin verilmemiş.", tone: p.warning)
					WebButton(label: "iOS ayarlarını aç", icon: "gearshape") {
						if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
							UIApplication.shared.open(url)
						}
					}
				} else {
					if model.push?.available != true {
						WebAlert(text: "Sunucuda Apple bildirim anahtarı henüz yok. Anahtar eklenene kadar bildirim gelmez.", tone: p.warning)
					}
					if on {
						WebField("Hangi uyarılar") {
							WebSelect(
								options: [
									WebSelectOption(id: "critical", label: "Yalnızca kritik"),
									WebSelectOption(id: "warning", label: "Uyarı ve kritik"),
									WebSelectOption(id: "info", label: "Hepsi")
								],
								selection: $minSeverity,
								label: "Hangi uyarılar"
							)
						}
						WebToggle(label: "Sorun düzelince de bildir", checked: $resolved)
						WebButton(
							label: "Deneme bildirimi gönder",
							icon: "bell.badge",
							enabled: !working && model.push?.available == true
						) { run { await model.testPush() } }
					}
					WebNotice(text: "Aynı okulda birden çok tahtada görülen sorun tek bildirimde toplanır.")
				}
			}
			.padding(12)
		}
		.onChange(of: minSeverity) { save() }
		.onChange(of: resolved) { save() }
	}

	private func save() {
		PushChoice.minSeverity = minSeverity
		PushChoice.resolved = resolved
		// Answers with the current token, which sends the new choice along.
		UIApplication.shared.registerForRemoteNotifications()
	}

	private func run(_ work: @escaping () async -> Void) {
		working = true
		Task {
			await work()
			working = false
		}
	}
}

/// Offers notifications once, where the alerts are.
struct PushHint: View {
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@State private var dismissed = PushChoice.hintDismissed

	var body: some View {
		let p = Palette.of(scheme)
		if !dismissed, model.push?.available == true, model.push?.device == nil, !model.pushDenied {
			HStack(spacing: 8) {
				Image(systemName: "bell.badge").font(.system(size: 14, weight: .medium)).foregroundStyle(p.info)
				Text("Uygulama kapalıyken de haberiniz olsun.")
					.font(.system(size: 13))
					.foregroundStyle(p.baseContent)
				Spacer(minLength: 0)
				WebButton(label: "Şimdi değil", tone: .ghost) { dismiss() }
				WebButton(label: "Bildirimleri aç", tone: .primary) {
					Task { await model.turnPushOn() }
				}
			}
			.padding(10)
			.background(p.info.opacity(0.12))
			.clipShape(RoundedRectangle(cornerRadius: 8))
		}
	}

	private func dismiss() {
		PushChoice.hintDismissed = true
		dismissed = true
	}
}

/// The board of a tapped notification, over whatever was open.
struct NotificationSheet: View {
	let deviceId: String
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss

	var body: some View {
		NavigationStack {
			DeviceView(deviceId: deviceId)
				.toolbar {
					ToolbarItem(placement: .cancellationAction) { Button("Kapat") { dismiss() } }
				}
		}
		.appMessages(sheets: 1)
		.onAppear { model.openSheets += 1 }
		.onDisappear { model.openSheets = max(0, model.openSheets - 1) }
	}
}
