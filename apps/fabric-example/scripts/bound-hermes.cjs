'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const version = '260318099.0.9-bound.2';
const release =
  'https://github.com/tjzel/hermes/releases/download/native-state-structured-clone-rn-0.89-2';

const iosDigests = {
  Debug: 'fddbfd31dc8edbf8f27232b9de1a5e81e2dacf2accbfa7f3635179753be6939c',
  Release: 'fb43cf788598cfa6d61ca40080d9a86ff2f9da4ab7546cb77b123d5a4e3ac843',
};

function main(platform, directory, configuration, installedVersion) {
  if (platform === 'verify-ios') {
    if (
      installedVersion !== version ||
      !Object.hasOwn(iosDigests, configuration)
    ) {
      throw new Error(
        'Unexpected Hermes configuration or version. Run pod install.'
      );
    }
    const name = iosArchive(configuration);
    if (digest(path.join(directory, name)) !== iosDigests[configuration]) {
      throw new Error(`Invalid SHA-256 for ${name}. Run pod install.`);
    }
    return;
  }
  fs.mkdirSync(directory, { recursive: true });
  if (platform === 'ios') {
    const debug = download(directory, iosArchive('Debug'), iosDigests.Debug);
    download(directory, iosArchive('Release'), iosDigests.Release);
    return { version, ...debug };
  }
  if (platform !== 'android') {
    throw new Error(`Unknown Hermes platform ${platform}`);
  }
  const repository = path.join(directory, version);
  if (!validRepository(repository)) {
    const { file } = download(
      directory,
      'hermes-android-maven.zip',
      'f7dfb4b3b9e445c0097c1873bc230070907421afa86d3ee89a1291dc91300a2b'
    );
    const staging = fs.mkdtempSync(path.join(directory, 'maven-'));
    try {
      execFileSync('unzip', ['-q', file, '-d', staging]);
      if (!validRepository(staging)) {
        throw new Error('Invalid Hermes Maven repository');
      }
      fs.rmSync(repository, { recursive: true, force: true });
      fs.renameSync(staging, repository);
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  }
  return { version, repository };
}

function iosArchive(configuration) {
  return `hermes-ios-${version}-${configuration.toLowerCase()}.tar.gz`;
}

function validRepository(directory) {
  if (!fs.lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    return false;
  }
  const hash = createHash('sha256');
  const files = fs
    .readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) =>
      path
        .relative(directory, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join('/')
    )
    .sort();
  for (const name of files) {
    const file = path.join(directory, name);
    if (!fs.lstatSync(file).isFile()) {
      return false;
    }
    hash.update(name).update('\0').update(digest(file));
  }
  return (
    hash.digest('hex') ===
    '46f5c3618cf3ff0a8e9993ac62fe642e2fb973e2ebbbf16aa674d31ad2f055df'
  );
}

function download(directory, name, sha256) {
  const file = path.join(directory, name);
  const url = `${release}/${name}`;
  if (!fs.existsSync(file) || digest(file) !== sha256) {
    const temp = `${file}.${process.pid}`;
    try {
      execFileSync('curl', ['-fLsS', '--retry', '3', '-o', temp, url]);
      if (digest(temp) !== sha256) {
        throw new Error(`Invalid SHA-256 for ${name}`);
      }
      fs.renameSync(temp, file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  return { file, url, sha256 };
}

function digest(file) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    let count;
    while ((count = fs.readSync(fd, buffer)) > 0) {
      hash.update(buffer.subarray(0, count));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

const result = main(...process.argv.slice(2));
if (result) {
  process.stdout.write(JSON.stringify(result));
}
