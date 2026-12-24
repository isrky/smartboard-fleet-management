# kotlinx.serialization, OkHttp and Compose ship their own rules.
# Tink (androidx.security-crypto) refers to annotations that are not on Android.
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
