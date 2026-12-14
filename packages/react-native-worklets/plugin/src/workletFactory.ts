import type { NodePath } from '@babel/core';
import generate from '@babel/generator';
import type { Binding } from '@babel/traverse';
import type {
  ArrayExpression,
  BlockStatement,
  ExpressionStatement,
  FunctionExpression,
  Identifier,
  ReturnStatement,
  VariableDeclaration,
} from '@babel/types';
import {
  arrayExpression,
  arrayPattern,
  assignmentExpression,
  blockStatement,
  cloneNode,
  expressionStatement,
  functionExpression,
  identifier,
  isBlockStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isObjectMethod,
  memberExpression,
  newExpression,
  numericLiteral,
  objectExpression,
  objectProperty,
  returnStatement,
  stringLiteral,
  toIdentifier,
  variableDeclaration,
  variableDeclarator,
} from '@babel/types';
import { strict as assert } from 'assert';
import { basename, dirname, relative, sep } from 'path';

import { getClosure } from './closure';
import { generateWorkletModule } from './generate';
import { compileWorkletToHbc } from './hermesBytecode';
import { updateRelativeRequires } from './imports';
import { workletTransformSync } from './transform';
import type { WorkletizableFunction, WorkletsPluginPass } from './types';
import { moduleScopeReservedNames, workletClassFactorySuffix } from './types';
import { isRelease } from './utils';
import { buildWorkletString, shiftFirstLine } from './workletStringCode';

const REAL_VERSION = require('../../package.json').version;

const MOCK_VERSION = 'x.y.z';

