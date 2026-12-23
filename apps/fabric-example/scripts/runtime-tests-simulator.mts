export interface SimctlDevice {
  name: string;
  udid: string;
  isAvailable?: boolean;
}

export interface SimctlDeviceList {
  devices: Record<string, SimctlDevice[]>;
}

// Tests compare positions on the screen, so each run needs the same model.
export const SIMULATOR_NAME = 'iPhone 17 Pro';

export function availableSimulators({ devices }: SimctlDeviceList) {
  return Object.entries(devices).flatMap(([runtime, runtimeDevices]) =>
    runtimeDevices
      .filter(({ isAvailable }) => isAvailable !== false)
      .map(({ name, udid }) => ({ name, udid, os: osName(runtime) }))
  );
}

export function pickSimulator(list: SimctlDeviceList) {
  return availableSimulators(list)
    .filter(({ name }) => name === SIMULATOR_NAME)
    .sort((a, b) => b.os.localeCompare(a.os, 'en', { numeric: true }))
    .at(0);
}

// com.apple.CoreSimulator.SimRuntime.iOS-27-2 -> iOS 27.2
function osName(runtime: string) {
  const [platform, ...version] = runtime.split('.').at(-1)!.split('-');
  return `${platform} ${version.join('.')}`;
}
