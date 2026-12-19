# TLA-ts checks for Worklets and Reanimated

Run these commands from the repository root with Node 24.16 and Yarn 4.

```sh
yarn install --immutable
yarn dlx tla@0.0.21 'verification/*.tla.ts' -noTE -frame -strictThrows
```

The command runs only the models in your checkout. Each model imports the implementation. Check the output for skipped functions. A zero exit code alone does not confirm coverage.

## Example

The `frameWeb` model checks the web frame callback registry. It tries up to three calls to start, stop or remove a callback after removal. None can schedule a frame. A start call for a second, registered callback must schedule one frame.

The model counts frame requests. It does not check when the browser runs a callback. See the [TLA-ts limits](https://tla-ts.com/docs/limits.md).