export function makeWorkletFactory(
  fun: NodePath<WorkletizableFunction>,
  state: WorkletsPluginPass
): {
  factory: FunctionExpression;
  factoryCallParamPack: ArrayExpression;
  workletModuleSpecifier: string | undefined;
} {
  // Returns a new FunctionExpression which is a workletized version of provided
  // FunctionDeclaration, FunctionExpression, ArrowFunctionExpression or ObjectMethod.

  const includeClosure =
    state.opts.bundleMode || !hasDirective(fun, 'no-worklet-closure');
  const limitInitDataHoisting = hasDirective(fun, 'limit-init-data-hoisting');
  stripWorkletDirectives(fun);

  // We use copy because some of the plugins don't update bindings and
  // some even break them
  assert(state.file.opts.filename, '`state.file.opts.filename` is undefined.');

  const codeObject = generate(
    isObjectMethod(fun.node)
      ? functionExpression(
          null,
          fun.node.params,
          fun.node.body,
          fun.node.generator,
          fun.node.async
        )
      : fun.node,
    {
      sourceMaps: true,
      sourceFileName: state.file.opts.filename,
    }
  );

  // We need to add a newline at the end, because there could potentially be a
  // comment after the function that gets included here, and then the closing
  // bracket would become part of the comment thus resulting in an error, since
  // there is a missing closing bracket.
  const prefix = '(';
  codeObject.code = prefix + codeObject.code + '\n)';
  if (codeObject.map) {
    codeObject.map = shiftFirstLine(codeObject.map, prefix.length);
  }

  const transformed = workletTransformSync(codeObject.code, {
    extraPlugins: [...extraPlugins, ...(state.opts.extraPlugins ?? [])],
    extraPresets: state.opts.extraPresets,
    filename: state.file.opts.filename,
    ast: true,
    babelrc: false,
    configFile: false,
    inputSourceMap: codeObject.map,
  });

  assert(transformed, '`transformed` is undefined.');
  assert(transformed.ast, '`transformed.ast` is undefined.');

  const { closureVariables, moduleBindingsToImport, relativeBindingsToImport } =
    includeClosure
      ? getClosure(fun, state)
      : {
          closureVariables: [],
          moduleBindingsToImport: new Set<Binding>(),
          relativeBindingsToImport: new Set<Binding>(),
        };

  const clone = cloneNode(fun.node);
  const funExpression = isBlockStatement(clone.body)
    ? functionExpression(
        null,
        clone.params,
        clone.body,
        clone.generator,
        clone.async
      )
    : clone;

  const { workletName, reactName: initialReactName } = makeWorkletName(
    fun,
    state
  );
  let reactName = initialReactName;
  const reservedNames = new Set([
    ...closureVariables.map((variable) => variable.name),
    ...(state.opts.bundleMode
      ? [...moduleBindingsToImport, ...relativeBindingsToImport].map(
          (binding) => binding.identifier.name
        )
      : []),
    ...outerReferenceNames(fun),
    ...(state.inlineModules && closureVariables.length === 0
      ? moduleScopeReservedNames
      : []),
    ...(!isRelease(state) && !state.opts.bundleMode ? ['_e', 'global'] : []),
  ]);
  while (reservedNames.has(reactName)) {
    reactName = `_${reactName}`;
  }
  if (
    reactName !== initialReactName &&
    (isFunctionDeclaration(fun.node) || isFunctionExpression(fun.node)) &&
    isIdentifier(fun.node.id) &&
    isFunctionExpression(funExpression) &&
    !funExpression.id
  ) {
    funExpression.id = identifier(fun.node.id.name);
  }

  let mutatedClosureVariables;
  if (state.opts.bundleMode) {
    mutatedClosureVariables = closureVariables.map((variable) =>
      cloneNode(variable, true)
    );
  } else {
    mutatedClosureVariables = closureVariables;
  }

  // eslint-disable-next-line prefer-const
  let [funString, sourceMapString] = buildWorkletString(
    transformed.ast,
    state,
    mutatedClosureVariables,
    workletName,
    codeObject.map
  );
  assert(funString, '`funString` is undefined.');
  const workletHash = hash(
    makeWorkletHashKey(
      fun,
      state,
      closureVariables.map((variable) => variable.name),
      [...moduleBindingsToImport, ...relativeBindingsToImport].map(
        (binding) => binding.identifier.name
      )
    )
  );

  let lineOffset = 1;
  if (closureVariables.length > 0) {
    // When worklet captures some variables, we append closure destructing at
    // the beginning of the function body. This effectively results in line
    // numbers shifting by the number of captured variables (size of the
    // closure) + 2 (for the opening and closing brackets of the destruct
    // statement)
    lineOffset -= closureVariables.length + 2;
  }

  const pathForStringDefinitions = fun.parentPath.isProgram()
    ? fun
    : fun.findParent((path) => path.parentPath?.isProgram() ?? false);
  assert(pathForStringDefinitions, '`pathForStringDefinitions` is null.');
  assert(
    pathForStringDefinitions.parentPath,
    '`pathForStringDefinitions.parentPath` is null.'
  );

  const initDataId =
    pathForStringDefinitions.parentPath.scope.generateUidIdentifier(
      `worklet_${workletHash}_init_data`
    );

  const shouldIncludeInitData =
    !state.opts.omitNativeOnlyData && !state.opts.bundleMode;

  const shouldEmitBytecode =
    !!state.opts.hermesBytecode && isRelease(state) && shouldIncludeInitData;

  const bytecode = shouldEmitBytecode
    ? compileWorkletToHbc(funString, state)
    : null;

  const initDataObjectExpression = objectExpression(
    bytecode
      ? [
          objectProperty(
            identifier('bytecode'),
            memberExpression(
              newExpression(identifier('Uint8Array'), [
                arrayExpression(
                  Array.from(bytecode, (byte) => numericLiteral(byte))
                ),
              ]),
              identifier('buffer')
            )
          ),
        ]
      : [objectProperty(identifier('code'), stringLiteral(funString))]
  );

  const shouldInjectLocation = !isRelease(state);
  if (shouldInjectLocation) {
    let location = state.file.opts.filename;
    if (state.opts.relativeSourceLocation) {
      location = relative(state.cwd, location);
      // It seems there is no designated option to use relative paths in generated sourceMap
      sourceMapString = sourceMapString?.replace(
        toPosix(state.file.opts.filename),
        toPosix(location)
      );
    }
    location = toPosix(location);

    initDataObjectExpression.properties.push(
      objectProperty(identifier('location'), stringLiteral(location))
    );
  }

  if (!bytecode && sourceMapString) {
    initDataObjectExpression.properties.push(
      objectProperty(identifier('sourceMap'), stringLiteral(sourceMapString))
    );
  }

  if (shouldIncludeInitData) {
    const initDataDeclaration = variableDeclaration('const', [
      variableDeclarator(initDataId, initDataObjectExpression),
    ]);
    if (limitInitDataHoisting) {
      (fun.getFunctionParent()!.node.body as BlockStatement).body.unshift(
        initDataDeclaration
      );
    } else {
      pathForStringDefinitions.insertBefore(initDataDeclaration);
    }
  }

  assert(
    !isFunctionDeclaration(funExpression),
    '`funExpression` is a `FunctionDeclaration`.'
  );
  assert(
    !isObjectMethod(funExpression),
    '`funExpression` is an `ObjectMethod`.'
  );

  const statements: Array<
    VariableDeclaration | ExpressionStatement | ReturnStatement
  > = [
    variableDeclaration('const', [
      variableDeclarator(identifier(reactName), funExpression),
    ]),
    ...(closureVariables.length > 0
      ? [
          expressionStatement(
            assignmentExpression(
              '=',
              memberExpression(
                identifier(reactName),
                identifier('__closure'),
                false
              ),
              arrayExpression(
                closureVariables.map((variable) =>
                  !state.opts.bundleMode &&
                  variable.name.endsWith(workletClassFactorySuffix)
                    ? memberExpression(
                        identifier(
                          variable.name.slice(
                            0,
                            variable.name.length -
                              workletClassFactorySuffix.length
                          )
                        ),
                        identifier(variable.name)
                      )
                    : cloneNode(variable, true)
                )
              )
            )
          ),
        ]
      : []),
    expressionStatement(
      assignmentExpression(
        '=',
        memberExpression(
          identifier(reactName),
          identifier('__workletHash'),
          false
        ),
        numericLiteral(workletHash)
      )
    ),
  ];

  const shouldInjectVersion = !isRelease(state);
  if (shouldInjectVersion) {
    statements.push(
      expressionStatement(
        assignmentExpression(
          '=',
          memberExpression(
            identifier(reactName),
            identifier('__pluginVersion')
          ),
          stringLiteral(shouldMockVersion() ? MOCK_VERSION : REAL_VERSION)
        )
      )
    );
  }

  if (shouldIncludeInitData) {
    statements.push(
      expressionStatement(
        assignmentExpression(
          '=',
          memberExpression(
            identifier(reactName),
            identifier('__initData'),
            false
          ),
          cloneNode(initDataId, true)
        )
      )
    );
  }

  if (!isRelease(state) && !state.opts.bundleMode) {
    statements.unshift(
      variableDeclaration('const', [
        variableDeclarator(
          identifier('_e'),
          arrayExpression([
            newExpression(
              memberExpression(identifier('global'), identifier('Error')),
              []
            ),
            numericLiteral(lineOffset),
            numericLiteral(-27), // the placement of opening bracket after Exception in line that defined '_e' variable
          ])
        ),
      ])
    );
    statements.push(
      expressionStatement(
        assignmentExpression(
          '=',
          memberExpression(
            identifier(reactName),
            identifier('__stackDetails'),
            false
          ),
          identifier('_e')
        )
      )
    );
  }

  statements.push(returnStatement(identifier(reactName)));

  const factoryParams = closureVariables.map((variableId) => {
    const clonedId = cloneNode(variableId, true);
    if (
      !state.opts.bundleMode &&
      clonedId.name.endsWith(workletClassFactorySuffix)
    ) {
      clonedId.name = clonedId.name.slice(
        0,
        clonedId.name.length - workletClassFactorySuffix.length
      );
    }
    return clonedId;
  });

  if (shouldIncludeInitData) {
    factoryParams.unshift(cloneNode(initDataId, true));
  }

  const factory = functionExpression(
    identifier(workletName + 'Factory'),
    factoryParams.length > 0
      ? [arrayPattern(factoryParams.map((param) => cloneNode(param, true)))]
      : [],
    blockStatement(statements)
  );

  const factoryCallArgs = factoryParams.map((param) => cloneNode(param, true));

  const factoryCallParamPack = arrayExpression(factoryCallArgs);

  let workletModuleSpecifier: string | undefined;
  if (state.opts.bundleMode) {
    if (state.inlineModules) {
      funExpression.loc = fun.node.loc;
      factory.loc = fun.node.loc;
    } else {
      updateRelativeRequires(
        factory,
        state,
        Boolean(fun.scope.parent?.getBinding('require'))
      );
    }
    workletModuleSpecifier = generateWorkletModule(
      moduleBindingsToImport,
      relativeBindingsToImport,
      factory,
      workletHash,
      state,
      reservedNames
    );
  }

  // @ts-expect-error We must mark the factory as workletized
  // to avoid further workletization inside the factory.
  factory.workletized = true;

  return { factory, factoryCallParamPack, workletModuleSpecifier };
}

