import type { NodePath } from '@babel/core';
import type { CallExpression, Expression } from '@babel/types';
import {
  isCallExpression,
  isIdentifier,
  isMemberExpression,
  isNewExpression,
  isNumericLiteral,
  isSequenceExpression,
  isStringLiteral,
  isV8IntrinsicIdentifier,
} from '@babel/types';

import type { Autoworkletization } from './autoworkletizationConfig';
import { addWorkletDirectivesToPath } from './directives';
import { forEachWorkletizableFunction } from './findWorklet';
import type { WorkletArgument } from './options';
import type { WorkletsPluginPass } from './types';

export function handleWorkletizableCallback(
  path: NodePath<CallExpression>,
  state: WorkletsPluginPass
): void {
  const callee = isSequenceExpression(path.node.callee)
    ? path.node.callee.expressions[path.node.callee.expressions.length - 1]
    : path.node.callee;

  const name =
    'name' in callee
      ? callee.name
      : 'property' in callee && 'name' in callee.property
        ? callee.property.name
        : undefined;
  if (name === undefined) {
    return;
  }

  const { functions, chains } = state.autoworkletization;
  const args = path.get('arguments');

  for (const { index, argument } of functions.get(name as string) ?? []) {
    if (index < args.length) {
      addDirectivesToArgument(args[index], argument, state);
    }
  }

  if (!isV8IntrinsicIdentifier(callee) && isChainCallback(callee, chains)) {
    args.forEach((arg) => addDirectivesToArgument(arg, 'function', state));
  }
}

function addDirectivesToArgument(
  arg: NodePath,
  argument: WorkletArgument,
  state: WorkletsPluginPass
): void {
  if (typeof argument === 'object') {
    addDirectivesToKeys(arg, argument.keys, state);
    return;
  }
  forEachWorkletizableFunction(
    arg,
    state,
    argument === 'function' || argument === 'functionOrObject',
    argument === 'object' || argument === 'functionOrObject',
    addWorkletDirectivesToPath
  );
}

function addDirectivesToKeys(
  config: NodePath,
  keys: string[] | 'all',
  state: WorkletsPluginPass
): void {
  if (!config.isObjectExpression()) {
    return;
  }
  for (const property of config.get('properties')) {
    if (
      !(property.isObjectMethod() || property.isObjectProperty()) ||
      property.node.computed
    ) {
      continue;
    }
    const key = property.node.key;
    const keyName = isIdentifier(key)
      ? key.name
      : isStringLiteral(key) || isNumericLiteral(key)
        ? String(key.value)
        : undefined;
    if (keyName === undefined || (keys !== 'all' && !keys.includes(keyName))) {
      continue;
    }
    if (property.isObjectMethod()) {
      if (property.node.kind === 'method') {
        addWorkletDirectivesToPath(property);
      }
    } else if (property.isObjectProperty()) {
      forEachWorkletizableFunction(
        property.get('value'),
        state,
        true,
        false,
        addWorkletDirectivesToPath
      );
    }
  }
}

function isChainCallback(
  callee: CallExpression['callee'],
  chains: Autoworkletization['chains']
): boolean {
  if (!isMemberExpression(callee) || !isIdentifier(callee.property)) {
    return false;
  }
  const method = callee.property.name;
  return chains.some(
    ({ roots, callbacks }) =>
      callbacks.has(method) && startsWithRoot(callee.object, roots)
  );
}

function startsWithRoot(exp: Expression, roots: Set<string>): boolean {
  const name = dottedName(
    isCallExpression(exp) || isNewExpression(exp) ? exp.callee : exp
  );
  if (name !== undefined && roots.has(name)) {
    return true;
  }
  return (
    isCallExpression(exp) &&
    isMemberExpression(exp.callee) &&
    startsWithRoot(exp.callee.object, roots)
  );
}

function dottedName(exp: CallExpression['callee']): string | undefined {
  if (isIdentifier(exp)) {
    return exp.name;
  }
  if (!isMemberExpression(exp) || exp.computed || !isIdentifier(exp.property)) {
    return undefined;
  }
  const object = dottedName(exp.object);
  return object === undefined ? undefined : `${object}.${exp.property.name}`;
}
