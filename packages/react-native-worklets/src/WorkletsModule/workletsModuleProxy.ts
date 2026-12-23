'use strict';

import type {
  RemoteFunction,
  SerializableRef,
  SynchronizableRef,
} from '../memory/types';
import type { WorkletRuntime } from '../types';

/** Type of `__workletsModuleProxy` injected with JSI. */
export interface WorkletsModuleProxy {
  loadUnpackersWithCode(
    valueUnpackerCode: string,
    valueUnpackerLocation: string,
    valueUnpackerSourceMap: string,
    synchronizableUnpackerCode: string,
    synchronizableUnpackerLocation: string,
    synchronizableUnpackerSourceMap: string,
    customSerializableUnpackerCode: string,
    customSerializableUnpackerLocation: string,
    customSerializableUnpackerSourceMap: string,
    shareableHostUnpackerCode: string,
    shareableHostUnpackerLocation: string,
    shareableHostUnpackerSourceMap: string,
    shareableGuestUnpackerCode: string,
    shareableGuestUnpackerLocation: string,
    shareableGuestUnpackerSourceMap: string,
    remoteFunctionUnpackerCode: string,
    remoteFunctionUnpackerLocation: string,
    remoteFunctionUnpackerSourceMap: string,
    isDev: boolean
  ): void;

  loadUnpackersWithBytecode(
    valueUnpackerBytecode: ArrayBuffer,
    synchronizableUnpackerBytecode: ArrayBuffer,
    customSerializableUnpackerBytecode: ArrayBuffer,
    shareableHostUnpackerBytecode: ArrayBuffer,
    shareableGuestUnpackerBytecode: ArrayBuffer,
    remoteFunctionUnpackerBytecode: ArrayBuffer
  ): void;

  createSerializableImport<TValue>(
    source: number,
    imported: string
  ): SerializableRef<TValue>;

  createSerializableString(str: string): SerializableRef<string>;

  createSerializableNumber(num: number): SerializableRef<number>;

  createSerializableBoolean(bool: boolean): SerializableRef<boolean>;

  createSerializableBigInt(bigInt: bigint): SerializableRef<bigint>;

  createSerializableUndefined(): SerializableRef<undefined>;

  createSerializableNull(): SerializableRef<null>;

  createSerializableTurboModuleLike<
    TProps extends object,
    TProto extends object,
  >(
    props: TProps,
    proto: TProto
  ): SerializableRef<TProps>;

  createSerializableObject<T extends object>(
    obj: T,
    shouldRetainRemote: boolean,
    nativeStateSource?: object
  ): SerializableRef<T>;

  createSerializableHostObject<T extends object>(obj: T): SerializableRef<T>;

  createSerializableArray(
    array: unknown[],
    shouldRetainRemote?: boolean
  ): SerializableRef<unknown[]>;

  createSerializableArrayBuffer(
    arrayBuffer: ArrayBuffer
  ): SerializableRef<ArrayBuffer>;

  createSerializableMap<TKey, TValue>(
    keys: TKey[],
    values: TValue[]
  ): SerializableRef<Map<TKey, TValue>>;

  createSerializableSet<TValues>(
    values: TValues[]
  ): SerializableRef<Set<TValues>>;

  createSerializableError(
    name: string,
    message: string,
    stack: string | undefined
  ): SerializableRef<Error>;

  createSerializableRegExp(
    pattern: string,
    flags: string
  ): SerializableRef<RegExp>;

  createSerializableArrayBufferView<TValue extends ArrayBufferView>(
    typeName: string,
    buffer: ArrayBuffer,
    byteOffset: number,
    length: number
  ): SerializableRef<TValue>;

  createSerializableNonWorkletFunction<TArgs extends unknown[], TReturn>(
    fun: (...args: TArgs) => TReturn,
    functionName: string | undefined
  ): SerializableRef<(...args: TArgs) => TReturn>;

  createSerializableWorklet(
    workletHash: number,
    closure: SerializableRef | undefined,
    initData: SerializableRef | undefined,
    shouldPersistRemote: boolean
  ): SerializableRef<object>;

  createSerializableNative<TValue>(
    value: TValue,
    shouldPersistRemote: boolean,
    mappingEntries: WeakMap<object, unknown> | undefined,
    serializableMappingFlag: symbol | undefined,
    remoteFunctionBearingFlag: symbol | undefined,
    cacheRemoteFunctionBearing:
      | ((
          value: object,
          clone: SerializableRef<unknown>,
          shouldPersistRemote: boolean,
          isRemoteFunction: boolean
        ) => void)
      | undefined,
    fallbackSerializer:
      | ((
          value: unknown,
          shouldPersistRemote: boolean,
          depth: number
        ) => [SerializableRef<unknown>, boolean] | SerializableRef<unknown>)
      | undefined,
    onRemoteFunction: (() => void) | undefined
  ): SerializableRef<TValue>;

  /**
   * Returns an opaque marker that refers to `serializable` without owning it.
   * `serializableMappingCache` stores it for clones that hold a JS function.
   */
  makeWeakSerializableRef(serializable: SerializableRef<unknown>): object;

  /**
   * Returns a new reference to the marker's serializable while something else
   * keeps it alive, or `undefined` once it was released.
   */
  derefWeakSerializableRef(
    marker: object
  ): SerializableRef<unknown> | undefined;

