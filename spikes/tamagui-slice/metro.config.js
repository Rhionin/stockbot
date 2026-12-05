const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const root = path.resolve(__dirname, '../..')
const kit = process.env.KIT === 'tamagui' ? 'tamagui' : 'current'
const config = getDefaultConfig(__dirname)

// The shared UI lives outside this package. Its bare imports (react, react-native)
// resolve from this package's node_modules.
config.watchFolders = [path.join(root, 'ui'), path.join(root, 'shared')]
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')]

const aliases = [
  ['@stockbot/ui/', path.join(root, 'ui/src/')],
  ['@stockbot/shared/', path.join(root, 'shared/')],
]
const upstream = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, moduleName, platform) => {
  let target = moduleName
  if (moduleName === '@spike/kit') target = path.join(__dirname, 'src/kit', kit)
  for (const [prefix, dir] of aliases) {
    if (moduleName.startsWith(prefix)) target = path.join(dir, moduleName.slice(prefix.length))
  }
  return (upstream ?? context.resolveRequest)(context, target, platform)
}

module.exports = config
