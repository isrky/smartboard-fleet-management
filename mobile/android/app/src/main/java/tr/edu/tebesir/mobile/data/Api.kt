package tr.edu.tebesir.mobile.data

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import java.io.IOException
import java.util.concurrent.TimeUnit
import tr.edu.tebesir.mobile.BuildConfig

/**
 * API base URL. Release builds use the URL baked in by `-PmobileApiUrl` (default: the production
 * mobile API host); the login screen can override it on the device and the choice is persisted.
 */
object ApiConfig {
	const val DEFAULT_BASE_URL: String = BuildConfig.MOBILE_API_URL
	private const val PREFS = "tebesir.mobile"
	private const val KEY_URL = "api_url"

	/// The API used to live here; installs that saved it must follow the hostname move.
	private const val LEGACY_HOST = "mobile-api.isrky.dev"

	var baseUrl: String = DEFAULT_BASE_URL
		private set

	fun load(context: Context) {
		val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
		val saved = prefs.getString(KEY_URL, null)
		val migrated = migrate(normalize(saved ?: DEFAULT_BASE_URL))
		baseUrl = migrated
		if (saved != null && saved != migrated) {
			prefs.edit().putString(KEY_URL, migrated).apply()
		}
	}

	fun save(context: Context, value: String) {
		baseUrl = migrate(normalize(value))
		context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_URL, baseUrl).apply()
	}

	fun migrate(value: String): String =
		if (Uri.parse(value).host == LEGACY_HOST) DEFAULT_BASE_URL else value

	fun normalize(value: String): String {
		val trimmed = value.trim().trimEnd('/')
		if (trimmed.isEmpty()) return DEFAULT_BASE_URL
		return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "https://$trimmed"
	}
}

class ApiException(val code: Int, message: String) : IOException(message)

class Api(private val tokenProvider: () -> String?) {
	@PublishedApi
	internal val client = OkHttpClient.Builder()
		.connectTimeout(15, TimeUnit.SECONDS)
		.readTimeout(30, TimeUnit.SECONDS)
		.build()

	@PublishedApi
	internal val json = Json {
		ignoreUnknownKeys = true
		encodeDefaults = true
		explicitNulls = false
	}

	@PublishedApi
	internal suspend fun raw(method: String, path: String, body: String?): String =
		withContext(Dispatchers.IO) {
			val builder = Request.Builder()
				.url(ApiConfig.baseUrl + path)
				.header("accept", "application/json")
			tokenProvider()?.let { builder.header("authorization", "Bearer $it") }
			when (method) {
				"GET" -> builder.get()
				"POST" -> builder.post(
					(body ?: "{}").toRequestBody("application/json; charset=utf-8".toMediaType())
				)
				"PATCH" -> builder.patch(
					(body ?: "{}").toRequestBody("application/json; charset=utf-8".toMediaType())
				)
				"DELETE" -> builder.delete(
					(body ?: "{}").toRequestBody("application/json; charset=utf-8".toMediaType())
				)
				else -> error("unsupported method $method")
			}
			client.newCall(builder.build()).execute().use { res ->
				val text = res.body?.string().orEmpty()
				if (!res.isSuccessful) {
					val message = runCatching {
						json.parseToJsonElement(text).jsonObject["error"]?.toString()?.trim('"')
					}.getOrNull() ?: res.message
					throw ApiException(res.code, message ?: "HTTP ${res.code}")
				}
				text
			}
		}

	suspend inline fun <reified T> get(path: String): T =
		json.decodeFromString(raw("GET", path, null))

	suspend inline fun <reified T> post(path: String, body: String = "{}"): T =
		json.decodeFromString(raw("POST", path, body))

	suspend inline fun <reified T> patch(path: String, body: String = "{}"): T =
		json.decodeFromString(raw("PATCH", path, body))

	suspend inline fun <reified T> delete(path: String, body: String = "{}"): T =
		json.decodeFromString(raw("DELETE", path, body))

	suspend fun login(email: String, password: String): LoginResponse {
		val body = json.encodeToString(
			LoginRequest.serializer(),
			LoginRequest(email = email, password = password)
		)
		val text = raw("POST", "/api/v1/login", body)
		return json.decodeFromString(LoginResponse.serializer(), text)
	}

	suspend fun me(): Me = get("/api/v1/me")

	fun stream(listener: EventSourceListener): EventSource {
		val builder = Request.Builder()
			.url(ApiConfig.baseUrl + "/api/v1/stream")
			.header("accept", "text/event-stream")
		tokenProvider()?.let { builder.header("authorization", "Bearer $it") }
		return EventSources.createFactory(client).newEventSource(builder.build(), listener)
	}
}

private val kotlinx.serialization.json.JsonElement.jsonObject
	get() = this as kotlinx.serialization.json.JsonObject
