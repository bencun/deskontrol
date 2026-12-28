# Deskontrol

Android BLE height reader for IKEA IDÅSEN and desks that expose the LINAK height characteristic. Height uses the IDÅSEN's 62 cm base.

Install Node.js 24.3+, JDK 17, and the Android SDK (API 37, build-tools, and platform-tools). Set `JAVA_HOME` and `ANDROID_HOME` and put ADB on `PATH`. Enable USB debugging, connect your Android phone, and accept its debugging prompt.

```sh
npm ci
npm run android:apk
adb -d install -r android/app/build/outputs/apk/release/app-release.apk
adb -d shell am start -n com.deskontrol.app/.MainActivity
```

Connect to a paired desk or tap **Scan for desk**. For a renamed desk, check **Show other Bluetooth devices**. Move the physical paddle and verify the live height updates.
