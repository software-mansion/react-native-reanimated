'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const version = '260318099.0.9-bound.2';
const release =
  'https://github.com/tjzel/hermes/releases/download/native-state-structured-clone-rn-0.89-2';

function main(platform, directory) {
  fs.mkdirSync(directory, { recursive: true });
  if (platform === 'ios') {
    const debug = download(
      directory,
      `hermes-ios-${version}-debug.tar.gz`,
      'fddbfd31dc8edbf8f27232b9de1a5e81e2dacf2accbfa7f3635179753be6939c'
    );
    download(
      directory,
      `hermes-ios-${version}-release.tar.gz`,
      'fb43cf788598cfa6d61ca40080d9a86ff2f9da4ab7546cb77b123d5a4e3ac843'
    );
    return { version, ...debug };
  }
  if (platform !== 'android') {
    throw new Error(`Unknown Hermes platform ${platform}`);
  }
  const repository = path.join(directory, version);
  if (!fs.existsSync(repository)) {
    const { file } = download(
      directory,
      'hermes-android-maven.zip',
      'f7dfb4b3b9e445c0097c1873bc230070907421afa86d3ee89a1291dc91300a2b'
    );
    const staging = fs.mkdtempSync(path.join(directory, 'maven-'));
    try {
      execFileSync('unzip', ['-q', file, '-d', staging]);
      fs.renameSync(staging, repository);
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  }
  return { version, repository };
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

process.stdout.write(JSON.stringify(main(process.argv[2], process.argv[3])));
