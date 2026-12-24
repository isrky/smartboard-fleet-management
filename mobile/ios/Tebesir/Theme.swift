import SwiftUI

/// Exact daisyUI palette from src/routes/layout.css (OKLCH converted to sRGB by
/// mobile/scripts/theme.ts). Keep in sync with the web console and the Android app.
struct Palette {
	let base100: Color
	let base200: Color
	let base300: Color
	let baseContent: Color
	let primary: Color
	let primaryContent: Color
	let secondary: Color
	let accent: Color
	let neutral: Color
	let info: Color
	let success: Color
	let warning: Color
	let error: Color
	let errorContent: Color

	static let light = Palette(
		base100: Color(hex: 0xFAFCFC),
		base200: Color(hex: 0xEFF5F4),
		base300: Color(hex: 0xDDE5E4),
		baseContent: Color(hex: 0x142223),
		primary: Color(hex: 0x19604E),
		primaryContent: Color(hex: 0xF2FBF8),
		secondary: Color(hex: 0x516C84),
		accent: Color(hex: 0xEFCF59),
		neutral: Color(hex: 0x1B302B),
		info: Color(hex: 0x0C82BF),
		success: Color(hex: 0x26894C),
		warning: Color(hex: 0xEFA831),
		error: Color(hex: 0xCC3333),
		errorContent: Color(hex: 0xFFF6F5)
	)

	static let dark = Palette(
		base100: Color(hex: 0x16241F),
		base200: Color(hex: 0x0E1A16),
		base300: Color(hex: 0x07110D),
		baseContent: Color(hex: 0xE9E8DF),
		primary: Color(hex: 0x74CCA9),
		primaryContent: Color(hex: 0x081D16),
		secondary: Color(hex: 0x8BAFCF),
		accent: Color(hex: 0xF2D76C),
		neutral: Color(hex: 0x2A3934),
		info: Color(hex: 0x58B1EB),
		success: Color(hex: 0x5BCC80),
		warning: Color(hex: 0xFAC053),
		error: Color(hex: 0xFA7067),
		errorContent: Color(hex: 0x290B09)
	)

	static func of(_ scheme: ColorScheme) -> Palette {
		scheme == .dark ? .dark : .light
	}

	/// Colour of a device group, stored by name so it follows the theme.
	func group(_ name: String?) -> Color {
		switch name {
		case "primary": return primary
		case "secondary": return secondary
		case "accent": return accent
		case "info": return info
		case "success": return success
		case "warning": return warning
		case "error": return error
		default: return neutral
		}
	}

	func severity(_ tone: String) -> Color {
		switch tone {
		case "critical": return error
		case "warning": return warning
		case "info": return info
		case "success": return success
		case "acknowledged": return secondary
		default: return baseContent.opacity(0.6)
		}
	}
}

extension Color {
	init(hex: UInt32) {
		self.init(
			.sRGB,
			red: Double((hex >> 16) & 0xFF) / 255,
			green: Double((hex >> 8) & 0xFF) / 255,
			blue: Double(hex & 0xFF) / 255,
			opacity: 1
		)
	}
}

enum Format {
	private static let iso: ISO8601DateFormatter = {
		let f = ISO8601DateFormatter()
		f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
		return f
	}()

	private static let isoNoFraction: ISO8601DateFormatter = {
		let f = ISO8601DateFormatter()
		f.formatOptions = [.withInternetDateTime]
		return f
	}()

	private static let tr = Locale(identifier: "tr_TR")

	static func date(_ isoString: String?) -> Date? {
		guard let isoString, !isoString.isEmpty else { return nil }
		return iso.date(from: isoString) ?? isoNoFraction.date(from: isoString)
	}

	static func relative(_ isoString: String?) -> String {
		guard let date = date(isoString) else { return "—" }
		return relative(date)
	}

	static func relative(_ date: Date) -> String {
		// The web console clamps clock skew to "just now" instead of showing future times.
		let seconds = max(0, Int(Date().timeIntervalSince(date)))
		switch seconds {
		case ..<60: return "az önce"
		case ..<3600: return "\(seconds / 60) dk önce"
		case ..<86_400: return "\(seconds / 3600) sa önce"
		case ..<172_800: return "dün"
		case ..<(7 * 86_400): return "\(seconds / 86_400) gün önce"
		default:
			return date.formatted(.dateTime.day().month(.abbreviated).hour().minute().locale(tr))
		}
	}

