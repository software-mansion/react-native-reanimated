'use strict';

import { isBundleModeEnabled } from '../debug/bundleMode';
import { checkCppVersion } from '../debug/checkCppVersion';
import { jsVersion } from '../debug/jsVersion';
import { installCustomSerializableUnpacker } from '../memory/customSerializableUnpacker';
import { installRemoteFunctionUnpacker } from '../memory/remoteFunctionUnpacker';
import { installShareableGuestUnpacker } from '../memory/shareableGuestUnpacker';
import { installShareableHostUnpacker } from '../memory/shareableHostUnpacker';
import { installSynchronizableUnpacker } from '../memory/synchronizableUnpacker';
import type {
  RemoteFunction,
  SerializableRef,
  SynchronizableRef,
} from '../memory/types';
import { installValueUnpacker } from '../memory/valueUnpacker';
import { isRNRuntime } from '../runtimeKind';
import { WorkletsTurboModule } from '../specs';
import type { WorkletFunction, WorkletRuntime } from '../types';
import type {
  IWorkletsModule,
  WorkletsModuleProxy,
} from './workletsModuleProxy';

class NativeWorklets implements IWorkletsModule {
  #workletsModuleProxy: WorkletsModuleProxy;
  #serializableUndefined: SerializableRef<undefined>;
  #serializableNull: SerializableRef<null>;
  #serializableTrue: SerializableRef<boolean>;
  #serializableFalse: SerializableRef<boolean>;

  constructor() {
    const bundleModeEnabled = isBundleModeEnabled();
    globalThis._WORKLETS_VERSION_JS = jsVersion;
    const onRNRuntime = isRNRuntime();
    if (
      globalThis.__workletsModuleProxy === undefined &&
      onRNRuntime &&
      WorkletsTurboModule != null
    ) {
      if (__DEV__ && !bundleModeEnabled) {
        assertUnpackersTransformed();
      }
      WorkletsTurboModule.installTurboModule(bundleModeEnabled);
      if (globalThis.__workletsModuleProxy !== undefined) {
        if (!bundleModeEnabled) {
          installUnpackers(globalThis.__workletsModuleProxy);
        }
        WorkletsTurboModule.start();
      }
    }
    if (globalThis.__workletsModuleProxy === undefined) {
      throw new Error(
        `[Worklets] Native part of Worklets doesn't seem to be initialized.
See https://docs.swmansion.com/react-native-worklets/docs/guides/troubleshooting#native-part-of-worklets-doesnt-seem-to-be-initialized for more details.`
      );
    }
    if (__DEV__ && onRNRuntime) {
      checkCppVersion();
    }
    this.#workletsModuleProxy = globalThis.__workletsModuleProxy;
    this.#serializableNull = this.#workletsModuleProxy.createSerializableNull();
    this.#serializableUndefined =
      this.#workletsModuleProxy.createSerializableUndefined();
    this.#serializableTrue =
      this.#workletsModuleProxy.createSerializableBoolean(true);
    this.#serializableFalse =
      this.#workletsModuleProxy.createSerializableBoolean(false);
  }

  createSerializableImport<TValue>(
    from: number,
    to: string
  ): SerializableRef<TValue> {
    return this.#workletsModuleProxy.createSerializableImport(from, to);
  }

  createSerializableString(str: string) {
    return this.#workletsModuleProxy.createSerializableString(str);
  }

  createSerializableNumber(num: number) {
    return this.#workletsModuleProxy.createSerializableNumber(num);
  }

  createSerializableBoolean(bool: boolean) {
    return bool ? this.#serializableTrue : this.#serializableFalse;
  }

  createSerializableBigInt(bigInt: bigint) {
    return this.#workletsModuleProxy.createSerializableBigInt(bigInt);
  }

  createSerializableUndefined() {
    return this.#serializableUndefined;
  }

  createSerializableNull() {
    return this.#serializableNull;
  }

