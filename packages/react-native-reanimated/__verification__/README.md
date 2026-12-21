# TLA-ts checks for Reanimated

Run these commands from the repository root with Node 24.16 and Yarn 4.

```sh
yarn install --immutable
yarn tsc --noEmit -p packages/react-native-reanimated/__verification__
yarn dlx tla@0.0.21 "$(git rev-parse --show-toplevel)/packages/react-native-reanimated/__verification__/*.tla.ts" -noTE -frame -strictThrows
```

To check one model, replace `*` with its name. Each model imports the implementation. Check the output for skipped functions. A passing run covers only the inputs and rules in the model. See the [TLA-ts limits](https://tla-ts.com/docs/limits.md).

## Example

The `frameWeb` model checks the web frame callback registry. It tries up to three calls to start, stop or remove a callback after removal. None can schedule a frame. A start call for a second, registered callback must schedule one frame.

The model counts frame requests. It does not check when the browser runs a callback.
