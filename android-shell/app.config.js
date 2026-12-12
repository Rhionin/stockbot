const fs = require('fs')
const path = require('path')

// google-services.json is the Firebase config for app.stockbot. It is not
// committed: CI writes it from a secret, and a local build may drop it in.
// Without it the app still builds, but scan alerts to the phone stay off.
const googleServicesFile = './google-services.json'
const pushEnabled = fs.existsSync(path.join(__dirname, googleServicesFile))

module.exports = {
  expo: {
    name: 'Stockbot',
    slug: 'stockbot',
    version: '0.1.0',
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
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon-foreground.png',
        monochromeImage: './assets/adaptive-icon-monochrome.png',
        backgroundColor: '#0D9488',
      },
      permissions: ['CAMERA'],
      ...(pushEnabled ? { googleServicesFile } : {}),
    },
    extra: { pushEnabled },
  },
}
