package tr.edu.tebesir.mobile.data

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.compose.foundation.layout.size
import androidx.compose.ui.input.key.key
import java.io.IOException
import java.io.InterruptedIOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import okio.BufferedSink
import okio.source
import tr.edu.tebesir.mobile.BuildConfig
import tr.edu.tebesir.mobile.ui.text

/**
 * API base URL. Release builds use the URL baked in by `-PmobileApiUrl` (default: the production
 * mobile API host); the login screen can override it on the device and the choice is persisted.
 */
object ApiConfig {
	const val DEFAULT_BASE_URL: String = BuildConfig.MOBILE_API_URL
	private const val PREFS = "tebesir.mobile"
	private const val KEY_URL = "api_url"

	/** The API used to live here; installs that saved it must follow the hostname move. */
	private const val LEGACY_HOST = "mobile-api.isrky.dev"

	var baseUrl: String = DEFAULT_BASE_URL
		private set

	fun load(context: Context) {
		val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
		val saved = prefs.getString(KEY_URL, null)
		// An address that is no longer allowed (plain HTTP) must not receive the session token.
		val usable = saved?.takeIf { problem(it) == null }
		baseUrl = migrate(normalize(usable ?: DEFAULT_BASE_URL))
		if (saved != null && saved != baseUrl) prefs.edit().putString(KEY_URL, baseUrl).apply()
	}

	fun save(context: Context, value: String) {
		baseUrl = migrate(normalize(value))
		context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_URL, baseUrl).apply()
	}

	fun migrate(value: String): String =
		if (value.toHttpUrlOrNull()?.host == LEGACY_HOST) DEFAULT_BASE_URL else value

	fun normalize(value: String): String {
		val trimmed = value.trim().trimEnd('/')
		if (trimmed.isEmpty()) return DEFAULT_BASE_URL
		return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "https://$trimmed"
	}

	/**
	 * Why an address cannot be used, or null. The password and the session token go to this server,
	 * so plain HTTP is accepted only by debug builds, and only on the local network.
	 */
	fun problem(value: String): String? {
		val url = normalize(value).toHttpUrlOrNull() ?: return "Geçerli bir sunucu adresi girin."
		if (!url.isHttps && !(BuildConfig.DEBUG && isLocal(url.host))) return "Sunucu adresi https:// ile başlamalı."
		return null
	}

	fun isLocal(host: String): Boolean {
		if (host == "localhost" || host == "::1" || host.endsWith(".local")) return true
		val parts = host.split('.').map { it.toIntOrNull() ?: return false }
		if (parts.size != 4 || parts.any { it !in 0..255 }) return false
		return when (parts[0]) {
			127, 10 -> true
			192 -> parts[1] == 168
			169 -> parts[1] == 254
			172 -> parts[1] in 16..31
			else -> false
		}
	}
}

/** [code] is the HTTP status, or 0 when there was no usable answer. */
class ApiException(val code: Int, override val message: String) : IOException(message)

/** A file the user picked, with what is needed to upload it. */
data class PickedFile(val uri: Uri, val name: String, val size: Long)

/** Builds a JSON value from plain Kotlin values; `null` is written as JSON null. */
fun jsonOf(vararg pairs: Pair<String, Any?>): JsonObject = JsonObject(pairs.associate { (key, value) -> key to toJson(value) })

private fun toJson(value: Any?): JsonElement = when (value) {
	null -> JsonNull
	is JsonElement -> value
	is String -> JsonPrimitive(value)
	is Boolean -> JsonPrimitive(value)
	is Number -> JsonPrimitive(value)
	is Iterable<*> -> JsonArray(value.map(::toJson))
	is Map<*, *> -> JsonObject(value.entries.associate { (key, item) -> key.toString() to toJson(item) })
	else -> error("unsupported JSON value ${value::class}")
}

/** Appends a query string. Blank values are left out, so callers can pass filters as they are. */
fun apiPath(base: String, vararg query: Pair<String, String>): String {
	val parts = query.filter { it.second.isNotBlank() }
		.joinToString("&") { (key, value) -> "$key=${URLEncoder.encode(value, "UTF-8")}" }
	return if (parts.isEmpty()) base else "$base?$parts"
}

class Api(private val tokenProvider: () -> String?) {
	private val client = OkHttpClient.Builder()
		.connectTimeout(15, TimeUnit.SECONDS)
		.readTimeout(30, TimeUnit.SECONDS)
		.build()

	/** The server pings the event stream well within this time. */
	private val streamClient = client.newBuilder().readTimeout(90, TimeUnit.SECONDS).build()

