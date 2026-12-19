# TLA-ts checks for Worklets and Reanimated

Run these commands from the repository root with Node 24.16 and Yarn 4.

```sh
yarn install --immutable
yarn dlx tla@0.0.21 'verification/*.tla.ts' -noTE -frame -strictThrows
```

The command runs only the models in your checkout. Each model imports the implementation. Check the output for skipped functions. A zero exit code alone does not confirm coverage.

## What the models check

Each fix includes its own model. The table lists the full set of checks across the ten pull requests. A branch with only the web frame callback fix runs only `frameWeb`.

| Model | Rule | Bounds |
| --- | --- | --- |
| `abortOrder` | Run the handler and listener once in registration order. | Up to four registrations or clears, then two aborts. |
| `endpoints` | Return the exact output at each endpoint. | Two endpoints, six output values and three modes. |
| `fileReader` | Send `loadend` only for the last read in a chain. | Up to three reads. Each can succeed or fail. |
| `formData` | Keep field order and values through append, set, delete and reset. | Two names, two values and up to three fields. |
| `frameNative` | Run an active callback once per frame. | One callback and up to three frames. It can continue, restart, stop or unregister. |
| `frameWeb` | Ignore calls for a removed callback. | One removed callback and up to three start, stop or remove calls. |
| `requestOrder` | Run only the listeners present at dispatch, in registration order. | Eight request events, seven upload events and both registration orders. |
| `requestRetry` | Start a request only for a valid body. Allow retries after a conversion error. | One POST and up to four attempts through the first success. |
| `reverse` | Keep the same result when both ranges reverse. | Seven inputs, three points, two output values and three modes. |
| `segment` | Apply each side's extrapolation mode outside the input range. | Five inputs, two directions, two output values and three modes per side. |

The models use local queues for timers and frames. They simulate network submission and event delivery. They do not check native code, real timing, thread scheduling or other inputs. Each model checks safety properties only.

See the [TLA-ts limits](https://tla-ts.com/docs/limits.md), [XHR standard](https://xhr.spec.whatwg.org/#dom-formdata-set), [File API](https://www.w3.org/TR/FileAPI/#event-invariants) and [HTML event handlers](https://html.spec.whatwg.org/multipage/webappapis.html#event-handlers).
