'use strict';
import type {
  UnknownRecord,
  ValueProcessor,
  ValueProcessorContext,
} from '../types';
import { ValueProcessorTarget } from '../types';
import { isRecord } from '../utils';
import { processStyleValue, warnIgnoredStyleValue } from './processStyleValue';

const MAX_PROCESS_DEPTH = 10;

type CreatePropsBuilderParams<TPropsConfig> = {
  config: TPropsConfig;
  processConfigValue: (
    configValue: TPropsConfig[keyof TPropsConfig],
    propertyKey: keyof TPropsConfig
  ) => ValueProcessor | TPropsConfig[keyof TPropsConfig] | undefined;
};

type PropsBuilderResult<TProps> = {
  build(
    props: Partial<TProps>,
    options?: {
      target?: ValueProcessorTarget;
      includeUnprocessed?: boolean;
      // Filled with output property -> input property, for the properties built.
      sourceKeys?: Record<string, string>;
    }
  ): UnknownRecord;
};

export default function createPropsBuilder<
  TProps extends UnknownRecord,
  TPropsConfig extends UnknownRecord,
>({
  processConfigValue,
  config,
}: CreatePropsBuilderParams<TPropsConfig>): PropsBuilderResult<TProps> {
  const processedConfig = Object.entries(config).reduce<
    Record<string, ValueProcessor | true>
  >((acc, [key, configValue]) => {
    let processedValue: ReturnType<typeof processConfigValue> =
      configValue as TPropsConfig[keyof TPropsConfig];

    let depth = 0;
    while (processedValue) {
      if (++depth > MAX_PROCESS_DEPTH) {
        throw new Error(
          `[Reanimated] Max process depth for props builder reached for property ${key}`
        );
      }

      // If the value returned from the processConfigValue function is a function,
      // that means it's a terminal value that will be used to process the value
      // of the property. We can break the loop at this point.
      if (typeof processedValue === 'function' || processedValue === true) {
        acc[key] = processedValue as ValueProcessor | true;
        break;
      }

      // Otherwise, we need to continue processing the value.
      processedValue = processConfigValue(
        processedValue,
        key as keyof TPropsConfig
      );
    }

    return acc;
  }, {});

  return {
    build(props, options) {
      'worklet';
      const context: ValueProcessorContext = {
        target: options?.target ?? ValueProcessorTarget.Default,
      };

      const result: UnknownRecord = {};

      // Records which input property produced each output property, e.g. gap -> rowGap.
      const setResult = (
        outKey: string,
        sourceKey: string,
        outValue: unknown
      ) => {
        result[outKey] = outValue;
        if (options?.sourceKeys) {
          options.sourceKeys[outKey] = sourceKey;
        }
      };

      for (const property in props) {
        const configValue = processedConfig[property];
        const value = props[property];

        // Simple case, no need for processing
        if (configValue === true) {
          setResult(property, property, value);
          continue;
        }

        // Prop is not supported or value is undefined
        if (!configValue || value === undefined) {
          if (options?.includeUnprocessed) {
            setResult(property, property, value);
          }
          continue;
        }

        // null resets the prop, the same as in React Native, so there is
        // nothing to process.
        if (value === null) {
          setResult(property, property, null);
          continue;
        }

        let processedValue;
        try {
          processedValue = processStyleValue(configValue, value, context);
        } catch (error) {
          warnIgnoredStyleValue(error);
          continue;
        }

        if (isRecord(processedValue) && !isRecord(value)) {
          // The value processor may return multiple values for a single property
          // as a record of new property names and processed values. In such a case,
          // we want to store properties from this record in the result object only
          // if they are not already present (we don't want to override properties
          // explicitly specified by the user).
          for (const processedKey in processedValue) {
            if (!(processedKey in result)) {
              setResult(processedKey, property, processedValue[processedKey]);
            }
          }
        } else {
          setResult(property, property, processedValue);
        }
      }

      return result;
    },
  };
}
