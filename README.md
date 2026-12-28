# Deskontrol

Deskontrol is an Android app for controlling an IKEA IDÅSEN standing desk over Bluetooth Low Energy. It uses Expo, React Native, and a native Android module.

## Features

- **Connect and read live height.** The app reconnects to your last paired desk when opened. To connect a new desk, put it in Bluetooth pairing mode and tap **Scan for desk**.
- **Adjust height manually.** Hold ↑ or ↓ to move. Releasing the button, leaving the app, or letting the screen turn off ends manual movement.
- **Save and run three profiles.** **Sitting**, **Standing**, and **Custom** are the default names. Rename them in the app, tap **Save** to record the current height, or tap a saved profile to move there. Tap **Update** twice within five seconds to overwrite a height. Heights are stored locally per desk.
- **Control the desk from the home screen.** Add the **Deskontrol** widget from your launcher. It stays one row tall and resizes from about half a row to a full row, depending on the launcher grid. At full width it adds a shortcut to open the app.
- **Finish a profile move after leaving the app.** The widget shows the destination and a **Stop** button during a move. You can also stop from the app or the Android notification. Allow notifications for profile moves. The foreground service disconnects and shuts down when the move ends.

The app runs on Android 7.0 or later. Other LINAK desks may work if they expose the compatible BLE characteristics. Profile moves require LINAK direct height control, and the displayed height assumes the IDÅSEN’s 62 cm base.

## Development

Install Node.js 24.3+, JDK 17, and the Android SDK with platform API 37, Build-Tools 37.0.0, Platform-Tools, and NDK 27.1.12297006. Set `JAVA_HOME` and `ANDROID_HOME`, and put `adb` on your `PATH`.

Enable USB debugging on an Android phone, connect it via USB, and accept the debugging prompt. Run a local native build to test Bluetooth and the widget.

```sh
npm ci
adb devices
npm run android
```

Expo generates the `android/` directory during the build. The native Bluetooth service and widget source live in [modules/desk-service](modules/desk-service).

## Build and install an APK

Download the signed APK from [GitHub Releases](https://github.com/bencun/deskontrol/releases) and open it on your phone to install.

Build a release APK with the local debug key and install it on the USB-connected phone.

```sh
npm run android:apk
adb -d install -r android/app/build/outputs/apk/release/app-release.apk
adb -d shell am start -n com.deskontrol.app/.MainActivity
```

To publish a release, update the version in `app.json` and `package.json`, increment `android.versionCode`, and push a matching tag such as `v1.4.2`. GitHub Actions signs and verifies the APK using the repository’s release credentials and attaches it to the tag’s release.

## Checks

```sh
npm run typecheck
npm run lint
npm test
(cd android && ./gradlew :desk-service:testDebugUnitTest)
```
