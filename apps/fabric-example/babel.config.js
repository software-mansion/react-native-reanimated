/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  autoworkletization: [
    require('react-native-reanimated/autoworkletization'),
    require('react-native-gesture-handler/autoworkletization'),
  ],
  importForwarding: {
    moduleNames: ['axios'],
    relativePaths: [
      'runtime-tests/worklets/tests/runtimes/reentrantModuleLoad.test.tsx',
    ],
  },
};

const BABEL_WORKLETS_PLUGIN = 'react-native-worklets/plugin';

function resolveWorkletsPlugin() {
  const wanted = process.env.WORKLETS_PLUGIN;
  if (wanted === 'oxc') {
    return loadOxcPlugin();
  }
  if (wanted === 'babel') {
    return BABEL_WORKLETS_PLUGIN;
  }
  try {
    return loadOxcPlugin();
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    console.warn(
      `[Worklets] Oxc plugin unavailable, falling back to ${BABEL_WORKLETS_PLUGIN}. ` +
        'Run `yarn build` in packages/react-native-worklets/plugin-oxc to use it. ' +
        `Cause: ${cause.split('\n')[0]}`
    );
    return BABEL_WORKLETS_PLUGIN;
  }
}

function loadOxcPlugin() {
  return require('worklets-oxc-plugin/babel');
}

const workletsPlugin = resolveWorkletsPlugin();

/** @type {import('@babel/core').TransformOptions} */
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [
    [workletsPlugin, workletsPluginOptions],
    [
      'module-resolver',
      {
        alias: {
          '@': '../common-app/src',
        },
        extensions: ['.js', '.jsx', '.ts', '.tsx'],
      },
    ],
  ],
};