  createSerializableTurboModuleLike<
    TProps extends object,
    TProto extends object,
  >(props: TProps, proto: TProto): SerializableRef<TProps> {
    return this.#workletsModuleProxy.createSerializableTurboModuleLike(
      props,
      proto
    );
  }

  createSerializableObject<T extends object>(
    obj: T,
    shouldRetainRemote: boolean,
    nativeStateSource?: object
  ): SerializableRef<T> {
    return this.#workletsModuleProxy.createSerializableObject(
      obj,
      shouldRetainRemote,
      nativeStateSource
    );
  }

  createSerializableHostObject<T extends object>(obj: T) {
    return this.#workletsModuleProxy.createSerializableHostObject(obj);
  }

  createSerializableArray(
    array: unknown[],
    shouldRetainRemote: boolean = false
  ) {
    return this.#workletsModuleProxy.createSerializableArray(
      array,
      shouldRetainRemote
    );
  }

  createSerializableArrayBuffer(arrayBuffer: ArrayBuffer) {
    return this.#workletsModuleProxy.createSerializableArrayBuffer(arrayBuffer);
  }

  createSerializableMap<TKey, TValue>(
    keys: TKey[],
    values: TValue[]
  ): SerializableRef<Map<TKey, TValue>> {
    return this.#workletsModuleProxy.createSerializableMap(keys, values);
  }

  createSerializableSet<TValues>(
    values: TValues[]
  ): SerializableRef<Set<TValues>> {
    return this.#workletsModuleProxy.createSerializableSet(values);
  }

  createSerializableError(
    name: string,
    message: string,
    stack: string | undefined
  ): SerializableRef<Error> {
    return this.#workletsModuleProxy.createSerializableError(
      name,
      message,
      stack
    );
  }

  createSerializableRegExp(
    pattern: string,
    flags: string
  ): SerializableRef<RegExp> {
    return this.#workletsModuleProxy.createSerializableRegExp(pattern, flags);
  }

  createSerializableArrayBufferView<TValue extends ArrayBufferView>(
    typeName: string,
    buffer: ArrayBuffer,
    byteOffset: number,
    length: number
  ): SerializableRef<TValue> {
    return this.#workletsModuleProxy.createSerializableArrayBufferView<TValue>(
      typeName,
      buffer,
      byteOffset,
      length
    );
  }

  createSerializableNonWorkletFunction<TArgs extends unknown[], TReturn>(
    fun: (...args: TArgs) => TReturn,
    functionName: string | undefined
  ): SerializableRef<(...args: TArgs) => TReturn> {
    return this.#workletsModuleProxy.createSerializableNonWorkletFunction(
      fun,
      functionName
    );
  }

  createSerializableWorklet(
    workletHash: number,
    closure: SerializableRef | undefined,
    initData: SerializableRef | undefined,
    shouldPersistRemote: boolean
  ) {
    return this.#workletsModuleProxy.createSerializableWorklet(
      workletHash,
      closure,
      initData,
      shouldPersistRemote
    );
  }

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
  ): SerializableRef<TValue> {
    return this.#workletsModuleProxy.createSerializableNative(
      value,
      shouldPersistRemote,
      mappingEntries,
      serializableMappingFlag,
      remoteFunctionBearingFlag,
      cacheRemoteFunctionBearing,
      fallbackSerializer,
      onRemoteFunction
    );
  }

  makeWeakSerializableRef(serializable: SerializableRef<unknown>): object {
    return this.#workletsModuleProxy.makeWeakSerializableRef(serializable);
  }

  derefWeakSerializableRef(
    marker: object
  ): SerializableRef<unknown> | undefined {
    return this.#workletsModuleProxy.derefWeakSerializableRef(marker);
  }

  createCustomSerializable(
    data: SerializableRef<unknown>,
    typeId: number
  ): SerializableRef<unknown> {
    return this.#workletsModuleProxy.createCustomSerializable(data, typeId);
  }

  registerCustomSerializable(
    determine: SerializableRef<object>,
    pack: SerializableRef<object>,
    unpack: SerializableRef<object>,
    typeId: number
  ): void {
    this.#workletsModuleProxy.registerCustomSerializable(
      determine,
      pack,
      unpack,
      typeId
    );
  }

  createShareable<TValue = unknown>(
    hostRuntimeId: number,
    initial: SerializableRef<TValue>,
    initSynchronously: boolean,
    decorateHost: SerializableRef | undefined,
    decorateRef: SerializableRef | undefined
  ): SerializableRef<TValue> {
    return this.#workletsModuleProxy.createShareable(
      hostRuntimeId,
      initial,
      initSynchronously,
      decorateHost,
      decorateRef
    );
  }

  scheduleOnRN<TArgs extends unknown[]>(
    fun: RemoteFunction | ((...args: TArgs) => unknown),
    args: SerializableRef<TArgs> | undefined,
    scheduleStack?: string
  ): void {
    this.#workletsModuleProxy.scheduleOnRN(fun, args, scheduleStack);
  }

  runOnRNSync<TArgs extends unknown[], TReturn>(
    fun: RemoteFunction | SerializableRef | ((...args: TArgs) => unknown),
    args: SerializableRef<TArgs> | undefined,
    scheduleStack?: string
  ): TReturn {
    return this.#workletsModuleProxy.runOnRNSync(fun, args, scheduleStack);
  }

  scheduleOnUI<TValue>(
    serializableArrayOfWorklets: SerializableRef<TValue[]>,
    serializableArrayOfArguments: SerializableRef<unknown[]>,
    scheduleStacks: string[] | undefined
  ) {
    return this.#workletsModuleProxy.scheduleOnUI(
      serializableArrayOfWorklets,
      serializableArrayOfArguments,
      scheduleStacks
    );
  }

  runOnUISync<TValue, TReturn>(
    worklet: SerializableRef<TValue>,
    argumentsRef: SerializableRef<unknown[]> | undefined,
    scheduleStack?: string
  ): TReturn {
    return this.#workletsModuleProxy.runOnUISync(
      worklet,
      argumentsRef,
      scheduleStack
    );
  }

  createWorkletRuntime(
    name: string,
    initializer: SerializableRef<() => void>,
    useDefaultQueue: boolean,
    customQueue: object | undefined,
    enableEventLoop: boolean,
    enableLocking: boolean,
    enableNetworking: boolean,
    abortable: boolean
  ) {
    return this.#workletsModuleProxy.createWorkletRuntime(
      name,
      initializer,
      useDefaultQueue,
      customQueue,
      enableEventLoop,
      enableLocking,
      enableNetworking,
      abortable
    );
  }

  scheduleOnRuntime<TValue>(
    workletRuntime: WorkletRuntime,
    serializableWorklet: SerializableRef<TValue>,
    argumentsRef: SerializableRef<unknown[]> | undefined,
    resolve?: SerializableRef,
    reject?: SerializableRef,
    scheduleStack?: string
  ) {
    return this.#workletsModuleProxy.scheduleOnRuntime(
      workletRuntime,
      serializableWorklet,
      argumentsRef,
      resolve,
      reject,
      scheduleStack
    );
  }

  scheduleOnRuntimeWithId<TValue>(
    runtimeId: number,
    worklet: SerializableRef<TValue>,
    argumentsRef: SerializableRef<unknown[]> | undefined,
    resolve?: SerializableRef,
    reject?: SerializableRef,
    scheduleStack?: string
  ) {
    return this.#workletsModuleProxy.scheduleOnRuntimeWithId(
      runtimeId,
      worklet,
      argumentsRef,
      resolve,
      reject,
      scheduleStack
    );
  }

  abortWorkletRuntime(runtimeId: number): boolean {
    return this.#workletsModuleProxy.abortWorkletRuntime(runtimeId);
  }

  runOnRuntimeSync<TValue, TReturn>(
    workletRuntime: WorkletRuntime,
    worklet: SerializableRef<TValue>,
    argumentsRef: SerializableRef<unknown[]> | undefined,
    scheduleStack?: string
  ): TReturn {
    return this.#workletsModuleProxy.runOnRuntimeSync(
      workletRuntime,
      worklet,
      argumentsRef,
      scheduleStack
    );
  }

  runOnRuntimeSyncWithId<TValue, TReturn>(
    runtimeId: number,
    worklet: SerializableRef<TValue>,
    argumentsRef: SerializableRef<unknown[]> | undefined,
    scheduleStack?: string
  ): TReturn {
    return this.#workletsModuleProxy.runOnRuntimeSyncWithId(
      runtimeId,
      worklet,
      argumentsRef,
      scheduleStack
    );
  }

  handlePromise<TValue>(
    resolveOrReject:
      | ((value: TValue | PromiseLike<TValue>) => void)
      | RemoteFunction,
    valueOrError: SerializableRef<TValue>
  ) {
    return this.#workletsModuleProxy.handlePromise(
      resolveOrReject,
      valueOrError
    );
  }

  createSynchronizable<TValue>(
    value: SerializableRef<TValue> | number | boolean,
    isFixed: boolean
  ): SynchronizableRef<TValue> {
    return this.#workletsModuleProxy.createSynchronizable(value, isFixed);
  }

  synchronizableGetDirty<TValue>(
    synchronizableRef: SynchronizableRef<TValue>
  ): TValue {
    return this.#workletsModuleProxy.synchronizableGetDirty(synchronizableRef);
  }

  synchronizableGetBlocking<TValue>(
    synchronizableRef: SynchronizableRef<TValue>
  ): TValue {
    return this.#workletsModuleProxy.synchronizableGetBlocking(
      synchronizableRef
    );
  }

  synchronizableSetBlocking<TValue>(
    synchronizableRef: SynchronizableRef<TValue>,
    value: SerializableRef<TValue> | number | boolean
  ) {
    return this.#workletsModuleProxy.synchronizableSetBlocking(
      synchronizableRef,
      value
    );
  }

  synchronizableSetDirty<TValue extends number | boolean>(
    synchronizableRef: SynchronizableRef<TValue>,
    value: TValue
  ): void {
    return this.#workletsModuleProxy.synchronizableSetDirty(
      synchronizableRef,
      value
    );
  }

  synchronizableLock<TValue>(
    synchronizableRef: SynchronizableRef<TValue>
  ): void {
    return this.#workletsModuleProxy.synchronizableLock(synchronizableRef);
  }

  synchronizableUnlock<TValue>(
    synchronizableRef: SynchronizableRef<TValue>
  ): void {
    return this.#workletsModuleProxy.synchronizableUnlock(synchronizableRef);
  }

  reportFatalErrorOnJS(message: string, stack: string, name: string) {
    return this.#workletsModuleProxy.reportFatalErrorOnJS(message, stack, name);
  }

  getStaticFeatureFlag(name: string): boolean {
    return this.#workletsModuleProxy.getStaticFeatureFlag(name);
  }

  setDynamicFeatureFlag(name: string, value: boolean) {
    this.#workletsModuleProxy.setDynamicFeatureFlag(name, value);
  }

  isRuntimeAlive(runtimeId: number): boolean {
    return this.#workletsModuleProxy.isRuntimeAlive(runtimeId);
  }

  getCurrentThreadId(): string {
    return this.#workletsModuleProxy.getCurrentThreadId();
  }

  getUIRuntimeHolder(): object {
    return this.#workletsModuleProxy.getUIRuntimeHolder();
  }

  getUISchedulerHolder(): object {
    return this.#workletsModuleProxy.getUISchedulerHolder();
  }

  toggleSlowAnimationsOnUIRuntime(): boolean {
    return WorkletsTurboModule?.toggleSlowAnimationsOnUIRuntime() ?? false;
  }
}

