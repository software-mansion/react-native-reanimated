import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import {
  findCalls,
  findClosingBracket,
  splitTopLevel,
} from './cpp-scanner.mts';

export type JsiObject = {
  cpp: string;
  global: string;
  globals: string;
  tsConfig: string;
};

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..');

const JSI_OBJECTS: JsiObject[] = [
  {
    cpp: 'packages/react-native-worklets/Common/cpp/worklets/NativeModules/JSIWorkletsModuleProxy.cpp',
    global: '__workletsModuleProxy',
    globals: 'packages/react-native-worklets/src/privateGlobals.d.ts',
    tsConfig: 'packages/react-native-worklets/tsconfig.native.json',
  },
];

const SCRIPT = path.relative(REPOSITORY_ROOT, import.meta.filename);

const OBJECT_KINDS = ['object', 'array', 'function', 'arrayBuffer'] as const;

type Kind =
  | (typeof OBJECT_KINDS)[number]
  | 'number'
  | 'boolean'
  | 'string'
  | 'bigint'
  | 'undefined'
  | 'null';

const CPP_KINDS: Record<string, readonly Kind[]> = {
  double: ['number'],
  int: ['number'],
  size_t: ['number'],
  Tag: ['number'],
  'RuntimeData::RuntimeId': ['number'],
  bool: ['boolean'],
  'std::string': ['string'],
  'jsi::String': ['string'],
  'jsi::BigInt': ['bigint'],
  'jsi::Array': ['array'],
  'jsi::Function': ['function'],
  'jsi::ArrayBuffer': ['arrayBuffer'],
  'jsi::Object': OBJECT_KINDS,
  'std::shared_ptr<Serializable>': ['object'],
  'std::shared_ptr<SerializableArray>': ['object'],
  'std::shared_ptr<SerializableWorklet>': ['object'],
  'std::shared_ptr<SerializableRemoteFunction>': ['object', 'function'],
  'std::shared_ptr<Synchronizable>': ['object'],
  'std::shared_ptr<jsi::HostObject>': ['object'],
  'std::shared_ptr<WorkletRuntime>': ['object'],
  'std::shared_ptr<AsyncQueue>': ['object'],
  'std::shared_ptr<WeakSerializableJSRef>': ['object'],
  SynchronizableFixedValue: ['number', 'boolean'],
  SynchronizableValue: ['number', 'boolean', 'object'],
};

const OPTIONAL_ARGUMENT = /^(?:jsi_utils::)?OptionalArgument<(.+)>$/;
const DEFAULT_ARGUMENT = /^(?:jsi_utils::)?DefaultArgument<(.+)>$/;

function cppKinds(type: string): readonly Kind[] | undefined {
  const optional = OPTIONAL_ARGUMENT.exec(type);
  const defaulted = DEFAULT_ARGUMENT.exec(type);
  const inner = optional
    ? optional[1]
    : defaulted
      ? firstTemplateArgument(defaulted[1])
      : undefined;
  if (inner === undefined) {
    return CPP_KINDS[type];
  }
  const kinds = CPP_KINDS[inner];
  return kinds ? [...kinds, 'undefined'] : undefined;
}

function firstTemplateArgument(argumentList: string): string {
  let depth = 0;
  for (let index = 0; index < argumentList.length; index++) {
    const char = argumentList[index];
    if (char === '<' || char === '(') {
      depth++;
    } else if (char === '>' || char === ')') {
      depth--;
    } else if (char === ',' && depth === 0) {
      return argumentList.slice(0, index).trim();
    }
  }
  return argumentList.trim();
}

function suggestCppType(kinds: Kind[]): string {
  const fits = (candidate: string) =>
    kinds.every((kind) => cppKinds(candidate)!.includes(kind));
  const required = Object.keys(CPP_KINDS).find(fits);
  if (required) {
    return required;
  }
  const optional = Object.keys(CPP_KINDS)
    .map((candidate) => `jsi_utils::OptionalArgument<${candidate}>`)
    .find(fits);
  return optional ?? 'jsi::Value';
}

type Registration = { parameters: string[] };

type TsParameter = { name: string; kinds: Kind[] | undefined };

type TsMethod = {
  parameters: TsParameter[];
  declarationProblem?: string;
};

