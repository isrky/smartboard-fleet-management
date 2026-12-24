plugins {
	id("com.android.application")
	id("org.jetbrains.kotlin.android")
	id("org.jetbrains.kotlin.plugin.compose")
	id("org.jetbrains.kotlin.plugin.serialization")
}

val mobileApiUrl = (project.findProperty("mobileApiUrl") as String?)
	?: System.getenv("MOBILE_API_URL")
	?: "https://tebesir-mobile.isrky.dev"
val releaseKeystore = rootProject.file("release.keystore")

android {
	namespace = "tr.edu.tebesir.mobile"
	compileSdk = 35

	defaultConfig {
		applicationId = "tr.edu.tebesir.mobile"
		minSdk = 26
		targetSdk = 35
		versionCode = 2
		versionName = "0.2.0"
		buildConfigField("String", "MOBILE_API_URL", "\"$mobileApiUrl\"")
	}

	buildFeatures {
		compose = true
		buildConfig = true
	}

	signingConfigs {
		if (releaseKeystore.exists()) {
			create("release") {
				storeFile = releaseKeystore
				storePassword = System.getenv("TEBESIR_STORE_PASSWORD")
				keyAlias = System.getenv("TEBESIR_KEY_ALIAS") ?: "tebesir"
				keyPassword = System.getenv("TEBESIR_KEY_PASSWORD")
			}
		}
	}

	compileOptions {
		sourceCompatibility = JavaVersion.VERSION_17
		targetCompatibility = JavaVersion.VERSION_17
	}

	kotlinOptions {
		jvmTarget = "17"
		freeCompilerArgs += listOf(
			"-opt-in=androidx.compose.foundation.ExperimentalFoundationApi",
			"-opt-in=androidx.compose.foundation.layout.ExperimentalLayoutApi",
			"-opt-in=androidx.compose.material3.ExperimentalMaterial3Api"
		)
	}

	// The app is always in Turkish, also on a phone set to another language.
	bundle { language { enableSplit = false } }

	packaging {
		resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
	}

	buildTypes {
		release {
			isMinifyEnabled = true
			isShrinkResources = true
			proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
			if (releaseKeystore.exists()) signingConfig = signingConfigs.getByName("release")
		}
	}
}

dependencies {
	val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
	implementation(composeBom)

	implementation("androidx.core:core-ktx:1.15.0")
	implementation("androidx.activity:activity-compose:1.9.3")
	implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
	implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
	implementation("androidx.navigation:navigation-compose:2.8.5")
	implementation("androidx.compose.ui:ui")
	implementation("androidx.compose.ui:ui-graphics")
	implementation("androidx.compose.ui:ui-tooling-preview")
	implementation("androidx.compose.material3:material3")
	implementation("androidx.compose.material:material-icons-extended")
	implementation("androidx.security:security-crypto:1.1.0-alpha06")

	implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
	implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
	implementation("com.squareup.okhttp3:okhttp:4.12.0")
	implementation("com.squareup.okhttp3:okhttp-sse:4.12.0")

	debugImplementation("androidx.compose.ui:ui-tooling")
}
