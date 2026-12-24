package tr.edu.tebesir.mobile.ui

import tr.edu.tebesir.mobile.data.AlertRuleRow

/**
 * Labels and limits of the alert rule kinds. The kinds themselves come from the server
 * (`src/lib/components/alerts/rule-kinds.ts`); `mobile/server/test/unit.test.ts` checks that every
 * one of them is known here. Wording follows messages/parts/alerts/tr.json.
 */
object AlertKind {
	fun label(kind: String): String = when (kind) {
		"offline" -> "Tahta çevrimdışı"
		"cpu_high" -> "Yüksek işlemci kullanımı"
		"mem_high" -> "Yüksek bellek kullanımı"
		"disk_high" -> "Disk doluluğu"
		"temp_high" -> "Yüksek sıcaklık"
		"updates_pending" -> "Bekleyen güncellemeler"
		"forbidden_package" -> "Yasaklı paket kurulu"
		else -> kind
	}

	fun thresholdLabel(unit: String?): String? = when (unit) {
		"minutes" -> "Çevrimdışı süresi (dk)"
		"percent" -> "Eşik yüzdesi (%)"
		"celsius" -> "Sıcaklık eşiği (°C)"
		"count" -> "Güncelleme sayısı"
		else -> null
	}

	fun hint(kind: String): String = when (kind) {
		"offline" -> "Tahta bu süreden uzun süre bağlantı kurmazsa uyarı açılır."
		"updates_pending" -> "Bekleyen güncelleme sayısı bu değeri aşınca uyarı açılır."
		"disk_high" -> "Son ölçülen disk doluluğu bu değere ulaşınca uyarı açılır."
		"forbidden_package" ->
			"Eşik gerekmez. Yazılım sayfasındaki paket politikalarında yasaklanan bir paket tahtada kuruluysa uyarı açılır."
		else -> "Aşağıdaki süre boyunca ölçülen ortalama esas alınır."
	}

	/** The rule in plain words, as `rule-sentence.ts` writes it. */
	fun condition(rule: AlertRuleRow): String {
		val n = number(rule.threshold)
		val d = rule.durationMin
		return when (rule.kind) {
			"offline" -> "Tahta $n dakikadan uzun süre çevrimdışı kalırsa"
			"cpu_high" -> "İşlemci kullanımı $d dakika boyunca ortalama %$n veya üzerindeyse"
			"mem_high" -> "Bellek kullanımı $d dakika boyunca ortalama %$n veya üzerindeyse"
			"disk_high" -> "Disk %$n veya daha fazla dolarsa"
			"temp_high" -> "Sıcaklık $d dakika boyunca ortalama $n°C veya üzerindeyse"
			"updates_pending" -> "Bekleyen güncelleme sayısı $n değerini aşarsa"
			"forbidden_package" -> "Paket politikasında yasaklanan bir paket kuruluysa"
			else -> label(rule.kind)
		}
	}

	fun number(value: Double): String =
		if (value == value.toLong().toDouble()) value.toLong().toString() else value.toString().replace('.', ',')
}
