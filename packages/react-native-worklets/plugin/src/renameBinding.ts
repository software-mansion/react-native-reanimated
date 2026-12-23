import type { NodePath } from '@babel/core';
import type {
  AssignmentExpression,
  ForXStatement,
  Function as BabelFunction,
  Identifier,
  JSXIdentifier,
  ObjectProperty,
} from '@babel/types';
import { getBindingIdentifiers } from '@babel/types';

type Scope = NodePath['scope'];

type Renaming = { oldName: string; newName: string };

export function renameBinding(
  scope: Scope,
  oldName: string,
  newName: string = scope.generateUid(oldName)
): void {
  const binding = scope.getBinding(oldName);
  scope.path.traverse({
    Function(path) {
      if (
        path.scope !== scope &&
        declaresInBodyOnly(path, oldName) &&
        path.scope.parent.getBinding(oldName) === binding
      ) {
        for (const param of path.get('params')) {
          param.traverse(renameReferencesVisitor, { oldName, newName });
        }
      }
    },
  });
  scope.rename(oldName, newName);
}

const renameReferencesVisitor = {
  Scope(path: NodePath, { oldName }: Renaming) {
    if (path.scope.path === path && path.scope.hasOwnBinding(oldName)) {
      path.skip();
    }
  },
  ObjectProperty(path: NodePath<ObjectProperty>, { oldName }: Renaming) {
    const { node } = path;
    if (
      node.shorthand &&
      node.key.type === 'Identifier' &&
      node.key.name === oldName
    ) {
      node.shorthand = false;
      if (node.extra?.shorthand) {
        node.extra.shorthand = false;
      }
    }
  },
  ReferencedIdentifier(
    { node }: NodePath<Identifier | JSXIdentifier>,
    { oldName, newName }: Renaming
  ) {
    if (node.name === oldName) {
      node.name = newName;
    }
  },
  'AssignmentExpression|ForXStatement'(
    { node }: NodePath<AssignmentExpression | ForXStatement>,
    { oldName, newName }: Renaming
  ) {
    if (node.left.type === 'VariableDeclaration') {
      return;
    }
    for (const identifier of getBindingIdentifiers(node.left, true)[oldName] ??
      []) {
      identifier.name = newName;
    }
  },
};

function declaresInBodyOnly(
  path: NodePath<BabelFunction>,
  name: string
): boolean {
  const binding = path.scope.getOwnBinding(name);
  return (
    binding !== undefined &&
    binding.kind !== 'local' &&
    !path.node.params.some((param) => name in getBindingIdentifiers(param))
  );
}
