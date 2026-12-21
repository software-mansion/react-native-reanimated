# TLA-ts checks for Worklets

Run these commands from the repository root with Node 24.16 and Yarn 4.

```sh
yarn install --immutable
yarn tsc --noEmit -p packages/react-native-worklets/__verification__
yarn dlx tla@0.0.21 "$(git rev-parse --show-toplevel)/packages/react-native-worklets/__verification__/*.tla.ts" -noTE -frame -strictThrows -workers 1
```

To check one model, replace `*` with its name. Each model imports the implementation. Check the output for skipped functions. A passing run covers only the inputs and rules in the model. See the [TLA-ts limits](https://tla-ts.com/docs/limits.md).

## Example

The `abortOrder` model tries up to four changes to the abort listener and handler. It then calls `abort()` twice. Each active listener and handler must run once, in registration order.
