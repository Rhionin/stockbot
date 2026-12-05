module.exports = {
  expo: {
    name: 'Stockbot',
    slug: 'stockbot',
    version: '0.1.0',
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    plugins: [['expo-build-properties', { android: { usesCleartextTraffic: true } }]],
    android: {
      package: 'app.stockbot',
      permissions: ['CAMERA'],
    },
  },
}