export const WorkletsModule: IWorkletsModule = new NativeWorklets();

function assertUnpackersTransformed() {
  if (
    !(installValueUnpacker as WorkletFunction).__initData ||
    !(installSynchronizableUnpacker as WorkletFunction).__initData ||
    !(installCustomSerializableUnpacker as WorkletFunction).__initData ||
    !(installShareableHostUnpacker as WorkletFunction).__initData ||
    !(installShareableGuestUnpacker as WorkletFunction).__initData ||
    !(installRemoteFunctionUnpacker as WorkletFunction).__initData
  ) {
    throw new Error(
      `[Worklets] Failed to create a worklet. See https://docs.swmansion.com/react-native-reanimated/docs/guides/troubleshooting#failed-to-create-a-worklet for more details.`
    );
  }
}

function installUnpackers(workletsModuleProxy: WorkletsModuleProxy) {
  const value = (installValueUnpacker as WorkletFunction).__initData!;
  const synchronizable = (installSynchronizableUnpacker as WorkletFunction)
    .__initData!;
  const customSerializable = (
    installCustomSerializableUnpacker as WorkletFunction
  ).__initData!;
  const shareableHost = (installShareableHostUnpacker as WorkletFunction)
    .__initData!;
  const shareableGuest = (installShareableGuestUnpacker as WorkletFunction)
    .__initData!;
  const remoteFunction = (installRemoteFunctionUnpacker as WorkletFunction)
    .__initData!;

  if (value.bytecode !== undefined) {
    if (__DEV__) {
      throw new Error(
        '[Worklets] Unpackers were compiled to Hermes bytecode in a development build, which is not supported.'
      );
    }
    workletsModuleProxy.loadUnpackersWithBytecode(
      value.bytecode,
      synchronizable.bytecode!,
      customSerializable.bytecode!,
      shareableHost.bytecode!,
      shareableGuest.bytecode!,
      remoteFunction.bytecode!
    );
  } else {
    workletsModuleProxy.loadUnpackersWithCode(
      value.code!,
      value.location ?? '',
      value.sourceMap ?? '',
      synchronizable.code!,
      synchronizable.location ?? '',
      synchronizable.sourceMap ?? '',
      customSerializable.code!,
      customSerializable.location ?? '',
      customSerializable.sourceMap ?? '',
      shareableHost.code!,
      shareableHost.location ?? '',
      shareableHost.sourceMap ?? '',
      shareableGuest.code!,
      shareableGuest.location ?? '',
      shareableGuest.sourceMap ?? '',
      remoteFunction.code!,
      remoteFunction.location ?? '',
      remoteFunction.sourceMap ?? '',
      __DEV__
    );
  }
}
