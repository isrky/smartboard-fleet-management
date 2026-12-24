import SwiftUI
import UniformTypeIdentifiers

/// What the dialog opens with, like `dialog.open(kind, presets)` on the web.
struct CommandDraft: Identifiable {
	let id = UUID()
	var kind = "message"
	var deviceIds: [String]
	var percent: Double?
	var packages: [String] = []
}

/// Port of `CommandDialog.svelte`: one catalog command for one board or a selection.
struct CommandSheet: View {
	let draft: CommandDraft
	var onSent: (() -> Void)?
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme

	@State private var kind: String
	@State private var delay = "0"
	@State private var title = ""
	@State private var text = ""
	@State private var style = "toast"
	@State private var duration = "15"
	@State private var percent: Double
	@State private var packages: String
	@State private var scriptId = ""
	@State private var hours = "24"
	@State private var macs = ""
	@State private var version = ""
	@State private var file: URL?
	@State private var fileSize = 0
	@State private var picking = false
	@State private var openAfter = false
	@State private var videoURL = ""
	@State private var loop = false
	@State private var volume = 80.0
	@State private var confirmed = false
	@State private var sending = false

	init(draft: CommandDraft, onSent: (() -> Void)? = nil) {
		self.draft = draft
		self.onSent = onSent
		_kind = State(initialValue: draft.kind)
		_percent = State(initialValue: draft.percent ?? 50)
		_packages = State(initialValue: draft.packages.joined(separator: " "))
	}

	private var count: Int { draft.deviceIds.count }
	private var needsConfirm: Bool {
		count > 1 && ["reboot", "shutdown", "lock_screen", "apt_remove", "agent_update"].contains(kind)
	}

	var body: some View {
		let p = Palette.of(scheme)
		let options = model.commandOptions
		WebSheet(
			title: "Komut gönder",
			subtitle: "\(count) tahta seçili",
			saveLabel: sending ? "Gönderiliyor…" : "Gönder",
			saveEnabled: problem == nil && (!needsConfirm || confirmed) && !sending,
			onCancel: { dismiss() },
			onSave: { await send() }
		) {
			WebField("Komut") {
				WebSelect(
					options: kinds(options).map { WebSelectOption(id: $0, label: commandLabel($0)) },
					selection: $kind,
					label: "Komut"
				)
			}
			fields(options, p)
			WebNotice(text: "Çevrimdışı tahtalar komutu yeniden bağlandıklarında alır (süre dolmadıysa).")
			if needsConfirm {
				VStack(alignment: .leading, spacing: 8) {
					WebAlert(text: "Bu işlem derste olan tahtaları etkiler. Emin misiniz?", tone: p.warning)
					WebToggle(label: "Evet, gönder", checked: $confirmed)
				}
			}
		}
		.interactiveDismissDisabled(sending)
		.task {
			await model.loadCommandOptions()
			if scriptId.isEmpty { scriptId = model.commandOptions?.scripts?.first?.id ?? "" }
			if version.isEmpty { version = model.commandOptions?.releases?.first?.version ?? "" }
		}
		.onChange(of: kind) { _, _ in confirmed = false }
		.fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { result in
			guard case .success(let url) = result else { return }
			let scoped = url.startAccessingSecurityScopedResource()
			defer { if scoped { url.stopAccessingSecurityScopedResource() } }
			file = url
			fileSize = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
		}
	}

	private func kinds(_ options: CommandOptions?) -> [String] {
		let known = options?.kinds ?? []
		return known.contains(kind) ? known : [kind] + known
	}