	private val uploadClient = client.newBuilder()
		.writeTimeout(2, TimeUnit.MINUTES)
		.readTimeout(2, TimeUnit.MINUTES)
		.build()

	@PublishedApi
	internal val json = Json {
		ignoreUnknownKeys = true
		coerceInputValues = true
	}

	private fun request(path: String): Request.Builder {
		val url = (ApiConfig.baseUrl + path).toHttpUrlOrNull() ?: throw ApiException(0, "Geçersiz sunucu adresi")
		val builder = Request.Builder().url(url).header("accept", "application/json")
		tokenProvider()?.let { builder.header("authorization", "Bearer $it") }
		return builder
	}

	@PublishedApi
	internal suspend fun raw(method: String, path: String, body: JsonObject? = null): String {
		val payload = if (method == "GET") null
		else (body ?: JsonObject(emptyMap())).toString().toRequestBody(JSON_TYPE)
		return send(client, request(path).method(method, payload).build())
	}

	private suspend fun send(client: OkHttpClient, request: Request): String = withContext(Dispatchers.IO) {
		try {
			client.newCall(request).await().use { res ->
				val text = res.body?.string().orEmpty()
				if (!res.isSuccessful) {
					val message = runCatching {
						((json.parseToJsonElement(text) as JsonObject)["error"] as? JsonPrimitive)?.contentOrNull
					}.getOrNull()
					throw ApiException(res.code, message ?: "Sunucu isteği tamamlayamadı (HTTP ${res.code}).")
				}
				text
			}
		} catch (e: ApiException) {
			throw e
		} catch (e: InterruptedIOException) {
			throw ApiException(0, "Sunucu zamanında yanıt vermedi")
		} catch (e: IOException) {
			throw ApiException(0, "Sunucuya ulaşılamadı")
		}
	}

	/** A model mismatch is not a network failure; say so and keep the details in the log. */
	@PublishedApi
	internal inline fun <reified T> decode(path: String, text: String): T = try {
		json.decodeFromString<T>(text)
	} catch (e: SerializationException) {
		unreadable(path, e)
	} catch (e: IllegalArgumentException) {
		unreadable(path, e)
	}

	@PublishedApi
	internal fun unreadable(path: String, cause: Exception): Nothing {
		// The message can quote the response, so only debug builds log it.
		Log.w("Api", "Could not read $path" + if (BuildConfig.DEBUG) ": ${cause.message}" else "")
		throw ApiException(0, "Sunucu yanıtı okunamadı")
	}

	suspend inline fun <reified T> get(path: String): T = decode(path, raw("GET", path))

	suspend inline fun <reified T> post(path: String, body: JsonObject? = null): T = decode(path, raw("POST", path, body))

	/** For changes whose answer is not needed. */
	suspend fun run(method: String, path: String, body: JsonObject? = null) {
		raw(method, path, body)
	}

	/** Streams the file from its provider, so a 95 MB file never has to fit in memory. */
	suspend fun upload(path: String, resolver: ContentResolver, file: PickedFile): UploadedFile {
		val content = object : RequestBody() {
			override fun contentType() = "application/octet-stream".toMediaType()
			override fun contentLength() = if (file.size > 0) file.size else -1L
			override fun writeTo(sink: BufferedSink) {
				val input = resolver.openInputStream(file.uri) ?: throw ApiException(0, "Dosya okunamadı")
				input.source().use { sink.writeAll(it) }
			}
		}
		val body = MultipartBody.Builder().setType(MultipartBody.FORM)
			.addFormDataPart("file", file.name, content)
			.build()
		return decode(path, send(uploadClient, request(path).post(body).build()))
	}

	fun stream(listener: EventSourceListener): EventSource {
		val request = request("/api/v1/stream").header("accept", "text/event-stream").build()
		return EventSources.createFactory(streamClient).newEventSource(request, listener)
	}

	private companion object {
		val JSON_TYPE = "application/json; charset=utf-8".toMediaType()
	}
}

/** Cancelling the coroutine also cancels the HTTP call. */
private suspend fun Call.await(): Response = suspendCancellableCoroutine { continuation ->
	continuation.invokeOnCancellation { cancel() }
	enqueue(object : Callback {
		override fun onResponse(call: Call, response: Response) {
			continuation.resume(response) { _, _, _ -> response.close() }
		}

		override fun onFailure(call: Call, e: IOException) {
			if (!continuation.isCancelled) continuation.resumeWithException(e)
		}
	})
}