function hasDirective(
  path: NodePath<WorkletizableFunction>,
  directiveText: string
): boolean {
  if (!path.node.body) {
    return false;
  }

  const bodyPath = path.get('body');
  let has = false;
  if (bodyPath.isBlockStatement()) {
    has = bodyPath.get('directives').some((directivePath) => {
      if (
        directivePath.isDirective() &&
        directivePath.node.value.value === directiveText
      ) {
        return true;
      }
    });
  }
  return has;
}

function stripWorkletDirectives(fun: NodePath<WorkletizableFunction>): void {
  fun.traverse({
    DirectiveLiteral(nodePath) {
      if (
        (nodePath.node.value === 'worklet' ||
          nodePath.node.value === 'no-worklet-closure' ||
          nodePath.node.value === 'limit-init-data-hoisting') &&
        nodePath.getFunctionParent() === fun
      ) {
        nodePath.parentPath.remove();
      }
    },
  });
}

function shouldMockVersion(): boolean {
  // We don't want to pollute tests with current version number so we mock it
  // for all tests (except one)
  return process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION === '1';
}

function makeWorkletHashKey(
  fun: NodePath<WorkletizableFunction>,
  state: WorkletsPluginPass,
  closureNames: string[],
  importNames: string[]
): string {
  const filename = state.file.opts.filename;
  const root =
    resolveWorkletsPackageDir() ?? state.file.opts.cwd ?? process.cwd();
  const source = filename
    ? relative(root, filename).split(sep).join('/')
    : 'unknownFile';
  const code = state.file.code;
  const parts = [...fun.node.params, fun.node.body].map((node) =>
    node.start == null || node.end == null
      ? null
      : code.slice(node.start, node.end)
  );
  if (parts.some((part) => part === null)) {
    return `${source}#[${closureNames.join(',')}]${generate(fun.node, { compact: true }).code}`;
  }
  const body = parts.pop();
  const prefix = `${fun.node.async ? 'async ' : ''}${fun.node.generator ? '*' : ''}`;
  const isExpressionBody =
    !isBlockStatement(fun.node.body) ||
    fun.node.body.extra?.workletsExpressionBody === true;
  const arrow = isExpressionBody ? '=>' : '';
  const imports =
    importNames.length > 0
      ? `{${[...new Set(importNames)].sort().join(',')}}`
      : '';
  return `${source}:${workletSelfName(fun)}[${closureNames.join(',')}]${imports}${prefix}(${parts.join(',')})${arrow}${body}`.replace(
    /\r\n?/g,
    '\n'
  );
}

