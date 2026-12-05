import type { NodePath } from '@babel/traverse';
import {
  type ClassMethod,
  classProperty,
  cloneNode,
  functionExpression,
  isFunctionParameter,
  isIdentifier,
} from '@babel/types';

export function processIfWorkletMethod(path: NodePath<ClassMethod>) {
  if (path.node.kind !== 'method') {
    return;
  }

  if (path.node.body.directives.some((d) => d.value.value === 'worklet')) {
    const method = functionExpression(
      null,
      path.node.params.filter((p) => isFunctionParameter(p)),
      path.node.body,
      path.node.generator,
      path.node.async
    );
    if (!path.node.computed && isIdentifier(path.node.key)) {
      method.extra = {
        ...method.extra,
        workletsMethodName: path.node.key.name,
      };
    }
    path.replaceWith(
      classProperty(
        cloneNode(path.node.key, true),
        method,
        null,
        null,
        path.node.computed,
        path.node.static
      )
    );
  }
}
