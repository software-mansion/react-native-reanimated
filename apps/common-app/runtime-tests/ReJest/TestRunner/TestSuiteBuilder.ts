import type { WorkletRuntime } from 'react-native-worklets';

import type { MaybeAsync, TestCase, TestSuite } from '../types';
import { DescribeDecorator, TestDecorator } from '../types';
import { applyMarkdown, formatTestName } from '../utils/stringFormatUtils';
import { assertTestSuite } from './Asserts';

export class TestSuiteBuilder {
  _includesOnly: boolean = false;
  _testSuites: TestSuite[] = [];
  _currentTestSuite: TestSuite | null = null;
  _currentTestCase: TestCase | null = null;
  _currentRuntimeTestSuiteName: string | null = null;

  public importRuntimeTestSuite(name: string, importTest: () => void) {
    this._currentRuntimeTestSuiteName = name;
    try {
      importTest();
    } finally {
      this._currentRuntimeTestSuiteName = null;
    }
  }

  public getTestSuites() {
    return this._testSuites;
  }

  public describe(
    name: string,
    buildSuite: MaybeAsync<void>,
    decorator: DescribeDecorator | null
  ) {
    if (decorator === DescribeDecorator.ONLY) {
      this._includesOnly = true;
    }

    let index: number; // We have to manage the order of the nested describes
    if (this._currentTestSuite === null) {
      index = this._testSuites.length; // If we have no parent describe, we append at the end
    } else {
      const parentIndex = this._testSuites.findIndex((testSuite) => {
        return testSuite === this._currentTestSuite;
      });
      const parentNesting = this._currentTestSuite.nestingLevel;
      index = parentIndex + 1;
      while (
        index < this._testSuites.length &&
        this._testSuites[index].nestingLevel > parentNesting
      ) {
        // Append after last child of the parent describe
        // The children have bigger nesting level
        index += 1;
      }
    }

    const testDecorator = decorator || this._currentTestSuite?.decorator;

    this._testSuites.splice(index, 0, {
      name: applyMarkdown(name),
      parent: this._currentTestSuite,
      workletRuntimeUsers: [],
      buildSuite,
      testCases: [],
      nestingLevel: (this._currentTestSuite?.nestingLevel || 0) + 1,
      runtimeTestSuiteName:
        this._currentTestSuite?.runtimeTestSuiteName ??
        this._currentRuntimeTestSuiteName ??
        undefined,
      decorator: testDecorator || null,
    });
  }

  public test(
    name: string,
    run: MaybeAsync<void>,
    decorator: TestDecorator | null
  ) {
    assertTestSuite(this._currentTestSuite);
    if (decorator === TestDecorator.ONLY) {
      this._includesOnly = true;
    }
    this._currentTestSuite.testCases.push({
      name: applyMarkdown(name),
      run,
      componentsRefs: {},
      callsRegistry: {},
      errors: [],
      skip:
        decorator === TestDecorator.SKIP ||
        this._currentTestSuite.decorator === DescribeDecorator.SKIP,
      decorator,
    });
  }

  public testEach<T>(examples: Array<T>, decorator: TestDecorator | null) {
    return (
      name: string,
      testCase: (example: T, index: number) => void | Promise<void>
    ) => {
      examples.forEach((example, index) => {
        const currentTestCase = async () => {
          await testCase(example, index);
        };
        this.test(
          formatTestName(name, example, index),
          currentTestCase,
          decorator
        );
      });
    };
  }

  public async buildTests() {
    for (const testSuite of this._testSuites) {
      this._currentTestSuite = testSuite;
      await testSuite.buildSuite();
      this._currentTestSuite = null;
    }

    this._setSkipFlags();
  }

  public useWorkletRuntimes(
    count: number,
    assign: (runtimes: WorkletRuntime[]) => void
  ) {
    assertTestSuite(this._currentTestSuite);
    this._currentTestSuite.workletRuntimeUsers.push({ count, assign });
  }

  public beforeAll(job: MaybeAsync<void>) {
    assertTestSuite(this._currentTestSuite);
    this._currentTestSuite.beforeAll = job;
  }

  public afterAll(job: MaybeAsync<void>) {
    assertTestSuite(this._currentTestSuite);
    this._currentTestSuite.afterAll = job;
  }

  public beforeEach(job: MaybeAsync<void>) {
    assertTestSuite(this._currentTestSuite);
    this._currentTestSuite.beforeEach = job;
  }

  public afterEach(job: MaybeAsync<void>) {
    assertTestSuite(this._currentTestSuite);
    this._currentTestSuite.afterEach = job;
  }

  private _setSkipFlags() {
    for (const testSuite of this._testSuites) {
      let skipTestSuite = testSuite.skip;

      if (this._includesOnly) {
        skipTestSuite =
          skipTestSuite || !(testSuite.decorator === DescribeDecorator.ONLY);

        for (const testCase of testSuite.testCases) {
          if (testCase.decorator === TestDecorator.ONLY) {
            skipTestSuite = false;
          } else {
            testCase.skip =
              testCase.skip ||
              !(testSuite.decorator === DescribeDecorator.ONLY);
          }
        }
      }
      testSuite.skip = skipTestSuite;
    }
  }
}
