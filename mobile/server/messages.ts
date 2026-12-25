// Turkish text for every error the API can return. The apps show `error` as it is, so a bare code
// such as "last_superadmin" would end up on screen. Wording follows messages/parts/*/tr.json.

const GENERIC = 'İşlem tamamlanamadı. Lütfen tekrar deneyin.';

/** Fallbacks for codes without their own text. */
const byStatus: Record<number, string> = {
	400: 'Girilen bilgiler geçersiz. Alanları kontrol edin.',
	401: 'Oturumunuz sona erdi. Yeniden giriş yapın.',
	403: 'Bu işlem için yetkiniz yok.',
	404: 'Kayıt bulunamadı; başka biri tarafından silinmiş olabilir.',
	409: 'Kayıt bu işlem için uygun durumda değil. Sayfayı yenileyin.',
	413: 'Dosya en fazla 95 MB olabilir.',
	429: 'Çok fazla deneme yapıldı. Lütfen biraz bekleyin.'
};

const texts: Record<string, string> = {
	// sign-in
	credentials_required: 'E-posta ve parolanızı girin.',
	invalid_credentials: 'E-posta veya parola hatalı.',
	too_many_attempts: 'Çok fazla hatalı giriş denemesi. {detail} sonra yeniden deneyin.',

	// general
	body_too_large: 'Gönderilen bilgi çok büyük.',
	ids_required: 'En az bir kayıt seçin.',
	invalid_school: 'Geçerli bir okul seçin.',
	unknown_action: 'Bu işlem sunucuda tanımlı değil. Uygulamayı güncelleyin.',
	internal: 'Sunucuda beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.',

	// boards
	invalid_name: 'Tahta adı 1–80 karakter olmalı.',
	invalid_room: 'Seçilen sınıf bu okula ait değil.',
	invalid_group: 'Seçilen gruplardan biri bu tahtaya atanamaz.',
	notes_too_long: 'Notlar en fazla 4000 karakter olabilir.',
	eta_unavailable: 'Bu tahta için kullanılabilir bir ETA Kayıt sınıfı yok.',
	already_revoked: 'Bu tahtanın kaydı zaten iptal edilmiş.',
	confirm_mismatch: 'Yazdığınız ad tahtanın adıyla aynı değil.',
	not_cancellable: 'Komut artık iptal edilemez; çalışmaya başlamış veya bitmiş.',
	not_open: 'Uyarı zaten onaylanmış veya kapanmış.',
	revoked: 'Bu tahtanın kaydı iptal edilmiş.',
	offline: 'Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin.',
	no_vnc: 'Bu tahtanın ajanı uzak masaüstünü desteklemiyor.',
	no_pty: 'Bu tahtanın ajanı terminali desteklemiyor. Ajanı güncelleyin.',

	// commands, jobs, files
	invalid_kind: 'Bu komut türü desteklenmiyor.',
	'No matching devices': 'Seçime uyan tahta bulunamadı.',
	'Script not found': 'Betik bulunamadı; silinmiş olabilir.',
	'Release not found': 'Ajan sürümü bulunamadı.',
	'Release has no binary': 'Bu ajan sürümünün çalıştırılabilir dosyası yok.',
	'Script belongs to another school': 'Bu betik başka bir okula ait.',
	'File not found': 'Dosya bulunamadı. Yeniden yükleyin.',
	file_required: 'Gönderilecek dosyayı seçin.',
	file_empty: 'Seçilen dosya boş.',
	file_too_large: 'Dosya en fazla 95 MB olabilir.',
	nothing: 'Bu işlemin uygulanacağı komut kalmamış.',

	// alert rules and channels
	'rule.name': 'Kural adı 1–120 karakter olmalı.',
	'rule.kind': 'Geçerli bir uyarı türü seçin.',
	'rule.threshold': 'Eşik değeri geçersiz ({detail}).',
	'rule.durationMin': 'Süre 1–1440 dakika olmalı.',
	'rule.severity': 'Geçerli bir önem derecesi seçin.',
	'rule.schoolId': 'Bu kapsam için kural oluşturma yetkiniz yok.',
	'rule.channelIds': 'Seçilen kanallardan biri artık yok.',
	'channel.name': 'Kanal adı 1–120 karakter olmalı.',
	'channel.kind': 'Geçerli bir kanal türü seçin.',
	'channel.to': 'Geçerli e-posta adresleri girin (en fazla 50).',
	'channel.chatId': 'Sayısal bir sohbet kimliği ya da @kanaladi girin.',
	'channel.url': 'http:// ya da https:// ile başlayan geçerli bir adres girin.',
	smtp_missing: 'Sunucuda e-posta (SMTP) ayarlı değil.',
	telegram_missing: 'Sunucuda Telegram botu ayarlı değil.',
	test_failed: 'Test bildirimi gönderilemedi: {detail}',

	// push notifications
	'push.token': 'Bu cihaz bildirimler için kaydedilemedi. Uygulamayı kapatıp yeniden açın.',
	'push.unavailable': 'Sunucuda anlık bildirim henüz ayarlı değil.',
	'push.missing': 'Bu cihaz bildirimler için kayıtlı değil. Bildirimleri kapatıp yeniden açın.',
	'push.failed': 'Bildirim gönderilemedi: {detail}',
	'push.too_many_tests': 'Çok fazla deneme gönderildi. {detail} sonra yeniden deneyin.',

	// pointer relay
	'pointer.gone': 'Bağlantı kapandı. Yeniden bağlanın.',
	'pointer.busy': 'Sunucuda çok fazla açık bağlantı var. Biraz sonra yeniden deneyin.',

	// enrollment
	'enrollment.invalid_school': 'Geçerli bir okul seçin.',
	'enrollment.invalid_room': 'Seçilen sınıf bu okula ait değil.',
	'enrollment.invalid_label': 'Etiket 1–80 karakter olmalı.',
	'enrollment.invalid_max_uses': 'Kullanım sayısı 1 ile 500 arasında olmalı.',
	'enrollment.invalid_expiry': 'Geçerlilik süresi seçin.',

	// scripts
	'script.name': 'Ad 1–120 karakter olmalı.',
	'script.description': 'Açıklama en fazla 1000 karakter olabilir.',
	'script.interpreter': 'Yorumlayıcı bash veya python3 olmalı.',
	'script.timeout': 'Zaman aşımı 1 ile 3600 saniye arasında olmalı.',
	'script.body': 'Betik boş olamaz.',
	'script.body_size': 'Betik 256 KiB sınırını aşıyor.',
	'script.school': 'Bu betik için bir okul seçin.',
	'script.not_empty': 'Kitaplıkta betik var; örnekler yalnızca boş kitaplığa eklenir.',

	// package policies
	'policy.name': 'Politika adı 1–120 karakter olmalı.',
	'policy.scope': 'Geçerli bir kapsam seçin.',
	'policy.school': 'Bir okul seçin.',
	'policy.group': 'Bir tahta grubu seçin.',
	'policy.invalid_packages':
		'Geçersiz paket adı: {detail}. Yalnızca küçük harf, rakam ve + . - kullanılabilir.',
	'policy.overlap': 'Aynı paket hem zorunlu hem yasak olamaz: {detail}',
	'policy.empty_rules': 'En az bir zorunlu paket, yasak paket veya hedef ETAP sürümü girin.',
	'policy.target': 'Hedef sürüm rakamla başlamalı, ör. 23.4',

	// automations
	'automation.name': 'Otomasyon adı 1–120 karakter olmalı.',
	'automation.kind': 'Bu komut türü otomasyonda kullanılamaz.',
	'automation.args': 'Komut bilgilerini kontrol edin.',
	'automation.args.packages': 'En az bir paket adı girin.',
	'automation.args.script': 'Çalıştırılacak betiği seçin.',
	'automation.args.version': 'Geçerli bir ajan sürümü seçin.',
	'automation.args.macs': 'MAC adresleri 00:1a:2b:3c:4d:5e biçiminde olmalı.',
	'automation.scope': 'Geçerli bir hedef seçin.',
	'automation.scope.no_schools': 'Henüz okul yok.',
	'automation.scope.no_devices': 'Seçilen hedefte kayıtlı tahta yok.',
	'automation.schoolId': 'Bir okul seçin.',
	'automation.groupId': 'Bir tahta grubu seçin.',
	'automation.frequency': 'Geçerli bir sıklık seçin.',
	'automation.time': 'Saat SS:DD biçiminde olmalı.',
	'automation.weekday': 'Geçerli bir gün seçin.',
	'automation.dayOfMonth': 'Ayın günü 1–28 arasında olmalı.',
	'automation creator no longer exists':
		'Otomasyonu oluşturan kullanıcı artık yok. Otomasyonu yeniden oluşturun.',
	'creator no longer has command permission':
		'Otomasyonu oluşturan kullanıcının komut gönderme yetkisi kalmamış.',
	'creator no longer has software permission':
		'Otomasyonu oluşturan kullanıcının yazılım yönetimi yetkisi kalmamış.',
	'no boards in scope': 'Hedefte kayıtlı tahta yok.',

	// power schedules
	'schedule.name': 'Takvim adı 1–120 karakter olmalı.',
	'schedule.scope': 'Geçerli bir kapsam seçin.',
	'schedule.schoolId': 'Bir okul seçin.',
	'schedule.groupId': 'Bir tahta grubu seçin.',
	'schedule.schedule': 'Haftalık takvim geçersiz.',
	'schedule.timezone': 'Geçerli bir saat dilimi girin (ör. Europe/Istanbul).',
	'schedule.days': 'Saatler SS:DD biçiminde olmalı ve açılış kapanıştan önce gelmeli.',
	'schedule.holidays': 'Tatil günleri YYYY-AA-GG biçiminde olmalı (en fazla 400 gün).',

	// settings and users
	'user.invalid_name': 'Ad 2–100 karakter olmalı.',
	'user.invalid_email': 'Geçerli bir e-posta adresi girin.',
	'user.email_taken': 'Bu e-posta ile kayıtlı bir kullanıcı zaten var.',
	'user.invalid_role': 'Geçerli bir rol seçin.',
	'user.invalid_password': 'Şifre 8–128 karakter olmalı.',
	'user.password_mismatch': 'Yeni şifreler birbirini tutmuyor.',
	'user.wrong_password': 'Mevcut şifre yanlış.',
	'user.invalid_schools': 'Süper yönetici dışındaki roller için en az bir okul seçin.',
	'user.invalid_locale': 'Geçerli bir dil seçin.',
	'user.not_found': 'Kullanıcı bulunamadı.',
	'user.last_superadmin':
		'Son süper yönetici kaldırılamaz veya rolü düşürülemez. Önce başka bir süper yönetici ekleyin.',
	'user.self_change':
		'Kendi rolünüzü değiştiremez, kendi hesabınızı kilitleyemez veya silemezsiniz.',
	'agent.invalid_heartbeat': 'Nabız aralığı 10–300 sn olmalı.',
	'agent.invalid_telemetry': 'Ölçüm aralığı 15–3600 sn olmalı.',
	'agent.invalid_inventory': 'Envanter aralığı 600–86400 sn olmalı.',

	// schools, rooms, groups
	'school.name': 'Okul adı 2–120 karakter olmalı.',
	'school.code': 'MEB kurum kodu 6–8 rakamdan oluşmalı.',
	'school.code.code_taken': 'Bu kurum koduyla kayıtlı başka bir okul var.',
	'school.city': 'İl en fazla 60 karakter olabilir.',
	'school.district': 'İlçe en fazla 60 karakter olabilir.',
	'school.address': 'Adres en fazla 300 karakter olabilir.',
	'school.contactName': 'Yetkili adı en fazla 120 karakter olabilir.',
	'school.contactPhone': 'Geçerli bir telefon numarası girin (ör. 0312 555 00 00).',
	'school.has_devices': 'Okulda kayıtlı tahta olduğu için silinemez.',
	'room.name': 'Sınıf adı 1–60 karakter olmalı.',
	'room.name.name_taken': 'Bu adla bir sınıf zaten var.',
	'room.block': 'Blok adı en fazla 30 karakter olabilir.',
	'room.floor': 'Kat bir tam sayı olmalı (zemin kat için 0).',
	'group.name': 'Grup adı 1–60 karakter olmalı.',
	'group.name.name_taken': 'Bu adla bir grup zaten var.',
	'group.color': 'Geçerli bir renk seçin.',
	foreign_board: 'Seçilen tahtalardan biri bu okula ait değil.',
	no_selection: 'En az bir tahta seçin.'
};

