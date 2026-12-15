'use strict';

const path = require('path');

const oxc = require('./index.js');

// Previous steps can pass their output sourcemap
// it needs to be merged with this plugin's one
// to preserve correct mappings
const remapping = require('@jridgewell/remapping');
const {
  GREATEST_LOWER_BOUND,
  LEAST_UPPER_BOUND,
  originalPositionFor,
  TraceMap,
} = require('@jridgewell/trace-mapping');

const PARSE_ERROR_CODE = 'WORKLETS_ERR_PARSE';
const FLOW_ERROR_CODE = 'WORKLETS_ERR_FLOW';
const WORKLET_MODULE_DIRECTIVE = 'worklet-module';
const SOURCE_MAP_COMMENT_PREFIX = '# workletSourceMap=';
const restoredFiles = new WeakSet();

let cachedWorkletsPkgDir;
let cachedSyntaxJsx;
let cachedSyntaxTypescript;

/**
 * @param {typeof import('@babel/core')} babelApi
 * @returns {import('@babel/core').PluginObj}
 */
function workletsPluginOxcBabelShim(babelApi) {
  const workletModules = babelApi.caller(workletModulesMode);
  return {
    name: 'worklets-oxc-plugin',
    pre(file) {
      if (
        !restoredFiles.has(file) &&
        file.ast.program.directives.some(
          (directive) => directive.value.value === WORKLET_MODULE_DIRECTIVE
        ) &&
        !oxc.isRelease(file.opts.envName)
      ) {
        restoredFiles.add(file);
        const comment = (file.ast.comments ?? []).find((candidate) =>
          candidate.value.startsWith(SOURCE_MAP_COMMENT_PREFIX)
        );
        if (comment) {
          restoreLocations(
            babelApi,
            file.ast,
            new TraceMap(
              Buffer.from(
                comment.value.slice(SOURCE_MAP_COMMENT_PREFIX.length),
                'base64'
              ).toString('utf8')
            ),
            0
          );
        }
      }
    },
    visitor: {
      Program: {
        enter(programPath, state) {
          if (state.file.__workletsOxcRan) {
            return;
          }
          state.file.__workletsOxcRan = true;

          const filename = state.filename;
          if (filename == null) {
            throw new Error(
              '[Worklets] the Oxc transform needs a filename to name worklets, ' +
                'but Babel was given none.'
            );
          }

          const result = transform(
            state.file.code,
            filename,
            state,
            workletModules
          );
          if (!result.changed) {
            return;
          }

          adoptSourceMap(result, state);
          programPath.replaceWith(
            reparse(babelApi, result.code, filename, state)
          );
        },
      },
    },
  };
}

/**
 * @param {string} sourceText
 * @param {string} filename
 * @param {import('@babel/core').PluginPass} state
 * @returns {import('./index').TransformResult}
 */
function transform(sourceText, filename, state, workletModules) {
  validateAutoworkletization(state.opts.autoworkletization);
  warnAboutDangerousRelativePaths(state.opts);
  try {
    return oxc.transform(sourceText, filename, {
      ...state.opts,
      envName: state.file.opts.envName,
      inPlace: workletModules === 'in-place',
      hashRoot: resolveHashRoot(state),
    });
  } catch (error) {
    const message = (error && error.message) || '';
    if (message.includes(FLOW_ERROR_CODE)) {
      return { code: sourceText, files: [], changed: false };
    }
    if (message.includes(PARSE_ERROR_CODE)) {
      throw new Error(
        `[Worklets] ${filename} could not be parsed, so no worklets in it ` +
          `were compiled.\n${message}`
      );
    }
    throw error;
  }
}

/**
 * @param {{ supportsInlineModules?: boolean } | undefined} caller
 * @returns {'inline' | 'in-place'}
 */
function workletModulesMode(caller) {
  return caller?.supportsInlineModules === true ? 'inline' : 'in-place';
}

const validatedConfigs = new WeakSet();

/**
 * @param {unknown} configs
 * @returns {void}
 */
