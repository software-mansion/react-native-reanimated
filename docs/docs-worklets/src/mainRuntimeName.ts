import { useActiveVersion } from '@docusaurus/plugin-content-docs/client';

import type { MainRuntimeName } from './simulation/types';

const MAIN_RUNTIME_VERSIONS = new Set(['1.0']);

export function useMainRuntimeName(): MainRuntimeName {
  const version = useActiveVersion(undefined);
  return version !== undefined && MAIN_RUNTIME_VERSIONS.has(version.name)
    ? 'Main'
    : 'RN';
}

export function scheduleOnMainName(mainRuntimeName: MainRuntimeName): string {
  return mainRuntimeName === 'Main' ? 'scheduleOnMain' : 'scheduleOnRN';
}
