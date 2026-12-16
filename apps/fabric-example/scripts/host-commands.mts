import path from 'node:path';

export interface HostCommand {
  command: string;
  args: string[];
  // Node refuses to start `.cmd`/`.bat` files without a shell on Windows.
  shell: boolean;
}

// With `shell: true` Node 24 warns (DEP0190) when args are passed separately,
// so on Windows the whole command line is built here and `args` stays empty.
function windowsShellCommand(executable: string, args: string[]): HostCommand {
  return { command: [executable, ...args].join(' '), args: [], shell: true };
}

export function yarnCommand(
  args: string[],
  platform: NodeJS.Platform = process.platform
): HostCommand {
  return platform === 'win32'
    ? windowsShellCommand('yarn.cmd', args)
    : { command: 'yarn', args, shell: false };
}

export function gradleWrapperCommand(
  androidDir: string,
  args: string[],
  platform: NodeJS.Platform = process.platform
): HostCommand {
  if (platform === 'win32') {
    // Quoted because the shell splits the command line on whitespace.
    return windowsShellCommand(
      `"${path.win32.join(androidDir, 'gradlew.bat')}"`,
      args
    );
  }
  return {
    command: path.posix.join(androidDir, 'gradlew'),
    args,
    shell: false,
  };
}
