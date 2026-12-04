import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as tar from 'tar';

const METRO_VERSION = '0.88.0';
const VENDOR_REVISION = 1;
const PUBLISHED_INTEGRITY: Record<string, string> = {
  metro:
    'sha512-hmgQ/mnZI/JkJYNZlMgQig6SDSSKZc9v7alkxmIuMX+jSpDn9KcqCGWH+o66EP6XE7cj+/FESKuVkQbjcv5gtg==',
  'metro-config':
    'sha512-J78Z/WzgxM5gJtAOqYoNs2ExhJ8kLjE9VN9OA+MK1AEmINBcI9yb7pn8pHADEmQAB7LHUZmONo/D5a9+lK5Ziw==',
  'metro-runtime':
    'sha512-iOfgKcBctX+spDCqxp/PTp8WEW9t12QUkEacOdBPd8SzyEkTTH+qrUvYzX9qHYeY8lxqZqJ+4e71Dyn9e1v3rQ==',
};
const PACKAGES = Object.keys(PUBLISHED_INTEGRITY);
const VENDOR_DIR = import.meta.dirname;
const CHANGES_DIR = path.join(VENDOR_DIR, 'changes');
const REGISTRY = 'https://registry.npmjs.org';
const FIXED_MTIME = new Date('2000-01-01T00:00:00Z');
const FILE_MODE = 0o644;

async function main() {
  for (const name of PACKAGES) {
    const output = await vendorPackage(name);
    console.log(`${name}: ${path.relative(process.cwd(), output)}`);
  }
}

async function vendorPackage(name: string): Promise<string> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `vendored-${name}-`));
  try {
    const original = path.join(workDir, 'original.tgz');
    fs.writeFileSync(original, await downloadVerifiedTarball(name));
    await tar.extract({ file: original, cwd: workDir });
    const packageDir = path.join(workDir, 'package');
    applyChanges(name, packageDir);
    const output = path.join(VENDOR_DIR, vendoredFileName(name));
    await packDeterministically(workDir, output);
    return output;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function downloadVerifiedTarball(name: string): Promise<Buffer> {
  const url = `${REGISTRY}/${name}/-/${name}-${METRO_VERSION}.tgz`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `[Worklets] ${url}: ${response.status} ${response.statusText}.`
    );
  }
  const tarball = Buffer.from(await response.arrayBuffer());
  const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
  if (integrity !== PUBLISHED_INTEGRITY[name]) {
    throw new Error(
      `[Worklets] ${name}@${METRO_VERSION}: integrity mismatch (${integrity} vs ${PUBLISHED_INTEGRITY[name]}).`
    );
  }
  return tarball;
}

function applyChanges(name: string, packageDir: string) {
  const patch = path.join(CHANGES_DIR, `${name}.patch`);
  if (!fs.existsSync(patch)) {
    return;
  }
  execFileSync('git', ['apply', '--whitespace=nowarn', patch], {
    cwd: packageDir,
    stdio: 'inherit',
  });
}

function vendoredFileName(name: string): string {
  return `${name}-${METRO_VERSION}-worklets.${VENDOR_REVISION}.tgz`;
}

async function packDeterministically(workDir: string, output: string) {
  const files = listFiles(path.join(workDir, 'package')).map((file) =>
    path.posix.join('package', file)
  );
  for (const file of files) {
    fs.chmodSync(path.join(workDir, file), FILE_MODE);
  }
  await tar.create(
    {
      gzip: { level: 9 },
      file: output,
      cwd: workDir,
      portable: true,
      noDirRecurse: true,
      mtime: FIXED_MTIME,
    },
    files
  );
}

function listFiles(dir: string, prefix = ''): string[] {
  return fs
    .readdirSync(path.join(dir, prefix), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .flatMap((entry) => {
      const relative = path.posix.join(prefix, entry.name);
      return entry.isDirectory() ? listFiles(dir, relative) : [relative];
    });
}

await main();
