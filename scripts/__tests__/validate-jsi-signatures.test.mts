import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';

import type { JsiObject } from '../validate-jsi-signatures.mts';
import {
  compareRegistrationsWithTsTypes,
  reportFilesMissingFromJsiObjects,
} from '../validate-jsi-signatures.mts';

const FIXTURES_DIR = path.join(
  import.meta.dirname,
  '__fixtures__',
  'validateJsiSignatures'
);

function proxy(cpp: string): JsiObject {
  return {
    cpp,
    global: '__proxy',
    globals: 'globals.d.ts',
    tsConfig: 'tsconfig.json',
    registrarModule: 'Module',
  };
}

describe('validate-jsi-signatures', () => {
  it('passes when the registrations match the TS type', () => {
    assert.deepEqual(
      compareRegistrationsWithTsTypes([proxy('matching.cpp')], FIXTURES_DIR),
      []
    );
  });

  it('reports every mismatch', () => {
    assert.deepEqual(
      compareRegistrationsWithTsTypes([proxy('mismatched.cpp')], FIXTURES_DIR),
      [
        '__proxy.defaultArguments: argument 1 (first) is `jsi_utils::DefaultArgument<double, 0>` in C++, but TS allows string. Take `jsi_utils::OptionalArgument<std::string>` in C++ or change the TS type.',
        '__proxy.defaultArguments: argument 2 (second) is `jsi::Array` in C++, but TS allows undefined. Take `jsi_utils::OptionalArgument<jsi::Array>` in C++ or change the TS type.',
        '__proxy.emptyObjectArgument: argument 1 (value) is `jsi::Object` in C++, but TS allows number | boolean | string | bigint. Take `jsi::Value` in C++ or change the TS type.',
        '__proxy.handleArguments: argument 1 (workletRuntime) is `std::shared_ptr<SerializableWorklet>` in C++, but TS allows workletRuntime. Take `std::shared_ptr<WorkletRuntimeHandle>` in C++ or change the TS type.',
        '__proxy.handleArguments: argument 2 (worklet) is `std::shared_ptr<WorkletRuntimeHandle>` in C++, but TS allows serializableRef. Take `std::shared_ptr<Serializable>` in C++ or change the TS type.',
        '__proxy.literalArguments: argument 1 (first) is `bool` in C++, but TS allows number. Take `double` in C++ or change the TS type.',
        '__proxy.moduleArguments: takes 2 arguments in mismatched.cpp but 1 in globals.d.ts. Make both take the same arguments.',
        '__proxy.namedEmptyArguments: argument 1 (first) is `jsi::Object` in C++, but TS allows number | boolean | string | bigint. Take `jsi::Value` in C++ or change the TS type.',
        '__proxy.namedEmptyArguments: argument 2 (second) is `jsi::Object` in C++, but TS allows number | boolean | string | bigint. Take `jsi::Value` in C++ or change the TS type.',
        '__proxy.nestedReturn: returns a value in mismatched.cpp, but globals.d.ts declares it as returning void. Declare the return type or return nothing.',
        '__proxy.noArguments: globals.d.ts declares it, but mismatched.cpp does not register it. Register it in mismatched.cpp or remove the declaration.',
        '__proxy.objectArguments: argument 1 (array) is `jsi::Function` in C++, but TS allows array. Take `jsi::Array` in C++ or change the TS type.',
        '__proxy.objectArguments: argument 2 (callback) is `jsi::Array` in C++, but TS allows function. Take `jsi::Function` in C++ or change the TS type.',
        '__proxy.objectArguments: argument 4 (value) is `jsi::ArrayBuffer` in C++, but TS allows object. Take `jsi::Object` in C++ or change the TS type.',
        '__proxy.objectArguments: argument 5 (anything) has the C++ type `Custom`, which the linter does not know. Take a type from CPP_KINDS in scripts/validate-jsi-signatures.mts, wrap one in `jsi_utils::OptionalArgument`, or add it there with the JS kinds that jsi_utils::get accepts for it.',
        '__proxy.optionalArguments: argument 1 (first) is `std::string` in C++, but TS allows undefined. Take `jsi_utils::OptionalArgument<std::string>` in C++ or change the TS type.',
        '__proxy.optionalArguments: argument 2 (second) is `jsi_utils::OptionalArgument<bool>` in C++, but TS allows number. Take `jsi_utils::OptionalArgument<double>` in C++ or change the TS type.',
        '__proxy.registrarArguments: argument 1 (first) is `bool` in C++, but TS allows number. Take `double` in C++ or change the TS type.',
        '__proxy.registrarModuleArguments: argument 1 (first) is `bool` in C++, but TS allows number. Take `double` in C++ or change the TS type.',
        '__proxy.requiredDebugOnly: mismatched.cpp registers it only inside `#if` blocks, so it can be missing at runtime. Declare it optional (`requiredDebugOnly?`) in globals.d.ts.',
        '__proxy.scalarArguments: argument 1 (first) is `bool` in C++, but TS allows number. Take `double` in C++ or change the TS type.',
        '__proxy.scalarArguments: argument 2 (second) is `double` in C++, but TS allows string. Take `std::string` in C++ or change the TS type.',
        '__proxy.scalarArguments: argument 3 (third) is `std::string` in C++, but TS allows boolean. Take `bool` in C++ or change the TS type.',
        '__proxy.twoArguments: mismatched.cpp registers it more than once with different arguments. Register it with the same arguments each time.',
        '__proxy.twoArguments: returns nothing in mismatched.cpp, but globals.d.ts declares it as returning `string`. Return a value or declare void.',
        '__proxy.twoArguments: takes 1 or 2 arguments in mismatched.cpp but 2 in globals.d.ts. Make both take the same arguments.',
        '__proxy.typedArguments: takes 1 argument in mismatched.cpp but 2 in globals.d.ts. Make both take the same arguments.',
        '__proxy.undeclared: mismatched.cpp registers it, but globals.d.ts does not declare it. Declare it in globals.d.ts or remove the registration.',
        '__proxy.unknownArgument: argument 1 (value) is `double` in C++, but TS allows any value. Take `jsi::Value` in C++ or narrow the TS type.',
        '__proxy.valueReturn: returns nothing in mismatched.cpp, but globals.d.ts declares it as returning `number`. Return a value or declare void.',
      ]
    );
  });

  it('rejects a registration without a literal name', () => {
    assert.throws(
      () =>
        compareRegistrationsWithTsTypes(
          [proxy('unreadable.cpp')],
          FIXTURES_DIR
        ),
      {
        message:
          'scripts/__tests__/__fixtures__/validateJsiSignatures/unreadable.cpp:10: addMethod cannot be read. Pass the method name as a string literal and the implementation as a lambda written in the call.',
      }
    );
  });

  it('reports a file that registers methods but is not listed', () => {
    const sources: Record<string, string> = {
      'listed.cpp': 'addMethod(rt, obj, "listed", [](jsi::Runtime &) {});',
      'unlisted.cpp':
        'jsi_utils::addMethod(\n    rt, obj, "unlisted", [](jsi::Runtime &) {});',
      'pointer.cpp':
        'addMethod(rt, *holder.get(), /* name */ "pointer", [](jsi::Runtime &) {});',
      'header.h':
        'void addMethod(jsi::Runtime &rt, jsi::Object &obj, const char *name, TFun &&func);',
      'comment.cpp':
        '// addMethod(rt, obj, "commented", [](jsi::Runtime &) {});',
      'computed.cpp': 'addMethod(rt, obj, kMethodName, [](jsi::Runtime &) {});',
    };
    assert.deepEqual(
      reportFilesMissingFromJsiObjects(
        Object.keys(sources),
        [proxy('listed.cpp')],
        (file) => sources[file]
      ),
      [
        'unlisted.cpp: registers methods with addMethod, but JSI_OBJECTS does not list it. Add it to JSI_OBJECTS in scripts/validate-jsi-signatures.mts.',
        'pointer.cpp: registers methods with addMethod, but JSI_OBJECTS does not list it. Add it to JSI_OBJECTS in scripts/validate-jsi-signatures.mts.',
        'computed.cpp: registers methods with addMethod, but JSI_OBJECTS does not list it. Add it to JSI_OBJECTS in scripts/validate-jsi-signatures.mts.',
      ]
    );
  });
});
