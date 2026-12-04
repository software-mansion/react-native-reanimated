import HMRClient from 'metro-runtime/src/modules/HMRClient';

type GlobalWithHmr = typeof globalThis & {
  WebSocket: unknown;
  globalEvalWithSourceUrl?: (code: string, sourceURL: string) => void;
};

const testGlobal = globalThis as GlobalWithHmr;

describe('HMRClient of the vendored metro-runtime', () => {
  let originalWebSocket: unknown;
  let sockets: FakeSocket[];
  let events: string[];
  let clients: HMRClient[];

  beforeEach(() => {
    originalWebSocket = testGlobal.WebSocket;
    sockets = [];
    events = [];
    clients = [];
    testGlobal.WebSocket = class {
      constructor() {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      }
    };
    testGlobal.globalEvalWithSourceUrl = (_code, sourceURL) => {
      events.push(`eval:${sourceURL}`);
    };
  });

  afterEach(() => {
    clients.forEach((client) => client.close());
    testGlobal.WebSocket = originalWebSocket;
    delete testGlobal.globalEvalWithSourceUrl;
  });

  test('calls a listener with the code and source URL before evaluating the module', () => {
    const subscription = HMRClient.addModuleUpdateListener(
      (code, sourceURL) => {
        events.push(`listener:${code}:${sourceURL}`);
      }
    );
    const client = new HMRClient('ws://localhost/hot');
    clients.push(client);
    client.enable();

    sockets[0].receiveUpdate('code-1', 'module-1.js');

    expect(events).toEqual([
      'listener:code-1:module-1.js',
      'eval:module-1.js',
    ]);
    subscription.remove();
  });

  test('keeps delivering and evaluating when a listener throws', () => {
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const failing = HMRClient.addModuleUpdateListener(() => {
      throw new Error('listener failure');
    });
    const working = HMRClient.addModuleUpdateListener((_code, sourceURL) => {
      events.push(`listener:${sourceURL}`);
    });
    const client = new HMRClient('ws://localhost/hot');
    clients.push(client);
    client.enable();

    sockets[0].receiveUpdate('code-1', 'module-1.js');

    expect(events).toEqual(['listener:module-1.js', 'eval:module-1.js']);
    expect(consoleError).toHaveBeenCalledTimes(1);
    failing.remove();
    working.remove();
    consoleError.mockRestore();
  });

  test('stops calling a listener after its subscription is removed', () => {
    const subscription = HMRClient.addModuleUpdateListener(
      (_code, sourceURL) => {
        events.push(`listener:${sourceURL}`);
      }
    );
    const client = new HMRClient('ws://localhost/hot');
    clients.push(client);
    client.enable();

    subscription.remove();
    sockets[0].receiveUpdate('code-1', 'module-1.js');

    expect(events).toEqual(['eval:module-1.js']);
  });

  test('calls a listener registered through another copy of metro-runtime', () => {
    let OtherHMRClient: typeof HMRClient | undefined;
    jest.isolateModules(() => {
      OtherHMRClient = jest.requireActual<typeof HMRClient>(
        'metro-runtime/src/modules/HMRClient'
      );
    });
    expect(OtherHMRClient).not.toBe(HMRClient);
    const subscription = OtherHMRClient!.addModuleUpdateListener(
      (_code, sourceURL) => {
        events.push(`listener:${sourceURL}`);
      }
    );
    const client = new HMRClient('ws://localhost/hot');
    clients.push(client);
    client.enable();

    sockets[0].receiveUpdate('code-1', 'module-1.js');

    expect(events).toEqual(['listener:module-1.js', 'eval:module-1.js']);
    subscription.remove();
  });
  test('reports a module update client until it is closed', () => {
    const client = new HMRClient('ws://localhost/hot');
    clients.push(client);
    expect(HMRClient.hasModuleUpdateClient()).toBe(true);
    client.close();
    expect(HMRClient.hasModuleUpdateClient()).toBe(false);
  });
});

class FakeSocket {
  onopen: (() => void) | null = null;
  onerror: ((error: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;

  send() {}

  close() {}

  receiveUpdate(code: string, sourceURL: string) {
    this.onmessage?.({
      data: JSON.stringify({
        type: 'update',
        body: {
          added: [{ module: [1, code], sourceMappingURL: '', sourceURL }],
          modified: [],
          deleted: [],
          isInitialUpdate: false,
          revisionId: 'revision',
        },
      }),
    });
  }
}
