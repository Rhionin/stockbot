const v = process.env.SPIKE_VARIANT
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: v === 'unistyles' ? [['react-native-unistyles/plugin', { root: 'native' }]] : [],
}