	static func dateTime(_ isoString: String?) -> String {
		guard let date = date(isoString) else { return "—" }
		return date.formatted(.dateTime.day().month(.abbreviated).year().hour().minute().locale(tr))
	}

	/// Calendar day as the server writes it, e.g. "2026-12-24".
	static let day: DateFormatter = {
		let f = DateFormatter()
		f.locale = Locale(identifier: "en_US_POSIX")
		f.calendar = Calendar(identifier: .gregorian)
		f.dateFormat = "yyyy-MM-dd"
		return f
	}()

	/// Time of day as the server writes it, e.g. "07:45".
	static let time: DateFormatter = {
		let f = DateFormatter()
		f.locale = Locale(identifier: "en_US_POSIX")
		f.dateFormat = "HH:mm"
		return f
	}()

	static func shortDate(_ isoString: String?) -> String {
		guard let date = date(isoString) else { return "—" }
		return date.formatted(.dateTime.day().month(.abbreviated).hour().minute().locale(tr))
	}
}

func commandLabel(_ kind: String) -> String {
	switch kind {
	case "reboot": return "Yeniden başlat"
	case "shutdown": return "Kapat"
	case "lock_screen": return "Ekranı kilitle"
	case "unlock_screen": return "Ekran kilidini aç"
	case "touch_lock": return "Dokunmatiği kilitle"
	case "touch_unlock": return "Dokunmatik kilidini aç"
	case "message": return "Ekrana mesaj"
	case "screenshot": return "Ekran görüntüsü"
	case "set_volume": return "Ses düzeyi"
	case "set_brightness": return "Parlaklık"
	case "apt_install": return "Paket kur"
	case "apt_remove": return "Paket kaldır"
	case "apt_upgrade": return "Güncelle"
	case "run_script": return "Betik çalıştır"
	case "collect_logs": return "Günlük topla"
	case "wake_neighbor": return "Komşudan uyandır"
	case "agent_update": return "Ajanı güncelle"
	case "set_power_schedule": return "Güç takvimi uygula"
	case "push_file": return "Dosya gönder"
	case "play_video_url": return "Video oynat (URL)"
	default: return kind
	}
}

func commandStatusLabel(_ status: String) -> String {
	switch status {
	case "queued": return "Kuyrukta"
	case "sent": return "Gönderildi"
	case "acked": return "Çalışıyor"
	case "succeeded": return "Başarılı"
	case "failed": return "Başarısız"
	case "expired": return "Süresi doldu"
	case "cancelled": return "İptal edildi"
	default: return status
	}
}

func alertStatusLabel(_ status: String) -> String {
	switch status {
	case "open": return "Açık"
	case "acknowledged": return "Onaylandı"
	case "resolved": return "Çözüldü"
	default: return status
	}
}

func roleLabel(_ role: String) -> String {
	switch role {
	case "superadmin": return "Süper yönetici"
	case "school_admin": return "Okul yöneticisi"
	case "technician": return "Teknisyen"
	default: return "İzleyici"
	}
}

func tierLabel(_ tier: String) -> String {
	switch tier {
	case "group": return "Grup"
	case "school": return "Okul"
	default: return "Genel"
	}
}

func severityLabel(_ severity: String) -> String {
	switch severity {
	case "critical": return "Kritik"
	case "warning": return "Uyarı"
	case "info": return "Bilgi"
	default: return severity
	}
}

/// The server counts weekdays from Sunday (0), like JavaScript.
func weekdayName(_ weekday: Int) -> String {
	let days = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"]
	return days.indices.contains(weekday) ? days[weekday] : "—"
}

/// Colour names a device group can have (`src/lib/components/schools/colors.ts`).
let groupColors: [(id: String, label: String)] = [
	("neutral", "Koyu"), ("primary", "Yeşil"), ("secondary", "Mavi gri"), ("accent", "Sarı"),
	("info", "Mavi"), ("success", "Açık yeşil"), ("warning", "Turuncu"), ("error", "Kırmızı")
]

func scheduleText(_ frequency: String, _ time: String, _ weekday: Int?, _ dayOfMonth: Int?) -> String {
	switch frequency {
	case "weekly":
		return "\(weekdayName(weekday ?? 1)) \(time)"
	case "monthly":
		return "Ayın \(dayOfMonth ?? 1). günü \(time)"
	default:
		return "Her gün \(time)"
	}
}