function workletSelfName(fun: NodePath<WorkletizableFunction>): string {
  const methodName = workletMethodName(fun);
  if (methodName !== null) {
    return `.${methodName}`;
  }
  if (
    (isFunctionDeclaration(fun.node) || isFunctionExpression(fun.node)) &&
    isIdentifier(fun.node.id)
  ) {
    return fun.node.id.name;
  }
  return '';
}

let cachedWorkletsPackageDir: string | null | undefined;

function resolveWorkletsPackageDir(): string | null {
  if (cachedWorkletsPackageDir === undefined) {
    try {
      cachedWorkletsPackageDir = dirname(
        require.resolve('react-native-worklets/package.json')
      );
    } catch {
      cachedWorkletsPackageDir = null;
    }
  }
  return cachedWorkletsPackageDir;
}

function hash(str: string): number {
  let i = str.length;
  let hash1 = 5381;
  let hash2 = 52711;

  while (i--) {
    const char = str.charCodeAt(i);
    // eslint-disable-next-line no-bitwise
    hash1 = (hash1 * 33) ^ char;
    // eslint-disable-next-line no-bitwise
    hash2 = (hash2 * 33) ^ char;
  }

  // eslint-disable-next-line no-bitwise
  return (hash1 >>> 0) * 4096 + (hash2 >>> 0);
}

