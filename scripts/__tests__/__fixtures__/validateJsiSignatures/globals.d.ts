// oxlint-disable-next-line typescript/no-empty-object-type
interface Empty {}

type SerializableRef<TValue = unknown> = { __serializableRef: TValue };

type WorkletRuntime = { __workletRuntime: true };

// oxlint-disable-next-line typescript/no-empty-object-type
type EmptyAlias = {};

interface FixtureProxy {
  noArguments(): void;
  // oxlint-disable-next-line typescript/no-empty-object-type
  emptyObjectArgument(value: {}): void;
  namedEmptyArguments(first: Empty, second: EmptyAlias): void;
  literalArguments(first: number): boolean;
  unknownArgument(value: unknown): void;
  optionalArguments(first?: string, second?: number): void;
  defaultArguments(first?: string, second?: number[]): void;
  registrarArguments(first: number, second: string): void;
  twoArguments(first: number, second?: string): string;
  typedArguments(first: number, second: Map<number, string>): void;
  moduleArguments(first: number): void;
  registrarModuleArguments(first: number): void;
  debugOnly?(): void;
  requiredDebugOnly(): void;
  handleArguments(
    workletRuntime: WorkletRuntime,
    worklet: SerializableRef<() => void>
  ): void;
  nestedReturn(): void;
  valueReturn(): number;
  scalarArguments(first: number, second: string, third: boolean): void;
  objectArguments<T extends object>(
    array: T[],
    callback: () => void,
    buffer: ArrayBuffer,
    value: T,
    anything: unknown
  ): void;
}

declare const __proxy: FixtureProxy;
