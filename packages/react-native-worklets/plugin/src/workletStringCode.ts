import type { BabelFileResult, NodePath, PluginItem } from '@babel/core';
import { traverse } from '@babel/core';
import generate from '@babel/generator';
import type { GeneratorOptions } from '@babel/generator';
import type {
  File as BabelFile,
  Identifier,
  VariableDeclaration,
} from '@babel/types';
import {
  assertBlockStatement,
  blockStatement,
  callExpression,
  functionExpression,
  getBindingIdentifiers,
  identifier,
  isArrowFunctionExpression,
  isBlockStatement,
  isExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isObjectMethod,
  isProgram,
  isVariableDeclaration,
  memberExpression,
  numericLiteral,
  objectPattern,
  objectProperty,
  restElement,
  returnStatement,
  thisExpression,
  variableDeclaration,
  variableDeclarator,
} from '@babel/types';
import { decode, encode } from '@jridgewell/sourcemap-codec';
import { strict as assert } from 'assert';
import * as convertSourceMap from 'convert-source-map';

import { renameBinding } from './renameBinding';
import { workletTransformSync } from './transform';
import type { WorkletizableFunction, WorkletsPluginPass } from './types';
import { workletClassFactorySuffix } from './types';
import { isRelease } from './utils';

const MOCK_SOURCE_MAP = 'mock source map';

export function buildWorkletString(
  fun: BabelFile,
  state: WorkletsPluginPass,
  closureVariables: Array<Identifier>,
  workletName: string,
  inputMap: BabelFileResult['map']
): Array<string | null | undefined> {
  restoreRecursiveCalls(fun, workletName);

  const draftExpression =
    fun.program.body.find((obj) => isFunctionDeclaration(obj)) ||
    fun.program.body.find((obj) => isExpressionStatement(obj));

  assert(draftExpression, '`draftExpression` is undefined.');

  const expression = isFunctionDeclaration(draftExpression)
    ? draftExpression
    : draftExpression.expression;

  assert(
    'params' in expression,
    "'params' property is undefined in 'expression'"
  );
  assert(
    isBlockStatement(expression.body),
    '`expression.body` is not a `BlockStatement`'
  );

  const parsedClasses = new Set<string>();

  if (!state.opts.disableWorkletClasses) {
    traverse(fun, {
      NewExpression(path) {
        if (!isIdentifier(path.node.callee)) {
          return;
        }
        const constructorName = path.node.callee.name;
        if (
          !closureVariables.some(
            (variable) => variable.name === constructorName
          ) ||
          parsedClasses.has(constructorName)
        ) {
          return;
        }
        const index = closureVariables.findIndex(
          (variable) => variable.name === constructorName
        );
        closureVariables.splice(index, 1);
        const workletClassFactoryName =
          constructorName + workletClassFactorySuffix;
        closureVariables.push(identifier(workletClassFactoryName));

        assertBlockStatement(expression.body);
        expression.body.body.unshift(
          variableDeclaration('const', [
            variableDeclarator(
              identifier(constructorName),
              callExpression(identifier(workletClassFactoryName), [])
            ),
          ])
        );
        parsedClasses.add(constructorName);
      },
    });
  }

  const workletFunction = functionExpression(
    identifier(workletName),
    expression.params,
    expression.body,
    expression.generator,
    expression.async
  );

  traverse(fun, {
    Directive(path) {
      path.remove();
    },
  });

  assert(inputMap, '`inputMap` is undefined.');

  const includeSourceMap = !(isRelease(state) || state.opts.disableSourceMaps);

  const { code, map } = generate(workletFunction, {
    sourceMaps: includeSourceMap,
    inputSourceMap: inputMap,
  } as GeneratorOptions);

  const transformed = workletTransformSync(code, {
    filename: state.file.opts.filename,
    extraPlugins: [
      getClosurePlugin(closureVariables, parsedClasses.size),
      ...(state.opts.extraPlugins ?? []),
    ],
    extraPresets: state.opts.extraPresets,
    compact: true,
    sourceMaps: includeSourceMap,
    inputSourceMap: map ?? undefined,
    ast: false,
    babelrc: false,
    configFile: false,
    comments: false,
  });

  assert(transformed, '`transformed` is null.');

  let sourceMap;
  if (includeSourceMap) {
    if (shouldMockSourceMap()) {
      sourceMap = MOCK_SOURCE_MAP;
    } else {
      sourceMap = convertSourceMap.fromObject(transformed.map).toObject();
      // sourcesContent field contains a full source code of the file which contains the worklet
      // and is not needed by the source map interpreter in order to symbolicate a stack trace.
      // Therefore, we remove it to reduce the bandwith and avoid sending it potentially multiple times
      // in files that contain multiple worklets. Along with sourcesContent.
      delete sourceMap.sourcesContent;
      sourceMap = shiftFirstLine(sourceMap, 1);
    }
  }

  const wrappedCode = `(${transformed.code})`;

  return [wrappedCode, JSON.stringify(sourceMap)];
}