function main(): void {
  try {
    const files = execFileSync(
      'git',
      [
        'grep',
        '-l',
        'addMethod',
        '--',
        '*.cpp',
        '*.mm',
        '*.h',
        '*.hpp',
        ':!scripts/__tests__/__fixtures__',
      ],
      { cwd: REPOSITORY_ROOT, encoding: 'utf8' }
    )
      .split('\n')
      .filter(Boolean);
    const problems = [
      ...reportFilesMissingFromJsiObjects(files, JSI_OBJECTS, (file) =>
        fs.readFileSync(path.join(REPOSITORY_ROOT, file), 'utf8')
      ),
      ...compareRegistrationsWithTsTypes(JSI_OBJECTS, REPOSITORY_ROOT),
    ];
    if (problems.length === 0) {
      return;
    }
    for (const problem of problems) {
      console.error(`  - ${problem}`);
    }
    process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

export function reportFilesMissingFromJsiObjects(
  files: string[],
  jsiObjects: JsiObject[],
  read: (file: string) => string
): string[] {
  const listed = new Set(jsiObjects.map(({ cpp }) => cpp));
  return files
    .filter((file) => {
      if (listed.has(file)) {
        return false;
      }
      return readAddMethodCalls(read(file)).some(
        ({ name, parameters }) => name !== undefined || parameters !== undefined
      );
    })
    .map(
      (file) =>
        `${file}: registers methods with addMethod, but JSI_OBJECTS does not list it. Add it to JSI_OBJECTS in ${SCRIPT}.`
    );
}

export function compareRegistrationsWithTsTypes(
  jsiObjects: JsiObject[],
  rootDir: string
): string[] {
  return jsiObjects.flatMap((jsiObject) =>
    findProblems(
      jsiObject,
      readRegisteredMethods(path.join(rootDir, jsiObject.cpp)),
      readTsMethods(
        jsiObject.global,
        path.join(rootDir, jsiObject.globals),
        path.join(rootDir, jsiObject.tsConfig)
      )
    )
  );
}

function readRegisteredMethods(
  cppFilePath: string
): Map<string, Registration[]> {
  const source = fs.readFileSync(cppFilePath, 'utf8');
  const fail = (offset: number, message: string): never => {
    const line = source.slice(0, offset).split('\n').length;
    throw new Error(
      `${path.relative(REPOSITORY_ROOT, cppFilePath)}:${line}: ${message}`
    );
  };
  const registrations = new Map<string, Registration[]>();
  for (const { index, name, parameters } of readAddMethodCalls(source)) {
    if (!name || !parameters) {
      fail(
        index,
        'addMethod cannot be read. Pass the method name as a string literal and the implementation as a lambda written in the call.'
      );
    }
    registrations.set(name!, [
      ...(registrations.get(name!) ?? []),
      { parameters: parameters!.map(cppType) },
    ]);
  }
  return registrations;
}

function readAddMethodCalls(
  source: string
): { index: number; name?: string; parameters?: string[] }[] {
  return findCalls(source, 'addMethod').flatMap((index) => {
    const call = /^\s*([(;])/.exec(source.slice(index + 'addMethod'.length));
    if (call?.[1] === ';') {
      return [];
    }
    const args = call
      ? splitTopLevel(source, index + 'addMethod'.length + call[0].length - 1)
      : [];
    return [
      {
        index,
        name: /^"(\w+)"$/.exec(args[args.length === 2 ? 0 : 2] ?? '')?.[1],
        parameters: readParameters(args),
      },
    ];
  });
}

function readParameters(args: string[]): string[] | undefined {
  if (args.length !== 2 && args.length !== 4 && args.length !== 5) {
    return undefined;
  }
  const parameters = lambdaParameters(args.at(-1)!);
  if (!parameters) {
    return undefined;
  }
  const withoutRuntime =
    parameters.length > 0 && cppType(parameters[0]) === 'jsi::Runtime'
      ? parameters.slice(1)
      : parameters;
  if (args.length !== 5) {
    return withoutRuntime;
  }
  return withoutRuntime.length > 0 ? withoutRuntime.slice(1) : undefined;
}

function cppType(parameter: string): string {
  return parameter
    .replace(/\[\[[^\]]*\]\]/g, ' ')
    .replace(/\bconst\b|[&*]/g, ' ')
    .trim()
    .replace(/\s+[A-Za-z_]\w*$/, '')
    .replace(/\s+/g, ' ');
}

function lambdaParameters(lambda: string): string[] | undefined {
  if (!lambda.startsWith('[')) {
    return undefined;
  }
  const open = lambda.indexOf('(', findClosingBracket(lambda, 0));
  return open === -1 ? undefined : splitTopLevel(lambda, open, '([{<');
}

function readTsMethods(
  global: string,
  globals: string,
  tsConfig: string
): Map<string, TsMethod> {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    tsConfig,
    { noEmit: true },
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(
          ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
        );
      },
    }
  );
  if (!parsed) {
    throw new Error(`Could not parse ${tsConfig}`);
  }
  if (parsed.errors.length > 0) {
    throw new Error(
      `Errors in ${tsConfig}:\n${ts.formatDiagnostics(parsed.errors, {
        getCanonicalFileName: (fileName) => fileName,
        getCurrentDirectory: ts.sys.getCurrentDirectory,
        getNewLine: () => ts.sys.newLine,
      })}`
    );
  }
  const program = ts.createProgram([globals], parsed.options);
  const unresolved = program
    .getSemanticDiagnostics()
    .find(({ code }) => code === 2307 || code === 2792);
  if (unresolved) {
    throw new Error(
      `TypeScript cannot resolve the types of ${global}: ${ts.flattenDiagnosticMessageText(unresolved.messageText, ' ')} Run \`yarn build-packages\` and try again.`
    );
  }
  const checker = program.getTypeChecker();
  const declaration = findVariable(program.getSourceFile(globals), global);
  if (!declaration) {
    throw new Error(
      `${path.relative(REPOSITORY_ROOT, globals)} does not declare ${global}. Declare it there or fix its entry in JSI_OBJECTS in ${SCRIPT}.`
    );
  }

  const methods = new Map<string, TsMethod>();
  const type = checker.getTypeAtLocation(declaration).getNonNullableType();
  for (const member of type.getProperties()) {
    const signatures = checker
      .getTypeOfSymbolAtLocation(member, declaration)
      .getNonNullableType()
      .getCallSignatures();
    const parameters = signatures[0]?.parameters ?? [];
    const hasRestParameter = parameters.some(
      ({ valueDeclaration }) =>
        valueDeclaration &&
        ts.isParameter(valueDeclaration) &&
        valueDeclaration.dotDotDotToken
    );
    methods.set(member.name, {
      parameters: parameters.map((parameter) => ({
        name: parameter.name,
        kinds: tsKinds(
          checker,
          checker.getTypeOfSymbolAtLocation(parameter, declaration)
        ),
      })),
      declarationProblem:
        signatures.length !== 1
          ? `has ${signatures.length} call signatures. Declare exactly one.`
          : hasRestParameter
            ? 'has a rest parameter. Declare each parameter separately.'
            : undefined,
    });
  }
  return methods;
}

