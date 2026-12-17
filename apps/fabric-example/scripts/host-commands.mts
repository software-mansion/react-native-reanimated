import path from 'node:path';

export interface HostCommand {
  command: string;
  args: string[];
  // Set on Windows, where `args` is already a complete `cmd.exe` command line
  // and must reach it unchanged.
  windowsVerbatimArguments: boolean;
}

// Node refuses to start `.cmd`/`.bat` files without `cmd.exe` on Windows, and
// `shell: true` joins the args into a shell command line without escaping
// them. So `cmd.exe` is started here directly, the same way Node does it for
// `shell: true`, and every value is checked before it becomes shell syntax.
// The allowed characters have no meaning to `cmd.exe` or to the batch file
// that re-parses them through `%*`.
const SAFE_WINDOWS_ARG = /^[A-Za-z0-9_.:=/\\+@-]+$/;
// Inside quotes only `%` (variable expansion) and `"` stay special, and `"`
// cannot appear in a Windows path.
const UNSAFE_WINDOWS_PATH = /["%!\r\n]/;

function windowsCommand(executable: string, args: string[]): HostCommand {
  if (UNSAFE_WINDOWS_PATH.test(executable)) {
    throw new Error(
      `Refusing to run ${JSON.stringify(executable)} through cmd.exe: the path contains a character cmd.exe would interpret.`
    );
  }
  for (const arg of args) {
    if (!SAFE_WINDOWS_ARG.test(arg)) {
      throw new Error(
        `Refusing to pass ${JSON.stringify(arg)} to ${path.win32.basename(executable)} through cmd.exe: only letters, digits and _ . : = / \\ + @ - are allowed.`
      );
    }
  }
  const commandLine = [`"${executable}"`, ...args].join(' ');
  return {
    command: process.env.ComSpec ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${commandLine}"`],
    windowsVerbatimArguments: true,
  };
}

export function yarnCommand(
  args: string[],
  platform: NodeJS.Platform = process.platform
): HostCommand {
  return platform === 'win32'
    ? windowsCommand('yarn.cmd', args)
    : { command: 'yarn', args, windowsVerbatimArguments: false };
}

export function gradleWrapperCommand(
  androidDir: string,
  args: string[],
  platform: NodeJS.Platform = process.platform
): HostCommand {
  if (platform === 'win32') {
    return windowsCommand(path.win32.join(androidDir, 'gradlew.bat'), args);
  }
  return {
    command: path.posix.join(androidDir, 'gradlew'),
    args,
    windowsVerbatimArguments: false,
  };
}