function validateAutoworkletization(configs) {
  if (configs === undefined || validatedConfigs.has(configs)) {
    return;
  }
  const option = 'autoworkletization';
  check(Array.isArray(configs), option, 'an array of config objects');
  for (const [configIndex, config] of configs.entries()) {
    const configPath = `${option}[${configIndex}]`;
    checkObject(config, configPath, ['functions', 'chains']);
    const { functions = {}, chains = [] } = config;

    checkObject(functions, `${configPath}.functions`);
    for (const [name, args] of Object.entries(functions)) {
      const functionPath = `${configPath}.functions.${name}`;
      checkObject(args, functionPath);
      for (const [index, argument] of Object.entries(args)) {
        check(
          /^\d+$/.test(index),
          functionPath,
          `an object with argument indices as keys, but it has the key '${index}'`
        );
        check(
          isWorkletArgument(argument),
          `${functionPath}[${index}]`,
          "'function', 'object', 'functionOrObject' or { keys: string[] | 'all' }"
        );
      }
    }

    check(Array.isArray(chains), `${configPath}.chains`, 'an array');
    for (const [chainIndex, chain] of chains.entries()) {
      const chainPath = `${configPath}.chains[${chainIndex}]`;
      checkObject(chain, chainPath, ['roots', 'callbacks']);
      for (const key of ['roots', 'callbacks']) {
        check(
          isStringArray(chain[key]),
          `${chainPath}.${key}`,
          'an array of strings'
        );
      }
    }
  }
  validatedConfigs.add(configs);
}

/**
 * @param {any} argument
 * @returns {boolean}
 */
function isWorkletArgument(argument) {
  if (isObject(argument)) {
    return (
      Object.keys(argument).length === 1 &&
      (argument.keys === 'all' || isStringArray(argument.keys))
    );
  }
  return (
    argument === 'function' ||
    argument === 'object' ||
    argument === 'functionOrObject'
  );
}

/**
 * @param {any} value
 * @param {string} path
 * @param {string[]} [allowedKeys]
 * @returns {void}
 */
function checkObject(value, path, allowedKeys) {
  check(isObject(value), path, 'an object');
  const unknownKey =
    allowedKeys && Object.keys(value).find((key) => !allowedKeys.includes(key));
  check(
    unknownKey === undefined,
    path,
    `an object with the keys ${allowedKeys?.join(', ')}, but it has the key '${unknownKey}'`
  );
}

/**
 * @param {boolean} condition
 * @param {string} path
 * @param {string} expected
 * @returns {void}
 */
function check(condition, path, expected) {
  if (!condition) {
    throw new Error(
      `[Worklets] Invalid plugin option: \`${path}\` should be ${expected}.`
    );
  }
}

/**
 * @param {any} value
 * @returns {boolean}
 */
function isStringArray(value) {
  return (
    Array.isArray(value) && Array.from(value).every((item) => typeof item === 'string')
  );
}

/**
 * @param {any} value
 * @returns {boolean}
 */
function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const COMMON_FOLDER_NAMES = new Set([
  'app',
  'build',
  'cjs',
  'common',
  'commonjs',
  'components',
  'core',
  'dist',
  'esm',
  'helpers',
  'lib',
  'module',
  'modules',
  'shared',
  'source',
  'src',
  'utils',
]);

const warnedDangerousPaths = new Set();

/**
 * @param {import('./index').PluginOptions} options
 * @returns {void}
 */
function warnAboutDangerousRelativePaths(options) {
  const relativePaths = options?.importForwarding?.relativePaths;
  if (options?.silenceDangerousPathsWarning || !relativePaths) {
    return;
  }
  for (const relativePath of relativePaths) {
    if (
      typeof relativePath !== 'string' ||
      warnedDangerousPaths.has(relativePath) ||
      !isDangerousRelativePath(relativePath)
    ) {
      continue;
    }
    warnedDangerousPaths.add(relativePath);
    console.warn(getDangerousRelativePathWarning(relativePath));
  }
}

/**
 * @param {string} relativePath
 * @returns {boolean}
 */
function isDangerousRelativePath(relativePath) {
  const segments = relativePath.split('/');
  return (
    relativePath.length > 0 &&
    segments.every((segment) => COMMON_FOLDER_NAMES.has(segment))
  );
}

/**
 * @param {string} relativePath
 * @returns {string}
 */
function getDangerousRelativePathWarning(relativePath) {
  return (
    `[Worklets] \`importForwarding.relativePaths\` contains '${relativePath}', which has only common folder names. ` +
    `It can also match folders inside packages in node_modules, for example 'node_modules/<package>/${relativePath}', ` +
    `and the relative imports inside their worklets get forwarded too, which can crash the app. ` +
    `Use a path that only your code has. ` +
    `Set the \`silenceDangerousPathsWarning\` plugin option to \`true\` to hide this warning. ` +
    `See https://docs.swmansion.com/react-native-worklets/docs/worklets-plugin/plugin-options/#importforwardingrelativepaths`
  );
}

