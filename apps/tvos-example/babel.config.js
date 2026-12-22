/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  autoworkletization: [
    require('react-native-reanimated/autoworkletization'),
    require('react-native-gesture-handler/autoworkletization'),
  ],
};

/** @type {import('@babel/core').TransformOptions} */
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [['react-native-worklets/plugin', workletsPluginOptions]],
};
