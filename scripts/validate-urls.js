const fs = require('fs');
const path = require('path');
const util = require('util');
const fsp = fs.promises;
const readFile = util.promisify(fs.readFile);
const fetch = require('node-fetch').default;

const extensions = [
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.md',
  '.mdx',
  '.h',
  '.cpp',
  '.m',
  '.mm',
  '.java',
  '.gradle',
  '.podspec',
  '.rb',
  '.swift',
];
// Every hidden directory is ignored as well.
const ignoredDirs = [
  'node_modules',
  'Pods',
  'lib',
  'build',
  'cypress',
  'vendor',
  'DerivedData',
  'Build',
];

const ignoredFiles = [
  'docusaurus.config.js', // the script wrongly parses some text in this file as links
];

const urlRegex =
  /\b((http|https):\/\/?)[^\s<>[\]`'"]+(?:\([\w\d]+\)|([^[:punct:]\s]|\/?))(?<!\.)\b/g;

/**
 * @param {string} dir
 * @returns {Promise<{ file: string; url: string }[]>}
 */
async function getFileAndUrls(dir) {
  const directories = await fsp.readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    directories.map(async (file) => {
      const resource = path.resolve(dir, file.name);
      if (
        file.name.startsWith('.') ||
        ignoredDirs.includes(file.name) ||
        ignoredFiles.includes(file.name)
      ) {
        return [];
      } else if (file.isDirectory()) {
        return getFileAndUrls(resource);
      } else {
        if (extensions.includes(path.extname(file.name))) {
          const fileContent = await readFile(resource, 'utf-8');
          let urls = Array.from(fileContent.matchAll(urlRegex), (m) => m[0]);
          urls = urls.filter((url) => !/({|})/.test(url));
          return urls.length > 0
            ? urls.map((url) => ({ file: resource, url }))
            : [];
        } else {
          return [];
        }
      }
    })
  );
  return Array.prototype.concat(...files);
}

/**
 * @param {{ file: string; url: string }[]} data
 * @returns {Map<string, Set<string>>}
 */
function groupFilesByUrl(data) {
  const filesByUrl = new Map();
  for (const { file, url: originalUrl } of data) {
    if (skippedExactUrls.includes(originalUrl)) {
      continue;
    }
    const url = originalUrl.split('#')[0];
    if (shouldSkip(URL.parse(url))) {
      continue;
    }
    filesByUrl.set(url, (filesByUrl.get(url) ?? new Set()).add(file));
  }
  return filesByUrl;
}

function shouldSkip(url) {
  if (!url) {
    return false;
  }
  const { hostname, pathname, search } = url;
  return (
    skippedHosts.some((host) => matchesHost(hostname, host)) ||
    skippedPaths.some(
      ([host, prefix]) =>
        matchesHost(hostname, host) &&
        (pathname === prefix || pathname.startsWith(prefix + '/'))
    ) ||
    (hostname === 'github.com' && search.includes('good+first+issue'))
  );
}

function matchesHost(hostname, host) {
  return hostname === host || hostname.endsWith('.' + host);
}

/** @param {Map<string, Set<string>>} filesByUrl */
async function validUrls(filesByUrl) {
  let isBrokenUrlDetected = false;
  for (const [url, files] of filesByUrl) {
    const fileList = [...files].join('\n  ');
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent':
            'react-native-reanimated-url-validator (https://github.com/software-mansion/react-native-reanimated)',
        },
      });
      const status = response.status;
      if (!isValidStatus(url, status)) {
        console.error(
          `🔴 Invalid link: ${response.url} status: ${status} in files:\n  ${fileList}\n`
        );
        isBrokenUrlDetected = true;
      }
    } catch (error) {
      isBrokenUrlDetected = true;
      console.error(
        `🔴 Request failed: ${url} in files:\n  ${fileList}\n`,
        error
      );
    }
  }
  if (isBrokenUrlDetected) {
    console.error('🔴 Invalid links detected.');
    process.exitCode = 1;
  }
}

function isValidStatus(url, status) {
  if ([200, 301, 302, 307, 503].includes(status)) {
    return true;
  }
  const { hostname } = new URL(url);
  return Object.entries(extraValidStatuses).some(
    ([host, statuses]) =>
      matchesHost(hostname, host) && statuses.includes(status)
  );
}

async function scanLinks() {
  const data = await getFileAndUrls(process.cwd());
  await validUrls(groupFilesByUrl(data));
}

const skippedHosts = [
  'localhost',
  'twitter.com', // redirect issue
  'blog.swmansion.com', // authorization issue
  'opensource.org', // request from GitHub actions probably blocked
  'codepen.io', // getting 403 no matter what
  'filesamples.com', // 403 - not allowing bots
  'freepik.com', // 403 - not allowing bots
  'npmjs.com', // 403 - not allowing bots
  'cvedetails.com', // 403 - not allowing bots
  'classic.yarnpkg.com', // tends to timeout on CI
  'reactnative.dev', // tends to fail on CI
  'stackoverflow.com',
  'observablehq.com',
  'example.com',
  '127.0.0.1',
  'x.com',
  'youtube.com',
  'youtu.be',
  'cppreference.com',
];

const skippedPaths = [
  ['github.com', '/user-attachments/assets'],
  ['swmansion.dev', '/api'],
  ['testing-library.com', '/docs'],
  ['babeljs.io', '/docs'],
];

const skippedExactUrls = [
  'https://docs.swmansion.com/react-native-worklets/docs',
];

const extraValidStatuses = {
  'swm-delivery.com': [204], // README banner slot with no banner booked
};

if (require.main === module) {
  scanLinks();
}

module.exports = { groupFilesByUrl, isValidStatus };
