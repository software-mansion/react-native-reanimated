import type { AutoworkletizationConfig, WorkletArgument } from './options';

export interface Autoworkletization {
  functions: Map<string, { index: number; argument: WorkletArgument }[]>;
  chains: { roots: Set<string>; callbacks: Set<string> }[];
}

export function resolveAutoworkletization(
  userConfigs: AutoworkletizationConfig[] = noConfigs
): Autoworkletization {
  const cached = resolvedConfigs.get(userConfigs);
  if (cached) {
    return cached;
  }
  validateAutoworkletization(userConfigs);

  const resolved: Autoworkletization = { functions: new Map(), chains: [] };
  for (const { functions, chains } of [workletsConfig, ...userConfigs]) {
    for (const [name, args] of Object.entries(functions ?? {})) {
      const rules = resolved.functions.get(name) ?? [];
      for (const [index, argument] of Object.entries(args)) {
        rules.push({ index: Number(index), argument });
      }
      resolved.functions.set(name, rules);
    }
    for (const { roots, callbacks } of chains ?? []) {
      resolved.chains.push({
        roots: new Set(roots),
        callbacks: new Set(callbacks),
      });
    }
  }
  resolvedConfigs.set(userConfigs, resolved);
  return resolved;
}

const noConfigs: AutoworkletizationConfig[] = [];

const resolvedConfigs = new WeakMap<
  AutoworkletizationConfig[],
  Autoworkletization
>();

const workletsConfig: AutoworkletizationConfig = {
  functions: {
    scheduleOnUI: { 0: 'function' },
    runOnUISync: { 0: 'function' },
    runOnUIAsync: { 0: 'function' },
    runOnRuntimeSync: { 1: 'function' },
    runOnRuntimeAsync: { 1: 'function' },
    scheduleOnRuntime: { 1: 'function' },
    runOnRuntimeSyncWithId: { 1: 'function' },
    runOnRuntimeAsyncWithId: { 1: 'function' },
    scheduleOnRuntimeWithId: { 1: 'function' },
    createWorkletRuntime: { 0: { keys: ['initializer'] }, 1: 'function' },
    createShareable: { 2: { keys: ['hostDecorator', 'guestDecorator'] } },
    registerCustomSerializable: {
      0: { keys: ['determine', 'pack', 'unpack'] },
    },
  },
};

function validateAutoworkletization(configs: unknown): void {
  const option = 'autoworkletization';
  check(Array.isArray(configs), option, 'an array of config objects');
  for (const [configIndex, config] of (configs as unknown[]).entries()) {
    const configPath = `${option}[${configIndex}]`;
    checkObject(config, configPath, ['functions', 'chains']);
    const { functions = {}, chains = [] } = config;

    checkObject(functions, `${configPath}.functions`);
    for (const [name, args] of Object.entries(functions)) {
      const functionPath = `${configPath}.functions.${name}`;
      checkObject(args, functionPath);
      for (const [index, argument] of Object.entries(args)) {
        check(
          /^\d+$/.test(index),
          functionPath,
          `an object with argument indices as keys, but it has the key '${index}'`
        );
        check(
          isWorkletArgument(argument),
          `${functionPath}[${index}]`,
          "'function', 'object', 'functionOrObject' or { keys: string[] | 'all' }"
        );
      }
    }

    check(Array.isArray(chains), `${configPath}.chains`, 'an array');
    for (const [chainIndex, chain] of (chains as unknown[]).entries()) {
      const chainPath = `${configPath}.chains[${chainIndex}]`;
      checkObject(chain, chainPath, ['roots', 'callbacks']);
      for (const key of ['roots', 'callbacks']) {
        check(
          isStringArray(chain[key]),
          `${chainPath}.${key}`,
          'an array of strings'
        );
      }
    }
  }
}

function isWorkletArgument(argument: unknown): boolean {
  if (isObject(argument)) {
    return (
      Object.keys(argument).length === 1 &&
      (argument.keys === 'all' || isStringArray(argument.keys))
    );
  }
  return (
    argument === 'function' ||
    argument === 'object' ||
    argument === 'functionOrObject'
  );
}

function checkObject(
  value: unknown,
  path: string,
  allowedKeys?: string[]
): asserts value is Record<string, unknown> {
  check(isObject(value), path, 'an object');
  const unknownKey =
    allowedKeys &&
    Object.keys(value as object).find((key) => !allowedKeys.includes(key));
  check(
    unknownKey === undefined,
    path,
    `an object with the keys ${allowedKeys?.join(', ')}, but it has the key '${unknownKey}'`
  );
}

function check(condition: boolean, path: string, expected: string): void {
  if (!condition) {
    throw new Error(
      `Invalid plugin option: \`${path}\` should be ${expected}.`
    );
  }
}

function isStringArray(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    Array.from(value).every((item) => typeof item === 'string')
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
