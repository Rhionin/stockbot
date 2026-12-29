const fs = require('fs')
const path = require('path')

// google-services.json is the Firebase config for app.stockbot. It is not
// committed: CI writes it from a secret, and a local build may drop it in.
// Without it the app still builds, but scan alerts to the phone stay off.
const googleServicesFile = './google-services.json'
const pushEnabled = fs.existsSync(path.join(__dirname, googleServicesFile))
const releaseVersion = process.env.STOCKBOT_ANDROID_VERSION_NAME
const releaseCode = process.env.STOCKBOT_ANDROID_VERSION_CODE
if (Boolean(releaseVersion) !== Boolean(releaseCode) ||
    (releaseCode && (!/^[1-9]\d*$/.test(releaseCode) || Number(releaseCode) > 2100000000))) {
  throw new Error('Set a valid Android release version name and code together.')
}

module.exports = {
  expo: {
    name: 'Stockbot',
    slug: 'stockbot',
    version: releaseVersion || '0.1.0',
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    // Regenerate the icons with scripts/render-brand-icons.mjs.
    icon: './assets/icon.png',
    plugins: [
      [
        'expo-notifications',
        {
          icon: './assets/notification-icon.png',
          color: '#0f766e',
          // Must match FCMChannelID in internal/push/fcm.go. Without it,
          // Android files a closed-app alert under a default channel.
          defaultChannel: 'scan-alerts',
        },
      ],
    ],
    android: {
      package: 'app.stockbot',
      ...(releaseCode ? { versionCode: Number(releaseCode) } : {}),
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon-foreground.png',
        monochromeImage: './assets/adaptive-icon-monochrome.png',
        backgroundColor: '#0D9488',
      },
      permissions: ['CAMERA'],
      ...(pushEnabled ? { googleServicesFile } : {}),
    },
    // ADR-007. Builds for the iPhone simulator without signing; a device or
    // TestFlight build needs an Apple Developer account.
    ios: {
      bundleIdentifier: 'app.stockbot',
      // ios-testflight.yml sets this from the workflow run number.
      ...(process.env.STOCKBOT_IOS_BUILD_NUMBER ? { buildNumber: process.env.STOCKBOT_IOS_BUILD_NUMBER } : {}),
      supportsTablet: false,
      infoPlist: {
        NSCameraUsageDescription: 'Stockbot uses the camera to scan barcodes.',
        ITSAppUsesNonExemptEncryption: false,
      },
    },
    extra: { pushEnabled },
  },
}
