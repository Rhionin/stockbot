const fs = require('node:fs')
const path = require('node:path')
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins')

const receiverName = '.QuickScanWidgetProvider'

module.exports = function withQuickScanWidget(config) {
  config = withAndroidManifest(config, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults)
    const receivers = application.receiver ??= []
    if (!receivers.some((receiver) => receiver.$['android:name'] === receiverName)) {
      receivers.push({
        $: {
          'android:name': receiverName,
          'android:exported': 'false',
          'android:label': '@string/stockbot_quick_scan_label',
        },
        'intent-filter': [{ action: [{ $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } }] }],
        'meta-data': [{ $: {
          'android:name': 'android.appwidget.provider',
          'android:resource': '@xml/stockbot_quick_scan_widget',
        } }],
      })
    }
    return mod
  })

  return withDangerousMod(config, ['android', (mod) => {
    const target = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main')
    fs.cpSync(path.join(__dirname, 'quick-scan'), target, { recursive: true })
    return mod
  }])
}
