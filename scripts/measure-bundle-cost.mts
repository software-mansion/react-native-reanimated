import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const MONOREPO_ROOT = path.resolve(import.meta.dirname, '..');
const FABRIC_APP = path.join(MONOREPO_ROOT, 'apps', 'fabric-example');

const METRO_CONFIG = path.join(
  import.meta.dirname,
  'measure-bundle-cost.metro.cjs'
);
const HERMESC = path.join(
  MONOREPO_ROOT,
  'node_modules/hermes-compiler/hermesc',
  process.platform === 'darwin' ? 'osx-bin' : 'linux64-bin',
  'hermesc'
);
const LIBRARIES = ['react-native-worklets', 'react-native-reanimated'];

function fail(message: string): never {
  throw new Error(message);
}

interface Args {
  platforms: string[];
  json: boolean;
  keep: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    platforms: [],
    json: false,
    keep: false,
    help: false,
  };
  for (const a of argv) {
    if (a === '--json') args.json = true;
    else if (a === '--keep') args.keep = true;
    else if (a === '-h' || a === '--help') {
      args.help = true;
      return args;
    } else if (a.startsWith('--platform=')) {
      args.platforms = a.slice('--platform='.length).split(',').filter(Boolean);
    } else if (!a.startsWith('-')) {
      args.platforms.push(a);
    } else {
      fail(`Unknown argument: ${a}\nRun with --help for usage.`);
    }
  }
  if (args.platforms.length === 0) args.platforms = ['ios'];
  return args;
}

function printHelp(): void {
  console.log(
    `Measure per-library Hermes bytecode cost of the fabric example app.

Usage:
  node scripts/measure-bundle-cost.mts [options] [platforms...]

Options:
  --platform=<ios,android>   Platform(s) to bundle (default: ios). May also be
                             passed as positional args.
  --json                     Emit machine-readable JSON instead of a table.
  --keep                     Keep the generated bundle artifacts.
  -h, --help                 Show this help.`
  );
}

function run(command: string, args: string[], env = {}): void {
  const res = spawnSync(command, args, {
    cwd: FABRIC_APP,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, ...env },
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(
      `${command} ${args[0]} failed with exit code ${res.status}`
    );
  }
}

function buildBytecode(
  platform: string,
  outDir: string,
  omit: string = ''
): Buffer {
  const bundle = path.join(
    outDir,
    `${platform}${omit && `-without-${omit}`}.js`
  );
  const bytecode = `${bundle}.hbc`;
  console.error(`• building ${path.basename(bundle)}…`);
  run(
    'yarn',
    [
      'react-native',
      'bundle',
      '--config',
      METRO_CONFIG,
      '--entry-file',
      'App.tsx',
      '--platform',
      platform,
      '--bundle-output',
      bundle,
      '--dev=false',
      '--minify=true',
      ...(omit ? [] : ['--reset-cache']),
    ],
    { WORKLETS_WRITE_ORIGIN: '1', BUNDLE_COST_OMIT: omit }
  );
  run(HERMESC, [
    '-O',
    '-w',
    '-emit-binary',
    '-output-source-map',
    '-out',
    bytecode,
    bundle,
  ]);
  return fs.readFileSync(bytecode);
}

function measure(platform: string, outDir: string): Result {
  const full = buildBytecode(platform, outDir);
  const groups: Record<string, number> = {};
  for (const library of LIBRARIES) {
    groups[library] =
      full.length - buildBytecode(platform, outDir, library).length;
  }
  return { total: full.length, gzip: gzipSize(full), groups };
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MB`;
const pct = (n: number, total: number) =>
  `${total ? ((n / total) * 100).toFixed(1) : '0.0'}%`;
const gzipSize = (buf: Buffer) => zlib.gzipSync(buf, { level: 9 }).length;

interface Result {
  total: number;
  gzip: number;
  groups: Record<string, number>;
}

function printReport(title: string, result: Result): void {
  const { total, gzip, groups } = result;
  console.log(`\n${title}    total ${mb(total)} (${mb(gzip)} gzipped)`);
  const rows = Object.entries(groups).sort((a, b) => b[1] - a[1]);
  for (const [label, size] of rows) {
    console.log(
      `  ${label.padEnd(26)} ${mb(size).padStart(9)}  ${pct(size, total).padStart(6)}`
    );
  }
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reanimated-bundle-cost-'));

  const report: Record<string, Result> = {};
  try {
    for (const platform of args.platforms) {
      report[platform] = measure(platform, tmp);
    }
  } finally {
    if (args.keep) console.error(`\nartifacts kept in ${tmp}`);
    else fs.rmSync(tmp, { recursive: true, force: true });
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const [title, result] of Object.entries(report)) {
      printReport(title, result);
    }
  }
}

main();
