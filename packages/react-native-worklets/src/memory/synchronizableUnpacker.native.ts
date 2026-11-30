/* eslint-disable n/no-missing-require */
/* eslint-disable @typescript-eslint/no-var-requires */
'use strict';

import {
  type FixedSynchronizable,
  type SerializableRef,
  type Synchronizable,
  type SynchronizableRef,
} from './types';

export function installSynchronizableUnpacker() {
  'worklet';
  // TODO: Add cache for synchronizables.
  const serializer = require('./serializable').createSerializable;

  function synchronizableUnpacker<TValue>(
    synchronizableRef: SynchronizableRef<TValue>,
    isFixed: boolean
  ): Synchronizable<TValue> {
    const synchronizable =
      synchronizableRef as unknown as Synchronizable<TValue>;
    const proxy = globalThis.__workletsModuleProxy;

    synchronizable.__synchronizableRef = true;
    synchronizable.getDirty = () => {
      return proxy.synchronizableGetDirty(synchronizable);
    };
    synchronizable.getBlocking = () => {
      return proxy.synchronizableGetBlocking(synchronizable);
    };
    const setBlockingValue = (newValue: TValue) => {
      proxy.synchronizableSetBlocking(
        synchronizable,
        isFixed
          ? (newValue as number | boolean)
          : (serializer(newValue) as SerializableRef<TValue>)
      );
    };
    synchronizable.setBlocking = (
      valueOrFunction: TValue | ((prev: TValue) => TValue)
    ) => {
      if (typeof valueOrFunction === 'function') {
        const func = valueOrFunction as (prev: TValue) => TValue;
        synchronizable.lock();
        if (__DEV__) {
          try {
            const prev = synchronizable.getBlocking();
            setBlockingValue(func(prev));
          } finally {
            synchronizable.unlock();
          }
        } else {
          const prev = synchronizable.getBlocking();
          setBlockingValue(func(prev));
          synchronizable.unlock();
        }
      } else {
        setBlockingValue(valueOrFunction);
      }
    };
    synchronizable.lock = () => {
      proxy.synchronizableLock(synchronizable);
    };
    synchronizable.unlock = () => {
      proxy.synchronizableUnlock(synchronizable);
    };
    if (isFixed) {
      (
        synchronizable as unknown as FixedSynchronizable<number | boolean>
      ).setDirty = (value: number | boolean) => {
        proxy.synchronizableSetDirty(
          synchronizable as unknown as SynchronizableRef<number | boolean>,
          value
        );
      };
    }

    return synchronizable;
  }

  globalThis.__synchronizableUnpacker = synchronizableUnpacker;
}

export type SynchronizableUnpacker = <TValue>(
  synchronizableRef: SynchronizableRef<TValue>,
  isFixed: boolean
) => Synchronizable<TValue>;