	@ViewBuilder
	private func fields(_ options: CommandOptions?, _ p: Palette) -> some View {
		switch kind {
		case "reboot", "shutdown":
			WebField("Gecikme (saniye)") { number($delay) }
		case "message":
			WebField("Başlık") { TextField("", text: $title).webInput() }
			WebField("Mesaj") {
				TextField("", text: $text, axis: .vertical)
					.lineLimit(3...6)
					.webTextArea()
			}
			HStack(spacing: 8) {
				WebField("Görünüm") {
					WebSelect(
						options: [
							WebSelectOption(id: "toast", label: "Bildirim balonu"),
							WebSelectOption(id: "fullscreen", label: "Tam ekran")
						],
						selection: $style,
						label: "Görünüm"
					)
				}
				WebField("Süre (saniye)") { number($duration) }
			}
		case "set_volume", "set_brightness":
			WebField("Yüzde: %\(Int(percent))") {
				Slider(value: $percent, in: 0...100, step: 5).tint(p.primary)
			}
		case "apt_install", "apt_remove", "apt_upgrade":
			WebField("Paketler (boşlukla ayırın)") {
				TextField("firefox-esr libreoffice-calc", text: $packages, axis: .vertical)
					.lineLimit(1...4)
					.textInputAutocapitalization(.never)
					.autocorrectionDisabled()
					.webTextArea(mono: true)
			}
			if kind == "apt_upgrade" { WebNotice(text: "Boş bırakılırsa tüm paketler güncellenir.") }
		case "run_script":
			WebField("Betik") {
				WebSelect(
					options: (options?.scripts ?? []).map {
						WebSelectOption(id: $0.id, label: "\($0.name ?? "—") (v\($0.version ?? 1))")
					},
					selection: $scriptId,
					label: "Betik"
				)
			}
		case "collect_logs":
			WebField("Son kaç saat") { number($hours) }
		case "wake_neighbor":
			WebField("MAC adresleri") {
				TextField("00:1a:2b:3c:4d:5e", text: $macs, axis: .vertical)
					.lineLimit(1...4)
					.textInputAutocapitalization(.never)
					.autocorrectionDisabled()
					.webTextArea(mono: true)
			}
		case "agent_update":
			WebField("Sürüm") {
				WebSelect(
					options: (options?.releases ?? []).map {
						WebSelectOption(id: $0.version, label: $0.channel == "ci" ? "\($0.version) (CI)" : $0.version)
					},
					selection: $version,
					label: "Sürüm"
				)
			}
		case "play_video_url":
			WebField("Video bağlantısı") {
				TextField("https://…/video.mp4", text: $videoURL)
					.keyboardType(.URL)
					.textInputAutocapitalization(.never)
					.autocorrectionDisabled()
					.webInput()
			}
			WebNotice(text: "Doğrudan video bağlantısı (mp4, m3u8…) tam ekran oynatılır; diğer bağlantılar tarayıcıda açılır.")
			WebToggle(label: "Sürekli döngüde oynat", checked: $loop)
			WebField("Ses düzeyi: %\(Int(volume))") {
				Slider(value: $volume, in: 0...100, step: 5).tint(p.primary)
			}
		case "push_file":
			WebField("Dosya") {
				HStack(spacing: 8) {
					WebButton(label: "Dosya seç", icon: "doc") { picking = true }
					Text(file.map { "\($0.lastPathComponent) · \(ByteCountFormatter.string(fromByteCount: Int64(fileSize), countStyle: .file))" } ?? "Dosya seçilmedi")
						.font(.system(size: 12))
						.foregroundStyle(p.baseContent.opacity(0.7))
						.lineLimit(2)
				}
			}
			if tooLarge { WebAlert(text: "Dosya en fazla 95 MB olabilir.", tone: p.error, icon: "xmark.circle") }
			WebNotice(text: "En fazla 95 MB. Dosya tahtanın masaüstüne kaydedilir.")
			WebToggle(label: "Gönderdikten sonra aç", checked: $openAfter)
		default:
			EmptyView()
		}
	}

	private func number(_ value: Binding<String>) -> some View {
		TextField("", text: value).keyboardType(.numberPad).webInput(mono: true)
	}

	private var tooLarge: Bool { fileSize > (model.commandOptions?.maxFileBytes ?? 95 * 1024 * 1024) }

	private func words(_ value: String) -> [String] {
		value.split { $0.isWhitespace || $0 == "," }.map(String.init)
	}

	private func inRange(_ value: String, _ range: ClosedRange<Int>) -> Bool {
		Int(value).map(range.contains) ?? false
	}

