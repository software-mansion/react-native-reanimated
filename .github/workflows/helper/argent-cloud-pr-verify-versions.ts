import fs from 'node:fs';

import { requireEnv } from './argent-cloud-report.ts';
import { listPublishedVersions } from './npm-versions.ts';

type ExpoVersions = {
  data: { sdkVersions: Record<string, { facebookReactNativeVersion: string }> };
};

const RELEASE = /^\d+\.\d+\.\d+(-rc\.\d+)?$/;

async function main(): Promise<void> {
  const allowedDependencies = JSON.parse(
    fs.readFileSync(requireEnv('ALLOWLIST_FILE'), 'utf8')
  ) as string[];
  const versions = {
    packages: Object.fromEntries(
      ['react-native', ...allowedDependencies].map((name) => [
        name,
        listReleases(name),
      ])
    ),
    expoSdks: await readExpoSdks(),
  };
  fs.writeFileSync(
    requireEnv('VERSIONS_FILE'),
    `${JSON.stringify(versions, null, 1)}\n`
  );
}

function listReleases(name: string): string[] {
  const releases = listPublishedVersions(name).filter((version) =>
    RELEASE.test(version)
  );
  if (releases.length === 0) {
    throw new Error(`npm returned no versions of ${name}`);
  }
  return releases;
}

async function readExpoSdks(): Promise<Record<string, string>> {
  const response = await fetch('https://api.expo.dev/v2/versions/latest');
  if (!response.ok) {
    throw new Error(`Expo API ${response.status}`);
  }
  const { data } = (await response.json()) as ExpoVersions;
  return Object.fromEntries(
    Object.entries(data.sdkVersions).map(
      ([sdk, { facebookReactNativeVersion }]) => [
        sdk.split('.')[0],
        facebookReactNativeVersion,
      ]
    )
  );
}

main().catch((err: unknown) => {
  console.error('argent-cloud-pr-verify-versions failed:', err);
  process.exitCode = 1;
});
