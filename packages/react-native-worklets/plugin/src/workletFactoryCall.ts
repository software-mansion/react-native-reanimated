import type { NodePath } from '@babel/core';
import type { CallExpression, MemberExpression } from '@babel/types';
import {
  callExpression,
  identifier,
  memberExpression,
  stringLiteral,
} from '@babel/types';

import { renameBinding } from './renameBinding';
import type { WorkletizableFunction, WorkletsPluginPass } from './types';
import { moduleScopeReservedNames } from './types';
import { makeWorkletFactory } from './workletFactory';

export function makeWorkletFactoryCall(
  path: NodePath<WorkletizableFunction>,
  state: WorkletsPluginPass
): CallExpression | MemberExpression {
  if (state.opts.bundleMode) {
    const program = path.scope.getProgramParent();
    for (const name of moduleScopeReservedNames) {
      if (program.hasOwnBinding(name)) {
        renameBinding(program, name);
      }
    }
    for (
      let scope = path.scope.parent;
      scope !== program;
      scope = scope.parent
    ) {
      if (scope.hasOwnBinding('require')) {
        renameBinding(scope, 'require');
      }
    }
  }

  const { factory, factoryCallParamPack, workletModuleSpecifier } =
    makeWorkletFactory(path, state);

  let factoryCall: CallExpression;
  if (workletModuleSpecifier !== undefined) {
    const workletModule = memberExpression(
      callExpression(identifier('require'), [
        stringLiteral(workletModuleSpecifier),
      ]),
      identifier('default')
    );
    if (factoryCallParamPack.elements.length === 0) {
      workletModule.loc = path.node.loc;
      return workletModule;
    }
    factoryCall = callExpression(workletModule, [factoryCallParamPack]);
  } else {
    factoryCall = callExpression(
      factory,
      factoryCallParamPack.elements.length > 0 ? [factoryCallParamPack] : []
    );
  }

  addStackTraceDataToWorkletFactory(path, factoryCall);

  const replacement = factoryCall;

  return replacement;
}

/*
  If for some reason the code of the worklet is so bad that it
  causes the worklet factory to crash, eg.:

  function foo() {
    'worklet'
    unexistingVariable;
  };

  Such function will cause the factory to crash on closure creation because
  of reference to `unexistingVariable`.
  
  With this we are able to give a meaningful stack trace - we use `start` twice on purpose, since
  crashing on the factory leads to its end on the stack trace - the closing bracket. It's more
  approachable this way, when it points to the start of the original function.
  */
function addStackTraceDataToWorkletFactory(
  path: NodePath<WorkletizableFunction>,
  workletFactoryCall: CallExpression
): void {
  const originalWorkletLocation = path.node.loc;
  if (originalWorkletLocation) {
    workletFactoryCall.callee.loc = {
      filename: originalWorkletLocation.filename,
      identifierName: originalWorkletLocation.identifierName,
      start: originalWorkletLocation.start,
      end: originalWorkletLocation.start,
    };
  }
}