function tsKinds(checker: ts.TypeChecker, type: ts.Type): Kind[] | undefined {
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) {
    return undefined;
  }
  if (isEmptyObjectType(checker, type)) {
    return [...OBJECT_KINDS, 'number', 'boolean', 'string', 'bigint'];
  }
  if (type.isUnion()) {
    const kinds = type.types.map((member) => tsKinds(checker, member));
    return kinds.every(Boolean)
      ? [...new Set(kinds.flatMap((member) => member!))]
      : undefined;
  }
  if (type.isIntersection()) {
    const kinds = type.types.flatMap((part) => tsKinds(checker, part) ?? []);
    const specific = kinds.find((kind) => kind !== 'object');
    return specific ? [specific] : kinds.length ? ['object'] : undefined;
  }
  if (type.flags & ts.TypeFlags.Instantiable) {
    const constraint = checker.getBaseConstraintOfType(type);
    return constraint && constraint !== type
      ? tsKinds(checker, constraint)
      : undefined;
  }
  if (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) {
    return ['undefined'];
  }
  if (type.flags & ts.TypeFlags.Null) {
    return ['null'];
  }
  if (type.flags & ts.TypeFlags.NumberLike) {
    return ['number'];
  }
  if (type.flags & ts.TypeFlags.BooleanLike) {
    return ['boolean'];
  }
  if (type.flags & ts.TypeFlags.StringLike) {
    return ['string'];
  }
  if (type.flags & ts.TypeFlags.BigIntLike) {
    return ['bigint'];
  }
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    return ['array'];
  }
  if (
    type.getCallSignatures().length > 0 ||
    type.getSymbol()?.name === 'RemoteFunction'
  ) {
    return ['function'];
  }
  if (type.getSymbol()?.name === 'ArrayBuffer') {
    return ['arrayBuffer'];
  }
  return type.flags & (ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive)
    ? ['object']
    : undefined;
}

