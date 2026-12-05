// KIT picks which implementation the demo screen is built with, so both APKs
// install side by side on one device.
const kit = process.env.KIT === 'tamagui' ? 'tamagui' : 'current'

module.exports = {
  expo: {
    name: kit === 'tamagui' ? 'Spike Tamagui' : 'Spike Current',
    slug: `stockbot-spike-${kit}`,
    version: '0.0.1',
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    android: { package: `app.stockbot.spike.${kit}` },
  },
}