	/// Non-nil while the form cannot be sent. The server checks everything again.
	private var problem: String? {
		let blank = { (s: String) in s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
		let ok = switch kind {
		case "reboot", "shutdown": inRange(delay, 0...3600)
		case "message": !blank(title) && !blank(text) && title.count <= 120 && text.count <= 2000 && inRange(duration, 1...3600)
		case "apt_install", "apt_remove": !words(packages).isEmpty
		case "run_script": !scriptId.isEmpty
		case "collect_logs": inRange(hours, 1...168)
		case "wake_neighbor": !words(macs).isEmpty
		case "agent_update": !version.isEmpty
		case "play_video_url": videoURL.lowercased().hasPrefix("http://") || videoURL.lowercased().hasPrefix("https://")
		case "push_file": file != nil && !tooLarge
		default: true
		}
		return ok ? nil : "Eksik veya geçersiz alan"
	}

	private func args() -> [String: JSONValue] {
		switch kind {
		case "reboot", "shutdown": return ["delaySec": .number(Double(Int(delay) ?? 0))]
		case "message":
			return [
				"title": .string(title.trimmingCharacters(in: .whitespacesAndNewlines)),
				"body": .string(text.trimmingCharacters(in: .whitespacesAndNewlines)),
				"style": .string(style),
				"durationSec": .number(Double(Int(duration) ?? 15))
			]
		case "set_volume", "set_brightness": return ["pct": .number(percent)]
		case "apt_install", "apt_remove", "apt_upgrade": return ["packages": .array(words(packages).map(JSONValue.string))]
		case "run_script": return ["scriptId": .string(scriptId)]
		case "collect_logs": return ["sinceHours": .number(Double(Int(hours) ?? 24))]
		case "wake_neighbor": return ["macs": .array(words(macs).map(JSONValue.string))]
		case "agent_update": return ["version": .string(version)]
		case "play_video_url":
			return [
				"url": .string(videoURL.trimmingCharacters(in: .whitespacesAndNewlines)),
				"loop": .bool(loop),
				"volume": .number(volume)
			]
		case "push_file": return ["open": .bool(openAfter)]
		default: return [:]
		}
	}

	private func send() async {
		guard problem == nil else { return }
		sending = true
		defer { sending = false }
		let sent = await model.sendCommand(
			deviceIds: draft.deviceIds,
			kind: kind,
			args: args(),
			file: kind == "push_file" ? file : nil
		)
		if sent != nil {
			onSent?()
			dismiss()
		}
	}
}

/// Result of one command, like the expandable row on the web's commands tab.
struct CommandResultSheet: View {
	let deviceId: String
	let command: CommandRow
	@State private var detail: CommandRow?
	@State private var failed = false
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		let row = detail ?? command
		WebSheet(
			title: commandLabel(row.kind ?? ""),
			subtitle: commandStatusLabel(row.status ?? ""),
			saveLabel: nil,
			cancelLabel: "Kapat",
			onCancel: { dismiss() }
		) {
			WebPanel {
				WebKVRows(rows: [
					("Oluşturulma", Format.dateTime(row.createdAt), true),
					("Bitiş", Format.dateTime(row.finishedAt), true)
				] + (row.progressMessage.map { [("İlerleme", $0, false)] } ?? [])
					+ (exitCode.map { [("Çıkış kodu", "\($0)", true)] } ?? []))
			}
			if let error = result?["error"]?.string, !error.isEmpty {
				WebAlert(text: error, tone: p.error, icon: "xmark.circle")
			}
			if let image = commandImage(row) {
				Image(uiImage: image).resizable().scaledToFit()
			}
			if let output = result?["output"]?.string, !output.isEmpty {
				ScrollView(.horizontal) {
					Text(output)
						.font(.system(size: 11, design: .monospaced))
						.foregroundStyle(p.baseContent)
						.textSelection(.enabled)
						.padding(8)
				}
				.background(p.base200)
				.clipShape(RoundedRectangle(cornerRadius: 6))
			} else if detail == nil {
				if failed { WebNotice(text: "Sonuç yüklenemedi.") } else { LoadingBox() }
			} else {
				WebNotice(text: result == nil ? "Henüz sonuç yok." : "Çıktı yok.")
			}
		}
		.task {
			do { detail = try await model.commandDetail(command.id, on: deviceId) } catch { failed = true }
		}
	}

	private var result: [String: JSONValue]? { detail?.result?.dictionary }
	private var exitCode: Int? { result?["exitCode"]?.int }
}

/// Screenshot results carry `data.pngBase64`.
func commandImage(_ command: CommandRow?) -> UIImage? {
	guard let base64 = command?.result?.dictionary?["data"]?.dictionary?["pngBase64"]?.string,
		let data = Data(base64Encoded: base64)
	else { return nil }
	return UIImage(data: data)
}
