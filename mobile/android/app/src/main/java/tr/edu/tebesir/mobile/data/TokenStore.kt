package tr.edu.tebesir.mobile.data

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * Session token from better-auth's bearer plugin, encrypted with a key in the Android keystore.
 * When the keystore cannot be used the token is kept in memory only: signing in again after a
 * restart is better than leaving a session readable on the disk.
 */
class TokenStore(context: Context) {
	private val prefs: SharedPreferences? = open(context)
	private var memory: String? = null

	val token: String?
		get() = memory ?: runCatching { prefs?.getString(KEY, null) }.getOrNull()

	/** Returns false when the token will not survive a restart of the app. */
	fun save(value: String?): Boolean {
		memory = value
		val store = prefs ?: return value == null
		return runCatching {
			store.edit().apply { if (value == null) remove(KEY) else putString(KEY, value) }.commit()
		}.getOrDefault(false)
	}

	private companion object {
		const val FILE = "tebesir_mobile"
		const val KEY = "token"

		fun open(context: Context): SharedPreferences? {
			// Older versions fell back to this unencrypted file.
			context.deleteSharedPreferences("tebesir_mobile_plain")
			return runCatching { create(context) }.recoverCatching {
				// The keystore key is gone (restored backup, reset lock screen): start with a new file.
				Log.w("TokenStore", "Encrypted store could not be opened; creating a new one")
				context.deleteSharedPreferences(FILE)
				create(context)
			}.getOrNull()
		}

		fun create(context: Context): SharedPreferences = EncryptedSharedPreferences.create(
			context,
			FILE,
			MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
			EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
			EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
		)
	}
}
