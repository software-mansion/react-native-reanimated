const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const INLINE_PREFIX = 'metro:inline;base64,';
const importers = new Map();
const WORKLETS_DIR = /[\\/]react-native-worklets[\\/](src|lib)[\\/]/;

/** @type {import('jest-resolve').SyncResolver} */
module.exports = (request, options) => {
  const importer = importers.get(options.basedir);
  if (importer) {
    options = { ...options, basedir: importer };
  }
  if (request.startsWith(INLINE_PREFIX)) {
    return resolveInlineModule(request, options.basedir, options.rootDir);
  }
  const { defaultResolver } = options;
  if (
    WORKLETS_DIR.test(options.basedir + path.sep) ||
    request === 'react-native-worklets' ||
    request.startsWith('react-native-worklets/')
  ) {
    const workletOptions = { ...options };
    workletOptions.extensions = workletOptions.extensions?.filter(
      (ext) => !ext.includes('native')
    );
    options = workletOptions;
  }

  return defaultResolver(request, options);
};

function resolveInlineModule(request, basedir, rootDir) {
  const id = createHash('sha256').update(basedir).update(request).digest('hex');
  const dir = path.join(rootDir, '.jest-inline-modules', id);
  const file = path.join(dir, 'index.js');
  importers.set(dir, basedir);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(
      temp,
      Buffer.from(request.slice(INLINE_PREFIX.length), 'base64')
    );
    fs.renameSync(temp, file);
  }
  return file;
}