function outerReferenceNames(fun: NodePath<WorkletizableFunction>): string[] {
  const names = new Set<string>();
  fun.traverse({
    ReferencedIdentifier(path) {
      const name = (path.node as Identifier).name;
      const binding = path.scope.getBinding(name);
      if (binding && (binding.path === fun || binding.path.isDescendant(fun))) {
        return;
      }
      names.add(name);
    },
  });
  return [...names];
}

function makeWorkletName(
  fun: NodePath<WorkletizableFunction>,
  state: WorkletsPluginPass
): { workletName: string; reactName: string } {
  let source = 'unknownFile';

  if (state.file.opts.filename) {
    const filepath = state.file.opts.filename;
    source = basename(filepath);

    // Get the library name from the path.
    const splitFilepath = filepath.split(/[\\/]/);
    const nodeModulesIndex = splitFilepath.indexOf('node_modules');
    if (nodeModulesIndex !== -1) {
      const libraryName = splitFilepath[nodeModulesIndex + 1];
      source = `${libraryName}_${source}`;
    }
  }

  const suffix = `${source}${state.workletNumber++}`;
  let reactName = '';

  const methodName = workletMethodName(fun);
  if (methodName !== null) {
    reactName = methodName;
  } else if (
    (isFunctionDeclaration(fun.node) || isFunctionExpression(fun.node)) &&
    isIdentifier(fun.node.id)
  ) {
    reactName = fun.node.id.name;
  }

  const workletName = reactName
    ? toIdentifier(`${reactName}_${suffix}`)
    : toIdentifier(suffix);

  // Fallback for ArrowFunctionExpression and unnamed FunctionExpression.
  reactName = reactName || toIdentifier(suffix);

  return { workletName, reactName };
}

function toPosix(p: string): string {
  return sep === '/' ? p : p.split(sep).join('/');
}

const extraPlugins = [
  require.resolve('@babel/plugin-transform-shorthand-properties'),
  require.resolve('@babel/plugin-transform-arrow-functions'),
  require.resolve('@babel/plugin-transform-optional-chaining'),
  require.resolve('@babel/plugin-transform-nullish-coalescing-operator'),
  [
    require.resolve('@babel/plugin-transform-template-literals'),
    { loose: true },
  ],
];

function workletMethodName(
  fun: NodePath<WorkletizableFunction>
): string | null {
  if (
    isObjectMethod(fun.node) &&
    !fun.node.computed &&
    isIdentifier(fun.node.key)
  ) {
    return fun.node.key.name;
  }
  const name: unknown = fun.node.extra?.workletsMethodName;
  return typeof name === 'string' ? name : null;
}