export function shiftFirstLine<T extends { mappings: string }>(
  map: T,
  columns: number
): T {
  const lines = decode(map.mappings);
  for (const segment of lines[0] ?? []) {
    segment[0] += columns;
  }
  return { ...map, mappings: encode(lines) };
}

/**
 * Function that restores recursive calls after the name of the worklet has
 * changed.
 */
function restoreRecursiveCalls(file: BabelFile, newName: string): void {
  traverse(file, {
    FunctionExpression(path) {
      if (!path.node.id) {
        // Function wasn't named, hence it couldn't have had recursive calls by its name.
        path.stop();
        return;
      }
      const oldName = path.node.id.name;
      const scope = path.scope;
      renameBinding(scope, oldName, newName);
    },
  });
}

function shouldMockSourceMap() {
  // We don't want to pollute tests with source maps so we mock it
  // for all tests (except one)
  return process.env.WORKLETS_JEST_SHOULD_MOCK_SOURCE_MAP === '1';
}

function prependClosure(
  path: NodePath<WorkletizableFunction>,
  closureVariables: Array<Identifier>,
  closureDeclaration: VariableDeclaration
) {
  if (closureVariables.length === 0 || !isProgram(path.parent)) {
    return;
  }

  if (!isExpression(path.node.body)) {
    path.node.body.body.unshift(closureDeclaration);
  }
}

function moveParametersAfterPrelude(
  path: NodePath<WorkletizableFunction>,
  preludeLength: number
) {
  if (preludeLength === 0 || !isProgram(path.parent)) {
    return;
  }
  const body = path.node.body;
  assertBlockStatement(body);
  const prelude = body.body.slice(0, preludeLength);
  const preludeNames = new Set(
    prelude.flatMap((statement) =>
      isVariableDeclaration(statement)
        ? statement.declarations.flatMap((declarator) =>
            Object.keys(getBindingIdentifiers(declarator.id))
          )
        : []
    )
  );
  let readsPrelude = false;
  for (const param of path.get('params')) {
    param.traverse({
      Identifier(identifierPath) {
        if (
          identifierPath.isReferencedIdentifier() &&
          preludeNames.has(identifierPath.node.name)
        ) {
          readsPrelude = true;
          identifierPath.stop();
        }
      },
    });
  }
  if (!readsPrelude) {
    return;
  }
  const args = path.scope.generateUidIdentifier('args');
  const original = functionExpression(
    null,
    path.node.params,
    blockStatement(body.body.slice(preludeLength)),
    path.node.generator,
    path.node.async
  );
  const call = callExpression(memberExpression(original, identifier('apply')), [
    thisExpression(),
    args,
  ]);
  path.node.params = [restElement(args)];
  path.node.generator = false;
  path.node.async = false;
  body.body = [...prelude, returnStatement(call)];
}

function prependRecursiveDeclaration(path: NodePath<WorkletizableFunction>) {
  if (
    isProgram(path.parent) &&
    !isArrowFunctionExpression(path.node) &&
    !isObjectMethod(path.node) &&
    path.node.id &&
    path.scope.parent
  ) {
    const hasRecursiveCalls =
      path.scope.parent.bindings[path.node.id.name]?.references > 0;
    if (hasRecursiveCalls) {
      path.node.body.body.unshift(
        variableDeclaration('const', [
          variableDeclarator(
            identifier(path.node.id.name),
            memberExpression(thisExpression(), identifier('_recur'))
          ),
        ])
      );
    }
  }
}

/** Prepends necessary closure variables to the worklet function. */
function getClosurePlugin(
  closureVariables: Array<Identifier>,
  classDeclarationCount: number
): PluginItem {
  const closureDeclaration = variableDeclaration('let', [
    variableDeclarator(
      objectPattern(
        closureVariables.map((variable, index) =>
          objectProperty(numericLiteral(index), identifier(variable.name))
        )
      ),
      memberExpression(thisExpression(), identifier('__closure'))
    ),
  ]);

  return {
    visitor: {
      'FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod':
        (path: NodePath<WorkletizableFunction>) => {
          const bodyLength = isBlockStatement(path.node.body)
            ? path.node.body.body.length
            : 0;
          prependClosure(path, closureVariables, closureDeclaration);
          prependRecursiveDeclaration(path);
          if (isBlockStatement(path.node.body)) {
            moveParametersAfterPrelude(
              path,
              path.node.body.body.length - bodyLength + classDeclarationCount
            );
          }
        },
    },
  };
}
