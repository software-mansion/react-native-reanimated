import type { ComponentType } from 'react';
import type { TurboModule } from 'react-native';
import { AppRegistry, TurboModuleRegistry } from 'react-native';

interface RuntimeTestsSurfaceModule extends TurboModule {
  start(componentName: string): Promise<number>;
  stop(rootTag: number): Promise<void>;
  /** Android only. */
  blockUIThread(durationMs: number): Promise<void>;
}

const MODULE_NAME = 'RuntimeTestsSurface';

let registeredComponentsCount = 0;

export function isSecondSurfaceAvailable(): boolean {
  return getSurfaceModule() !== null;
}

export function startSecondSurface(Component: ComponentType): Promise<number> {
  return getEnforcedSurfaceModule().start(registerSurfaceComponent(Component));
}

export function stopSecondSurface(rootTag: number): Promise<void> {
  return getEnforcedSurfaceModule().stop(rootTag);
}

/**
 * Holds the UI thread in a message of its own, with no frame of the UI runtime.
 * The promise resolves at the end of the block. Android only.
 */
export function blockUIThread(durationMs: number): Promise<void> {
  return getEnforcedSurfaceModule().blockUIThread(durationMs);
}

function registerSurfaceComponent(Component: ComponentType) {
  const componentName = `RuntimeTestsSecondSurface${registeredComponentsCount++}`;
  AppRegistry.registerComponent(componentName, () => Component);
  return componentName;
}

function getEnforcedSurfaceModule(): RuntimeTestsSurfaceModule {
  const surfaceModule = getSurfaceModule();
  if (surfaceModule === null) {
    throw new Error(`The native module ${MODULE_NAME} is not available.`);
  }
  return surfaceModule;
}

function getSurfaceModule(): RuntimeTestsSurfaceModule | null {
  return (
    TurboModuleRegistry.get<RuntimeTestsSurfaceModule>(MODULE_NAME) ?? null
  );
}
