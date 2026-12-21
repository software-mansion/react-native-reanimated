import type { NodePath } from '@babel/core';
import type { Binding } from '@babel/traverse';
import type { ImportDeclaration } from '@babel/types';
import { posix, sep } from 'path';

export function isImport(binding: Binding): boolean {
  return (
    binding.kind === 'module' &&
    binding.constantViolations.length === 0 &&
    (binding.path.isImportSpecifier() ||
      binding.path.isImportDefaultSpecifier()) &&
    binding.path.parentPath.isImportDeclaration()
  );
}

export function isImportRelative(imported: Binding): boolean {
  return (
    imported.path.parentPath as NodePath<ImportDeclaration>
  ).node.source.value.startsWith('.');
}

export function canForwardModuleImport(
  moduleName: string,
  forwardableModuleNames: string[]
): boolean {
  return forwardableModuleNames.includes(moduleName);
}

export function canForwardRelativeImport(
  modulePath: string | undefined | null,
  relativePaths: string[]
): boolean {
  return (
    !!modulePath &&
    relativePaths.some((relativePath) =>
      matchesFilenameSegment(modulePath, relativePath)
    )
  );
}

function matchesFilenameSegment(
  filename: string,
  allowedPath: string
): boolean {
  const pkgSegments = allowedPath.split(posix.sep);
  let fileSegments = filename.split(sep);
  const lastNodeModules = fileSegments.lastIndexOf('node_modules');
  if (lastNodeModules !== -1) {
    fileSegments = fileSegments.slice(lastNodeModules + 1);
  }
  for (let i = 0; i <= fileSegments.length - pkgSegments.length; i++) {
    if (
      pkgSegments.every(
        (segment, segmentIndex) => fileSegments[i + segmentIndex] === segment
      )
    ) {
      return true;
    }
  }
  return false;
}

export const COMMON_FOLDER_NAMES = new Set([
  'app',
  'build',
  'cjs',
  'common',
  'commonjs',
  'components',
  'core',
  'dist',
  'esm',
  'helpers',
  'lib',
  'module',
  'modules',
  'shared',
  'source',
  'src',
  'utils',
]);

const warnedDangerousPaths = new Set<string>();

export function warnAboutDangerousRelativePaths(
  relativePaths: string[] | undefined,
  silenced: boolean | undefined
) {
  if (silenced || !relativePaths) {
    return;
  }
  for (const relativePath of relativePaths) {
    if (
      typeof relativePath !== 'string' ||
      warnedDangerousPaths.has(relativePath) ||
      !isDangerousRelativePath(relativePath)
    ) {
      continue;
    }
    warnedDangerousPaths.add(relativePath);
    console.warn(getDangerousRelativePathWarning(relativePath));
  }
}

export function isDangerousRelativePath(relativePath: string) {
  const segments = relativePath.split(posix.sep);
  return (
    relativePath.length > 0 &&
    segments.every((segment) => COMMON_FOLDER_NAMES.has(segment))
  );
}

function getDangerousRelativePathWarning(relativePath: string) {
  return (
    `[Worklets] \`importForwarding.relativePaths\` contains '${relativePath}', which has only common folder names. ` +
    `It can also match folders inside packages in node_modules, for example 'node_modules/<package>/${relativePath}', ` +
    `and the relative imports inside their worklets get forwarded too, which can crash the app. ` +
    `Use a path that only your code has. ` +
    `Set the \`silenceDangerousPathsWarning\` plugin option to \`true\` to hide this warning. ` +
    `See https://docs.swmansion.com/react-native-worklets/docs/worklets-plugin/plugin-options/#importforwardingrelativepaths`
  );
}
