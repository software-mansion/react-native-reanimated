const fs = require('node:fs');
const config = require('../apps/fabric-example/metro.config.js');

const WORKLETS_GEN = /\/react-native-worklets\/\.worklets\//;
const ORIGIN_RE = /^\/\/ __workletOrigin: (.*)$/m;

const omitted = process.env.BUNDLE_COST_OMIT;
const omittedPath = new RegExp(`/(?:node_modules|packages)/${omitted}/`);

function resolveOrigin(file) {
  if (!WORKLETS_GEN.test(file)) return file;
  const origin = fs.readFileSync(file, 'utf8').match(ORIGIN_RE)?.[1].trim();
  return origin && origin !== file ? resolveOrigin(origin) : file;
}

module.exports = {
  ...config,
  serializer: {
    ...config.serializer,
    processModuleFilter: (module) =>
      !omitted || !omittedPath.test(resolveOrigin(module.path)),
  },
};
