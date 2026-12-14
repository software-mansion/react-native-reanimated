import { transformFromAstSync } from '@babel/core';
import type { Binding, NodePath } from '@babel/traverse';
import type {
  FunctionExpression,
  ImportDeclaration,
  ImportSpecifier,
  JSXAttribute,
  Statement,
} from '@babel/types';
import {
  assignmentExpression,
  cloneNode,
  directive,
  directiveLiteral,
  exportDefaultDeclaration,
  expressionStatement,
  identifier,
  importDeclaration,
  callExpression,
  isIdentifier,
  isReturnStatement,
  memberExpression,
  program,
  stringLiteral,
  variableDeclaration,
  variableDeclarator,
} from '@babel/types';
import assert from 'assert';
import { readFileSync, renameSync, rm, writeFileSync } from 'fs';
import { dirname, resolve } from 'path';

import { createImportPathLiteral } from './imports';
import type { WorkletsPluginPass } from './types';
import {
  generatedWorkletsDir,
  inlineModuleSpecifierPrefix,
  moduleScopeReservedNames,
  workletModuleDirective,
  workletModuleIdBinding,
} from './types';
import { isRelease } from './utils';
import { appendWorkletSourceMap } from './workletFileSourceMap';

export function generateWorkletModule(
  moduleBindingsToImport: Set<Binding>,
  relativeBindingsToImport: Set<Binding>,
  factory: FunctionExpression,
  workletHash: number,
  state: WorkletsPluginPass,
  takenNames: Set<string>
): string {
  const imports = [...moduleBindingsToImport, ...relativeBindingsToImport]
    .filter(
      (binding) =>
        (binding.path.isImportSpecifier() ||
          (binding.path.isImportDefaultSpecifier() &&
            (state.inlineModules || moduleBindingsToImport.has(binding)))) &&
        binding.path.parentPath.isImportDeclaration()
    )
    .map((binding) => {
      const source = (binding.path.parentPath as NodePath<ImportDeclaration>)
        .node.source.value;
      return importDeclaration(
        [cloneNode(binding.path.node as ImportSpecifier, true)],
        !state.inlineModules && source.startsWith('.')
          ? createImportPathLiteral(source, state)
          : stringLiteral(source)
      );
    });

  const statements = [...factory.body.body];
  const returnedWorklet = statements.pop();
  assert(
    isReturnStatement(returnedWorklet) && isIdentifier(returnedWorklet.argument)
  );
  const importsAndBindings: Statement[] = imports;
  const directives = [];
  let wrapFactory = false;
  if (state.inlineModules) {
    takenNames.add(returnedWorklet.argument.name);
    const freshName = (base: string) => {
      let name = base;
      while (takenNames.has(name)) {
        name = `_${name}`;
      }
      takenNames.add(name);
      return name;
    };
    for (const declaration of imports) {
      const local = declaration.specifiers[0].local;
      if (moduleScopeReservedNames.has(local.name)) {
        const alias = freshName(local.name);
        factory.body.body.unshift(
          variableDeclaration('const', [
            variableDeclarator(identifier(local.name), identifier(alias)),
          ])
        );
        local.name = alias;
        wrapFactory = true;
      }
    }
    const moduleIdBinding = freshName(workletModuleIdBinding);
    const readModuleId = variableDeclaration('const', [
      variableDeclarator(
        identifier(moduleIdBinding),
        memberExpression(identifier('module'), identifier('id'))
      ),
    ]);
    const recordModuleId = expressionStatement(
      assignmentExpression(
        '=',
        memberExpression(
          cloneNode(returnedWorklet.argument),
          identifier('__moduleId')
        ),
        identifier(moduleIdBinding)
      )
    );
    importsAndBindings.push(readModuleId);
    directives.push(directive(directiveLiteral(workletModuleDirective)));
    if (factory.params.length === 0 && !wrapFactory) {
      statements.push(recordModuleId);
    } else {
      factory.body.body.splice(factory.body.body.length - 1, 0, recordModuleId);
    }
  }
  const newProg = program(
    [
      ...importsAndBindings,
      ...(factory.params.length === 0 && !wrapFactory
        ? [...statements, exportDefaultDeclaration(returnedWorklet.argument)]
        : [
            exportDefaultDeclaration(
              factory.params.length === 0
                ? callExpression(factory, [])
                : factory
            ),
          ]),
    ],
    directives
  );

  const transformed = transformFromAstSync(newProg, undefined, {
    filename: state.file.opts.filename,
    presets: [resolvePresetTypescript()],
    plugins: [stripJsxDevAttributesPlugin],
    ast: false,
    babelrc: false,
    configFile: false,
    comments: false,
    sourceMaps:
      !state.opts.disableSourceMaps &&
      (!state.inlineModules || !isRelease(state)),
    sourceFileName: state.file.opts.filename ?? undefined,
  });
  const transformedProg = transformed?.code;

  assert(transformedProg, '[Worklets] `transformedProg` is undefined.');

  const withSourceMap = transformed?.map
    ? appendWorkletSourceMap(transformedProg, transformed.map)
    : transformedProg;

  if (state.inlineModules) {
    return (
      inlineModuleSpecifierPrefix +
      Buffer.from(withSourceMap).toString('base64')
    );
  }
  const filesDirPath = resolve(
    dirname(require.resolve('react-native-worklets/package.json')),
    generatedWorkletsDir
  );
  const dedicatedFilePath = resolve(filesDirPath, `${workletHash}.js`);
  const output = process.env.WORKLETS_WRITE_ORIGIN
    ? `// __workletOrigin: ${state.file.opts.filename ?? 'unknown'}\n${withSourceMap}`
    : withSourceMap;

  writeFileAtomically(dedicatedFilePath, output);
  return `react-native-worklets/${generatedWorkletsDir}/${workletHash}.js`;
}

function writeFileAtomically(filePath: string, content: string) {
  const tempFilePath = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(tempFilePath, content);
  } catch (error) {
    rm(tempFilePath, { force: true }, () => {});
    throw error;
  }
  try {
    renameSync(tempFilePath, filePath);
  } catch (error) {
    rm(tempFilePath, { force: true }, () => {});
    if (!isSameFileAfterFailedReplaceOnWindows(error, filePath, content)) {
      throw error;
    }
  }
}

function isSameFileAfterFailedReplaceOnWindows(
  error: unknown,
  filePath: string,
  content: string
) {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return (
    process.platform === 'win32' &&
    (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') &&
    fileHasContent(filePath, content)
  );
}

function fileHasContent(filePath: string, content: string) {
  try {
    return readFileSync(filePath, 'utf8') === content;
  } catch {
    return false;
  }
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
