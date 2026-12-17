import { transformFromAstSync } from '@babel/core';
import type { Binding, NodePath } from '@babel/traverse';
import traverse from '@babel/traverse';
import type {
  FunctionExpression,
  Identifier,
  ImportDeclaration,
  ImportSpecifier,
  JSXAttribute,
} from '@babel/types';
import {
  assignmentExpression,
  cloneNode,
  directive,
  directiveLiteral,
  exportDefaultDeclaration,
  expressionStatement,
  file,
  identifier,
  importDeclaration,
  isIdentifier,
  isReturnStatement,
  memberExpression,
  program,
  stringLiteral,
} from '@babel/types';
import assert from 'assert';
import { dirname } from 'path';

import type { WorkletsPluginPass } from './types';
import {
  inlineModuleSpecifierPrefix,
  moduleScopeReservedNames,
  workletModuleDirective,
} from './types';
import { isRelease } from './utils';
import { appendWorkletSourceMap } from './workletFileSourceMap';

export function generateWorkletModuleSpecifier(
  moduleBindingsToImport: Set<Binding>,
  relativeBindingsToImport: Set<Binding>,
  factory: FunctionExpression,
  state: WorkletsPluginPass,
  reservedCaptures: Identifier[]
): string {
  const code = generateWorkletModule(
    moduleBindingsToImport,
    relativeBindingsToImport,
    factory,
    state,
    reservedCaptures
  );
  return (
    inlineModuleSpecifierPrefix + Buffer.from(code, 'utf8').toString('base64')
  );
}

function generateWorkletModule(
  moduleBindingsToImport: Set<Binding>,
  relativeBindingsToImport: Set<Binding>,
  factory: FunctionExpression,
  state: WorkletsPluginPass,
  reservedCaptures: Identifier[]
): string {
  const imports = [...moduleBindingsToImport, ...relativeBindingsToImport]
    .filter(
      (binding) =>
        (binding.path.isImportSpecifier() ||
          binding.path.isImportDefaultSpecifier()) &&
        binding.path.parentPath.isImportDeclaration()
    )
    .map((binding) => {
      const source = (binding.path.parentPath as NodePath<ImportDeclaration>)
        .node.source.value;
      return importDeclaration(
        [cloneNode(binding.path.node as ImportSpecifier, true)],
        stringLiteral(source)
      );
    });

  const statements = [...factory.body.body];
  const returnedWorklet = statements.pop();
  assert(
    isReturnStatement(returnedWorklet) && isIdentifier(returnedWorklet.argument)
  );
  const reservedImports = imports
    .map((declaration) => declaration.specifiers[0].local.name)
    .filter((name) => moduleScopeReservedNames.has(name));
  if (reservedImports.length > 0 || reservedCaptures.length > 0) {
    traverse(file(program([...imports, expressionStatement(factory)])), {
      Program(path) {
        for (const name of reservedImports) {
          path.scope.rename(name, path.scope.generateUid(name));
        }
      },
      FunctionExpression(path) {
        if (path.node === factory) {
          for (const { name } of reservedCaptures) {
            path.scope.rename(name, path.scope.generateUid(name));
          }
          path.stop();
        }
      },
    });
  }
  const recordModuleId = expressionStatement(
    assignmentExpression(
      '=',
      memberExpression(
        cloneNode(returnedWorklet.argument),
        identifier('__moduleId')
      ),
      memberExpression(identifier('module'), identifier('id'))
    )
  );
  if (factory.params.length === 0) {
    statements.push(recordModuleId);
  } else {
    factory.body.body.splice(factory.body.body.length - 1, 0, recordModuleId);
  }
  const newProg = program(
    [
      ...imports,
      ...(factory.params.length === 0
        ? [...statements, exportDefaultDeclaration(returnedWorklet.argument)]
        : [exportDefaultDeclaration(factory)]),
    ],
    [directive(directiveLiteral(workletModuleDirective))]
  );

  const withSourceMap = !isRelease(state);
  const transformed = transformFromAstSync(newProg, undefined, {
    filename: state.file.opts.filename,
    presets: [resolvePresetTypescript()],
    plugins: [stripJsxDevAttributesPlugin],
    ast: false,
    babelrc: false,
    configFile: false,
    comments: false,
    sourceMaps: withSourceMap,
    sourceFileName: state.file.opts.filename ?? undefined,
  });
  const transformedProg = transformed?.code;

  assert(transformedProg, '[Worklets] `transformedProg` is undefined.');

  return withSourceMap && transformed?.map
    ? appendWorkletSourceMap(transformedProg, transformed.map)
    : transformedProg;
}

function resolvePresetTypescript(): string {
  try {
    return require.resolve('@babel/preset-typescript');
  } catch {
    return require.resolve('@babel/preset-typescript', {
      paths: [dirname(require.resolve('react-native-worklets/package.json'))],
    });
  }
}

const stripJsxDevAttributesPlugin = {
  name: 'worklets-strip-jsx-dev-attributes',
  visitor: {
    JSXAttribute(path: NodePath<JSXAttribute>) {
      const name = path.node.name;

      if (name.type !== 'JSXIdentifier') {
        return;
      }

      if (name.name !== '__self' && name.name !== '__source') {
        return;
      }

      path.remove();
    },
  },
};
