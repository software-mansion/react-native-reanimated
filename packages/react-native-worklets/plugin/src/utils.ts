import type { NodePath } from '@babel/traverse';
import type { CallExpression, MemberExpression } from '@babel/types';
import {
  identifier,
  isExportNamedDeclaration,
  isScopable,
  variableDeclaration,
  variableDeclarator,
} from '@babel/types';

import type { WorkletsPluginPass } from './types';

export function isRelease(state: WorkletsPluginPass) {
  const releasePattern = /(prod|release|stag[ei])/i;
  const developmentPattern = /dev/i;
  const envName = state.file.opts.envName;
  if (envName) {
    if (envName.match(releasePattern)) {
      return true;
    }
    if (envName.match(developmentPattern)) {
      return false;
    }
  }
  return !!(
    process.env.BABEL_ENV?.match(releasePattern) ||
    process.env.NODE_ENV?.match(releasePattern)
  );
}

export function isStrictGlobal(state: WorkletsPluginPass) {
  return state.opts.strictGlobal ?? !!state.opts.bundleMode;
}

/**
 * This function replaces the node with a factory call while making sure that
 * it's a legal operation. If the node cannot be simply replaced with a factory
 * call, it will be replaced with a variable declaration.
 *
 * For example:
 *
 * ```ts
 * const foo = function () {
 *   'worklet';
 *   return 1;
 * };
 * ```
 *
 * Becomes
 *
 * ```ts
 * const foo = factoryCall();
 * ```
 *
 * But:
 *
 * ```ts
 * export function foo() {
 *   'worklet';
 *   return 1;
 * }
 * ```
 *
 * Becomes
 *
 * ```ts
 * export const foo = factoryCall();
 * ```
 */
export function replaceWithFactoryCall(
  toReplace: NodePath<unknown>,
  name: string | undefined,
  factoryCall: CallExpression | MemberExpression
) {
  if (!name || !needsDeclaration(toReplace)) {
    toReplace.replaceWith(factoryCall);
  } else {
    const replacement = variableDeclaration('const', [
      variableDeclarator(identifier(name), factoryCall),
    ]);
    toReplace.replaceWith(replacement);
  }
}

function needsDeclaration(nodePath: NodePath<unknown>): boolean {
  return (
    isScopable(nodePath.parent) || isExportNamedDeclaration(nodePath.parent)
  );
}
