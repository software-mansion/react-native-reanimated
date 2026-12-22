export type WorkletArgument =
  | 'function'
  | 'object'
  | 'functionOrObject'
  | { keys: string[] | 'all' };

export interface AutoworkletizationChain {
  roots: string[];
  callbacks: string[];
}

export interface AutoworkletizationConfig {
  functions?: Record<string, Record<number, WorkletArgument>>;
  chains?: AutoworkletizationChain[];
}

export interface PluginOptions {
  autoworkletization?: AutoworkletizationConfig[];
  importForwarding?: {
    moduleNames?: string[];
    relativePaths?: string[];
  };
  silenceDangerousPathsWarning?: boolean;
}

export interface TransformOptions extends PluginOptions {
  envName?: string;
  pluginVersion?: string;
  inPlace?: boolean;
  hashRoot?: string;
}

export interface EmittedFile {
  path: string;
  content: string;
}

export interface TransformResult {
  code: string;
  map?: string;
  files: EmittedFile[];
  /** Whether the transform rewrote anything; if not, the input AST still stands. */
  changed: boolean;
}

export function isRelease(envName?: string | null): boolean;

export function transform(
  sourceText: string,
  filename: string,
  options?: TransformOptions
): TransformResult;
