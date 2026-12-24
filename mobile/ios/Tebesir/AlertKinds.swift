import Foundation

/// Labels and limits of the alert rule kinds. The kinds themselves come from the server
/// (`src/lib/components/alerts/rule-kinds.ts`); `mobile/server/test/unit.test.ts` checks that every
/// one of them is known here. Wording follows messages/parts/alerts/tr.json.
enum AlertKind {
	static let all = [
		"offline", "cpu_high", "mem_high", "disk_high", "temp_high", "updates_pending", "forbidden_package"
	]

	static func label(_ kind: String?) -> String {
		switch kind {
		case "offline": return "Tahta çevrimdışı"
		case "cpu_high": return "Yüksek işlemci kullanımı"
		case "mem_high": return "Yüksek bellek kullanımı"
		case "disk_high": return "Disk doluluğu"
		case "temp_high": return "Yüksek sıcaklık"
		case "updates_pending": return "Bekleyen güncellemeler"
		case "forbidden_package": return "Yasaklı paket kurulu"
		default: return kind ?? "—"
		}
	}

	static func icon(_ kind: String?) -> String {
		switch kind {
		case "offline": return "wifi.slash"
		case "cpu_high": return "cpu"
		case "mem_high": return "memorychip"
		case "disk_high": return "internaldrive"
		case "temp_high": return "thermometer.medium"
		case "updates_pending": return "arrow.down.circle"
		case "forbidden_package": return "shippingbox"
		default: return "bell"
		}
	}

	static func thresholdLabel(_ unit: String?) -> String? {
		switch unit {
		case "minutes": return "Çevrimdışı süresi (dk)"
		case "percent": return "Eşik yüzdesi (%)"
		case "celsius": return "Sıcaklık eşiği (°C)"
		case "count": return "Güncelleme sayısı"
		default: return nil
		}
	}

	static func hint(_ kind: String) -> String {
		switch kind {
		case "offline": return "Tahta bu süreden uzun süre bağlantı kurmazsa uyarı açılır."
		case "updates_pending": return "Bekleyen güncelleme sayısı bu değeri aşınca uyarı açılır."
		case "disk_high": return "Son ölçülen disk doluluğu bu değere ulaşınca uyarı açılır."
		case "forbidden_package":
			return "Eşik gerekmez. Yazılım sayfasındaki paket politikalarında yasaklanan bir paket tahtada kuruluysa uyarı açılır."
		default: return "Aşağıdaki süre boyunca ölçülen ortalama esas alınır."
		}
	}

	/// The rule in plain words, as `rule-sentence.ts` writes it.
	static func condition(_ rule: AlertRuleRow) -> String {
		let n = number(rule.threshold ?? 0)
		let d = rule.durationMin ?? 0
		switch rule.kind {
		case "offline": return "Tahta \(n) dakikadan uzun süre çevrimdışı kalırsa"
		case "cpu_high": return "İşlemci kullanımı \(d) dakika boyunca ortalama %\(n) veya üzerindeyse"
		case "mem_high": return "Bellek kullanımı \(d) dakika boyunca ortalama %\(n) veya üzerindeyse"
		case "disk_high": return "Disk %\(n) veya daha fazla dolarsa"
		case "temp_high": return "Sıcaklık \(d) dakika boyunca ortalama \(n)°C veya üzerindeyse"
		case "updates_pending": return "Bekleyen güncelleme sayısı \(n) değerini aşarsa"
		case "forbidden_package": return "Paket politikasında yasaklanan bir paket kuruluysa"
		default: return label(rule.kind)
		}
	}

	static func number(_ value: Double) -> String {
		value == value.rounded() ? String(Int(value)) : String(value).replacingOccurrences(of: ".", with: ",")
	}
}

struct AlertKindMeta: Codable {
	let unit: String?
	let usesDuration: Bool?
	let min: Double?
	let max: Double?
	let defaultThreshold: Double?
	let defaultDuration: Int?
}
