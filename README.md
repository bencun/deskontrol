# Deskontrol

Android BLE height reader for IKEA IDÅSEN and desks that expose the LINAK height characteristic. Height uses the IDÅSEN's 62 cm base.

Install Node.js 24.3+, JDK 17, and the Android SDK (API 37, build-tools, and platform-tools). Set `JAVA_HOME` and `ANDROID_HOME` and put ADB on `PATH`. Enable USB debugging, connect your Android phone, and accept its debugging prompt.

```sh
npm ci
npm run android:apk
adb -d install -r android/app/build/outputs/apk/release/app-release.apk
adb -d shell am start -n com.deskontrol.app/.MainActivity
```

Open the app to connect to a paired desk, or tap **Scan for desk**. Hold ↑/↓ to move and tap **Save** to store the height. Tap **Update** twice within five seconds to overwrite a profile's height. Use **Rename profiles** to change the labels in the app and widget.

Long-press the Android home screen, choose **Widgets**, and add **Deskontrol**. Resize it horizontally from about half a row to a full row. The full-width widget adds an app shortcut. Allow Deskontrol notifications when prompted. A profile move can finish after you leave the app. Tap **Stop** in the widget or notification to cancel it. Releasing an arrow or leaving the app ends manual movement.
