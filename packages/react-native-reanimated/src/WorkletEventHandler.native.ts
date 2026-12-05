'use strict';
import { registerEventHandler, unregisterEventHandler } from './core';
import type { IWorkletEventHandler, ReanimatedEvent } from './hook/commonTypes';

type RegistrationIdsByProp = Map<string | undefined, number[]>;

export class WorkletEventHandler<
  Event extends object,
> implements IWorkletEventHandler<Event> {
  eventNames: string[];
  worklet: (event: ReanimatedEvent<Event>) => void;
  #registrationsByViewTag: Map<number, RegistrationIdsByProp>;
  constructor(
    worklet: (event: ReanimatedEvent<Event>) => void,
    eventNames: string[]
  ) {
    this.worklet = worklet;
    this.eventNames = eventNames;
    this.#registrationsByViewTag = new Map();
  }

  updateEventHandler(
    newWorklet: (event: ReanimatedEvent<Event>) => void,
    newEvents: string[]
  ): void {
    this.worklet = newWorklet;
    this.eventNames = newEvents;

    for (const [viewTag, idsByProp] of this.#registrationsByViewTag) {
      for (const [propName, ids] of idsByProp) {
        ids.forEach((id) => unregisterEventHandler(id));
        idsByProp.set(propName, this.#register(viewTag, propName));
      }
    }
  }

  registerForEvents(viewTag: number, propName?: string): void {
    const idsByProp: RegistrationIdsByProp =
      this.#registrationsByViewTag.get(viewTag) ?? new Map();
    idsByProp.set(propName, this.#register(viewTag, propName));
    this.#registrationsByViewTag.set(viewTag, idsByProp);
  }

  unregisterFromEvents(viewTag: number, propName?: string): void {
    const idsByProp = this.#registrationsByViewTag.get(viewTag);
    idsByProp?.get(propName)?.forEach((id) => {
      unregisterEventHandler(id);
    });
    idsByProp?.delete(propName);
    if (idsByProp?.size === 0) {
      this.#registrationsByViewTag.delete(viewTag);
    }
  }

  #register(viewTag: number, propName?: string): number[] {
    const eventNames =
      this.eventNames.length > 0 || !propName ? this.eventNames : [propName];
    return eventNames.map((eventName) =>
      registerEventHandler(this.worklet, eventName, viewTag)
    );
  }
}