function isEmptyObjectType(checker: ts.TypeChecker, type: ts.Type): boolean {
  return (
    (type.flags & ts.TypeFlags.Object) !== 0 &&
    type.getProperties().length === 0 &&
    type.getCallSignatures().length === 0 &&
    type.getConstructSignatures().length === 0 &&
    checker.getIndexInfosOfType(type).length === 0 &&
    checker.typeToString(type) === '{}'
  );
}

function findVariable(
  node: ts.Node | undefined,
  name: string
): ts.VariableDeclaration | undefined {
  if (!node) {
    return undefined;
  }
  if (
    ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) &&
    node.name.text === name
  ) {
    return node;
  }
  return ts.forEachChild(node, (child) => findVariable(child, name));
}

function findProblems(
  { cpp, global, globals }: JsiObject,
  registrations: Map<string, Registration[]>,
  tsMethods: Map<string, TsMethod>
): string[] {
  const problems: string[] = [];
  const names = new Set([...registrations.keys(), ...tsMethods.keys()]);
  for (const name of [...names].sort()) {
    const report = (message: string) =>
      problems.push(`${global}.${name}: ${message}`);
    // The scanner ignores the preprocessor, so a method registered in both
    // branches of an `#ifndef NDEBUG` shows up twice. Only registrations that
    // disagree are a problem.
    const registered = [
      ...new Map(
        (registrations.get(name) ?? []).map((registration) => [
          registration.parameters.join(', '),
          registration,
        ])
      ).values(),
    ];
    const tsMethod = tsMethods.get(name);

    if (registered.length > 1) {
      report(
        `${cpp} registers it more than once with different arguments. Register it with the same arguments each time.`
      );
    }
    if (!tsMethod) {
      report(
        `${cpp} registers it, but ${globals} does not declare it. Declare it in ${globals} or remove the registration.`
      );
    } else if (tsMethod.declarationProblem) {
      report(`the declaration in ${globals} ${tsMethod.declarationProblem}`);
    } else if (registered.length === 0) {
      report(
        `${globals} declares it, but ${cpp} does not register it. Register it in ${cpp} or remove the declaration.`
      );
    } else {
      const lengths = [
        ...new Set(registered.map(({ parameters }) => parameters.length)),
      ];
      const tsLength = tsMethod.parameters.length;
      if (lengths.some((length) => length !== tsLength)) {
        report(
          `takes ${lengths.join(' or ')} ${lengths.at(-1) === 1 ? 'argument' : 'arguments'} in ${cpp} but ${tsLength} in ${globals}. Make both take the same arguments.`
        );
      } else {
        for (const { parameters } of registered) {
          parameters.forEach((type, index) => {
            const problem = typeProblem(type, tsMethod.parameters[index]);
            if (problem) {
              report(`argument ${index + 1} ${problem}`);
            }
          });
        }
      }
    }
  }
  return problems;
}

function typeProblem(
  type: string,
  { name, kinds }: TsParameter
): string | undefined {
  if (type === 'jsi::Value') {
    return undefined;
  }
  const accepted = cppKinds(type);
  if (!accepted) {
    return `(${name}) has the C++ type \`${type}\`, which the linter does not know. Take a type from CPP_KINDS in ${SCRIPT}, wrap one in \`jsi_utils::OptionalArgument\`, or add it there with the JS kinds that jsi_utils::get accepts for it.`;
  }
  if (kinds === undefined) {
    return `(${name}) is \`${type}\` in C++, but TS allows any value. Take \`jsi::Value\` in C++ or narrow the TS type.`;
  }
  const rejected = kinds?.filter((kind) => !accepted.includes(kind)) ?? [];
  if (rejected.length === 0) {
    return undefined;
  }
  const suggested = suggestCppType(kinds!);
  return `(${name}) is \`${type}\` in C++, but TS allows ${rejected.join(' | ')}. Take \`${suggested}\` in C++ or change the TS type.`;
}

if (import.meta.filename === process.argv[1]) {
  main();
}
