/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  autoworkletization: [
    require('react-native-reanimated/autoworkletization'),
    require('react-native-gesture-handler/autoworkletization'),
  ],
};

/** @type {import('@babel/core').TransformOptions} */
module.exports = {
  presets: ['next/babel'],
  plugins: [
    [
      'babel-plugin-transform-define',
      { __DEV__: process.env.NODE_ENV !== 'production' },
    ],
    [
      'module-resolver',
      {
        extensions: ['.js', '.jsx', '.ts', '.tsx'],
        alias: {
          'react-native': '../../node_modules/react-native-web',
          // Uncomment this if you want fast-refresh to work with reanimated:
          // 'react-native-reanimated': '../../packages/react-native-reanimated/src',
        },
      },
    ],
    ['react-native-worklets/plugin', workletsPluginOptions],
  ],
};