  createCustomSerializable(
    data: SerializableRef<unknown>,
    typeId: number
  ): SerializableRef<unknown>;

  registerCustomSerializable(
    determine: SerializableRef<object>,
    pack: SerializableRef<object>,
    unpack: SerializableRef<object>,
    typeId: number
  ): void;

  createShareable<TValue = unknown>(
    hostRuntimeId: number,
    initial: SerializableRef<TValue>,
    initSynchronously: boolean,
    decorateHost: SerializableRef | undefined,
    decorateGuest: SerializableRef | undefined
  ): SerializableRef<TValue>;

  scheduleOnRN<TArgs extends unknown[]>(
    fun: RemoteFunction | ((...args: TArgs) => unknown),
    args: SerializableRef<TArgs> | undefined,
    scheduleStack?: string
  ): void;

  runOnRNSync<TArgs extends unknown[], TReturn>(
    fun: RemoteFunction | SerializableRef | ((...args: TArgs) => unknown),
    args: SerializableRef<TArgs> | undefined,
    scheduleStack?: string
  ): TReturn;

  scheduleOnUI<TValue>(
    serializableArrayOfWorklets: SerializableRef<TValue[]>,
    serializableArrayOfArguments: SerializableRef<unknown[]>,
    scheduleStacks: string[] | undefined
  ): void;

  runOnUISync<TValue, TReturn>(
    serializable: SerializableRef<TValue>,
    argumentsRef: SerializableRef<unknown[]> | undefined,
    scheduleStack?: string
  ): TReturn;

  createWorkletRuntime(
    name: string,
    initializer: SerializableRef<() => void>,
    useDefaultQueue: boolean,
    customQueue: object | undefined,
    enableEventLoop: boolean,
    enableLocking: boolean,
    enableNetworking: boolean,
    abortable: boolean
  ): WorkletRuntime;

  scheduleOnRuntime<TValue>(
    workletRuntime: WorkletRuntime,
    worklet: SerializableRef<TValue>,
    argumentsRef: SerializableRef<unknown[]> | undefined,
    resolve?: SerializableRef,
    reject?: SerializableRef,
    scheduleStack?: string
  ): void;

  scheduleOnRuntimeWithId<TValue>(
    runtimeId: number,
    worklet: SerializableRef<TValue>,
    argumentsRef: SerializableRef<unknown[]> | undefined,
    resolve?: SerializableRef,
    reject?: SerializableRef,
    scheduleStack?: string
  ): void;

  abortWorkletRuntime(runtimeId: number): boolean;

  runOnRuntimeSync<TValue, TReturn>(
    workletRuntime: WorkletRuntime,
    worklet: SerializableRef<TValue>,
    argumentsRef: SerializableRef<unknown[]> | undefined,
    scheduleStack?: string
  ): TReturn;

  runOnRuntimeSyncWithId<TValue, TReturn>(
    runtimeId: number,
    worklet: SerializableRef<TValue>,
    argumentsRef: SerializableRef<unknown[]> | undefined,
    scheduleStack?: string
  ): TReturn;

  handlePromise<TValue>(
    resolveOrReject:
      | ((value: TValue | PromiseLike<TValue>) => void)
      | RemoteFunction,
    valueOrError: SerializableRef<TValue>
  ): void;

  reportFatalErrorOnJS(message: string, stack: string, name: string): void;

  createSynchronizable<TValue>(
    value: SerializableRef<TValue> | number | boolean,
    isFixed: boolean
  ): SynchronizableRef<TValue>;

  synchronizableGetDirty<TValue>(
    synchronizableRef: SynchronizableRef<TValue>
  ): TValue;

  synchronizableGetBlocking<TValue>(
    synchronizableRef: SynchronizableRef<TValue>
  ): TValue;

  synchronizableSetBlocking<TValue>(
    synchronizableRef: SynchronizableRef<TValue>,
    value: SerializableRef<TValue> | number | boolean
  ): void;

  synchronizableSetDirty<TValue extends number | boolean>(
    synchronizableRef: SynchronizableRef<TValue>,
    value: TValue
  ): void;

  synchronizableLock<TValue>(
    synchronizableRef: SynchronizableRef<TValue>
  ): void;

  synchronizableUnlock<TValue>(
    synchronizableRef: SynchronizableRef<TValue>
  ): void;

  getStaticFeatureFlag(name: string): boolean;

  setDynamicFeatureFlag(name: string, value: boolean): void;

  /**
   * Test-only. Returns `true` until the Worklet Runtime with the given id is
   * destroyed.
   */
  isRuntimeAlive(runtimeId: number): boolean;

  getCurrentThreadId(): string;

  getUIRuntimeHolder(): object;

  getUISchedulerHolder(): object;

  forwardModuleUpdate?(code: string, sourceUrl: string): void;

  /** @deprecated Don't use unless you have to. */
  createSerializableLEGACY<TValue>(
    value: TValue,
    nativeStateSource: object | undefined
  ): SerializableRef<TValue>;
}

type InternalMethods =
  | 'loadUnpackersWithCode'
  | 'loadUnpackersWithBytecode'
  | 'forwardModuleUpdate'
  | 'createSerializableLEGACY';

type TurboModulePublic = {
  toggleSlowAnimationsOnUIRuntime(): boolean;
};

export type IWorkletsModule = Omit<WorkletsModuleProxy, InternalMethods> &
  TurboModulePublic;
