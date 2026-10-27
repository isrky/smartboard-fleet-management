package tr.edu.tebesir.mobile.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/** Session token from better-auth's bearer plugin, kept in the Android keystore. */
class TokenStore(context: Context) {
	private val prefs: SharedPreferences = runCatching {
		val masterKey = MasterKey.Builder(context)
			.setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
			.build()
		EncryptedSharedPreferences.create(
			context,
			"tebesir_mobile",
			masterKey,
			EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
			EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
		)
	}.getOrElse {
		context.getSharedPreferences("tebesir_mobile_plain", Context.MODE_PRIVATE)
	}

	var token: String?
		get() = prefs.getString("token", null)
		set(value) {
			prefs.edit().apply {
				if (value == null) remove("token") else putString("token", value)
			}.apply()
		}
}
