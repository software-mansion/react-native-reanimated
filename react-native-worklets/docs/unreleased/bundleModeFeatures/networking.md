# Networking

In Bundle Mode, Worklet Runtimes come with a dedicated networking module. It's installed on the UI Runtime and on every Worker Runtime that has the [event loop](https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/createWorkletRuntime#enableeventloop) enabled, unless you opt out with [`enableNetworking: false`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/createWorkletRuntime#enablenetworking).

```tsx
const runtime = createWorkletRuntime({ name: 'worker' });

scheduleOnRuntime(runtime, async () => {
  'worklet';
  const response = await fetch('https://swmansion.com');
  console.log(response.status); // 200
});
```

| API                                       | Supported                                             |
| ----------------------------------------- | ----------------------------------------------------- |
| `fetch`, `Headers`, `Request`, `Response` | ✅                                                     |
| `XMLHttpRequest`                          | Asynchronous requests only.                           |
| `Blob`                                    | ✅                                                     |
| `FileReader`                              | `readAsText` and `readAsArrayBuffer` only.            |
| `AbortController`, `AbortSignal`          | ✅, except `AbortSignal.any`.                          |
| `FormData`                                | String fields only, encoded as `multipart/form-data`. |
| Response streaming                        | ❌                                                     |
| `WebSocket`                               | ✅                                                     |

## Remarks

1. Requests share the app's cookie storage and TLS configuration.
2. `fetch` and `XMLHttpRequest` support only `http` and `https` URLs.
3. On iOS, a session configuration set with `RCTSetCustomNSURLSessionConfigurationProvider` applies only to React Native networking. For `fetch` and `XMLHttpRequest` on Worklet Runtimes, use `WorkletsSetCustomNSURLSessionConfigurationProvider`. It doesn't apply to `WebSocket`.
4. On Android, `WebSocket` respects the system proxy settings and the app's cleartext traffic policy. **React Native networking customizations, such as certificate pinning or interceptors, do not apply to `WebSocket`**, as these are separate networking modules.
5. `WebSocket` follows the [WHATWG interface](https://websockets.spec.whatwg.org/) and supports text, binary data, event listeners and subprotocols. Host names must be plain ASCII: internationalized host names, in Unicode or in their `xn--` form, are not supported.

## Reference

Using networking in Bundle Mode is showcased in [Bundle Mode Showcase App](https://github.com/software-mansion-labs/Bundle-Mode-showcase-app).