const INVALID_ARGS = 'Invalid arguments: ';

export function messageFor(status: number, code: string, detail?: string): string {
	if (code.startsWith(INVALID_ARGS)) return 'Komut bilgileri geçersiz. Alanları kontrol edin.';
	const text =
		(detail ? texts[`${code}.${detail}`] : undefined) ?? texts[code] ?? byStatus[status] ?? GENERIC;
	return text.replace('{detail}', detail ?? '');
}

/** "45 saniye" / "10 dakika", for the throttled sign-in message. */
export function waitText(seconds: number): string {
	return seconds < 60 ? `${seconds} saniye` : `${Math.ceil(seconds / 60)} dakika`;
}

/** True when `code` has its own text (used by the tests to keep this table complete). */
export const hasMessage = (code: string) => code in texts;

/** Text of an error stored in the database (an automation's last run), when it is a known one. */
export function storedMessage(message: string | null): string | null {
	if (!message) return null;
	if (message.startsWith(INVALID_ARGS)) return messageFor(400, message);
	return texts[message] ?? message;
}

export { alertText } from '../../src/lib/server/core/alert-text';

const pointerEnds: [RegExp, string][] = [
	[/consent_denied/, 'Tahtadaki kullanıcı izin vermedi.'],
	[/wayland/, 'Bu tahtanın ekranı uzaktan kullanılamıyor (Wayland).'],
	[/device offline|agent_disconnected/, 'Tahta çevrimdışı oldu.'],
	[/unreachable/, 'Tahtaya bağlanılamadı.'],
	[/vnc_unavailable/, 'Tahtada ekran paylaşımı başlatılamadı.'],
	[/idle/, 'Uzun süre kullanılmadığı için bağlantı kapandı.']
];

/** Why the pointer relay's connection to a board ended (close reasons of the gateway and agent). */
export function pointerEnd(reason: string): string {
	return pointerEnds.find(([pattern]) => pattern.test(reason))?.[1] ?? 'Tahta bağlantıyı kapattı.';
}
