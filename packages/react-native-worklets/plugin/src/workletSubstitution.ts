import type { NodePath } from '@babel/core';
import type {
  CallExpression,
  Directive,
  MemberExpression,
  ObjectMethod,
} from '@babel/types';
import {
  isBlockStatement,
  isDirectiveLiteral,
  objectProperty,
} from '@babel/types';

import type { WorkletsPluginPass } from './types';
import { WorkletizableFunction } from './types';
import { replaceWithFactoryCall } from './utils';
import { makeWorkletFactoryCall } from './workletFactoryCall';

/** @returns `true` if the function was workletized, `false` otherwise. */
export function processIfWithWorkletDirective(
  path: NodePath<WorkletizableFunction>,
  state: WorkletsPluginPass
): boolean {
  if (!isBlockStatement(path.node.body)) {
    // If the function body is not a block statement we can safely assume that it's not a worklet
    // since it's the case of an arrow function with immediate return
    // eg. `const foo = () => 1;`
    return false;
  }
  if (!hasWorkletDirective(path.node.body.directives)) {
    return false;
  }
  processWorklet(path, state);
  return true;
}

/**
 * Replaces
 *
 * - `FunctionDeclaration`,
 * - `FunctionExpression`,
 * - `ArrowFunctionExpression`
 * - `ObjectMethod`
 *
 * With a workletized version of itself.
 */
export function processWorklet(
  path: NodePath<WorkletizableFunction>,
  state: WorkletsPluginPass
): void {
  path.traverse(
    {
      // @ts-expect-error TypeScript doesn't like this syntax here.
      [WorkletizableFunction](
        subPath: NodePath<WorkletizableFunction>,
        passedState: WorkletsPluginPass
      ): void {
        processIfWithWorkletDirective(subPath, passedState);
      },
    },
    state
  );

  const workletFactoryCall = makeWorkletFactoryCall(path, state);

  substituteWorkletWithWorkletFactoryCall(path, workletFactoryCall);

  // We recrawl the program parent scope to ensure that all variables are
  // properly resolved after the substitution.
  path.scope.getProgramParent().crawl();
}

function hasWorkletDirective(directives: Directive[]): boolean {
  return directives.some(
    (directive) =>
      isDirectiveLiteral(directive.value) && directive.value.value === 'worklet'
  );
}

function substituteWorkletWithWorkletFactoryCall(
  path: NodePath<WorkletizableFunction>,
  workletFactoryCall: CallExpression | MemberExpression
): void {
  if (path.isObjectMethod()) {
    substituteObjectMethodWithObjectProperty(path, workletFactoryCall);
  } else {
    const name = 'id' in path.node ? path.node.id?.name : undefined;
    replaceWithFactoryCall(path, name, workletFactoryCall);
  }
}

export function substituteObjectMethodWithObjectProperty(
  path: NodePath<ObjectMethod>,
  workletFactoryCall: CallExpression | MemberExpression
): void {
  const replacement = objectProperty(
    path.node.key,
    workletFactoryCall,
    path.node.computed
  );
  path.replaceWith(replacement);
}
