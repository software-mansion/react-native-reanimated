'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const version = '260318099.0.9-bound.3';
const release =
  'https://github.com/tjzel/hermes/releases/download/native-state-structured-clone-rn-0.89-3';

const iosDigests = {
  Debug: 'c451a3b11bd1fbb57e864964abef97abb095f062732ef9f394c160f262c8783e',
  Release: 'f7def76fd4777237f8742b6412347c29c27737178be83cca1065567f60ac4dbc',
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
  let repository = path.join(directory, version);
  let generation = 0;
  while (fs.lstatSync(repository, { throwIfNoEntry: false })) {
    if (validRepository(repository)) {
      return { version, repository };
    }
    repository = path.join(directory, `${version}-${++generation}`);
  }
  const { file } = download(
    directory,
    'hermes-android-maven.zip',
    'b216b081929a720120bb82b1cfcb8b016917afcb57aca9d3d0bf8f122be907b5'
  );
  const staging = fs.mkdtempSync(path.join(directory, 'maven-'));
  try {
    execFileSync('unzip', ['-q', file, '-d', staging]);
    if (!validRepository(staging)) {
      throw new Error('Invalid Hermes Maven repository');
    }
    try {
      fs.renameSync(staging, repository);
    } catch (error) {
      if (!validRepository(repository)) {
        throw error;
      }
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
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
    '4a4b01be968ef76d171c46bd79ff623b45fd1efccc810a6d2090f7fc3bd35468'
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