/** @returns {string} */
/**
 * @param {import('@babel/core').PluginPass} state
 * @returns {string}
 */
function resolveHashRoot(state) {
  if (cachedWorkletsPkgDir === undefined) {
    try {
      cachedWorkletsPkgDir = path.dirname(
        require.resolve('react-native-worklets/package.json')
      );
    } catch {
      cachedWorkletsPkgDir = null;
    }
  }
  return cachedWorkletsPkgDir ?? state.file.opts.cwd ?? process.cwd();
}

/**
 * @param {typeof import('@babel/core')} babelApi
 * @param {import('@babel/types').File} ast
 * @param {TraceMap} map
 * @param {number} lineOffset
 */
function restoreLocations(babelApi, ast, map, lineOffset) {
  const toOriginal = (position) => {
    const needle = {
      line: position.line - lineOffset,
      column: position.column,
    };
    const lower = originalPositionFor(map, {
      ...needle,
      bias: GREATEST_LOWER_BOUND,
    });
    const original =
      lower.line !== null
        ? lower
        : originalPositionFor(map, { ...needle, bias: LEAST_UPPER_BOUND });
    if (original.line === null) {
      return null;
    }
    return {
      position: { line: original.line, column: original.column, index: 0 },
      source: original.source,
    };
  };

  let lastStart = null;
  babelApi.traverse.cheap(ast, (node) => {
    const { loc } = node;
    if (!loc || node.type === 'File' || node.type === 'Program') {
      return;
    }
    const start = toOriginal(loc.start) ?? lastStart;
    if (!start) {
      return;
    }
    lastStart = start;
    node.loc = {
      ...loc,
      filename: start.source ?? loc.filename,
      start: start.position,
      end: toOriginal(loc.end)?.position ?? start.position,
    };
  });
}

/**
 * @param {import('./index').TransformResult} result
 * @param {import('@babel/core').PluginPass} state
 * @returns {void}
 */
function adoptSourceMap(result, state) {
  if (!result.map) {
    return;
  }
  const map = JSON.parse(result.map);
  const sourceFileName = state.file.opts.generatorOpts?.sourceFileName;
  if (sourceFileName) {
    map.sources = [sourceFileName];
  }
  const previous = state.file.inputMap;
  if (previous) {
    const previousMap = previous.toObject();
    const composed = remapping([map, previousMap], () => null, true);
    state.file.inputMap = { toObject: () => composed };
    return;
  }
  state.file.inputMap = { toObject: () => map };
}

/**
 * @param {typeof import('@babel/core')} babelApi
 * @param {string} code
 * @param {string} filename
 * @param {import('@babel/core').PluginPass} state
 * @returns {import('@babel/types').Program}
 */
function reparse(babelApi, code, filename, state) {
  const parse = (babelApi && babelApi.parse) || require('@babel/core').parse;
  const parserOpts = state.file.opts.parserOpts ?? {};
  const ast = parse(code, {
    sourceType:
      parserOpts.sourceType ?? state.file.opts.sourceType ?? 'unambiguous',
    parserOpts: { ...parserOpts },
    babelrc: false,
    configFile: false,
    plugins: reparseSyntaxPlugins(filename),
  });
  return ast.program;
}

/**
 * @param {string} filename
 * @returns {import('@babel/core').PluginItem[]}
 */
function reparseSyntaxPlugins(filename) {
  if (filename.endsWith('.tsx')) {
    return [[syntaxTypescript(), { isTSX: true }]];
  }
  if (/\.(ts|mts|cts)$/.test(filename)) {
    return [[syntaxTypescript(), { isTSX: false }]];
  }
  return [[syntaxJsx()]];
}

/** @returns {string} */
function syntaxTypescript() {
  cachedSyntaxTypescript ??= require.resolve('@babel/plugin-syntax-typescript');
  return cachedSyntaxTypescript;
}

/** @returns {string} */
function syntaxJsx() {
  cachedSyntaxJsx ??= require.resolve('@babel/plugin-syntax-jsx');
  return cachedSyntaxJsx;
}

module.exports = workletsPluginOxcBabelShim;
module.exports.default = workletsPluginOxcBabelShim;
