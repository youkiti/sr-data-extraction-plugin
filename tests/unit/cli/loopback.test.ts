/** @jest-environment node */
import { EventEmitter } from 'node:events';
import { createServer, type Server } from 'node:http';
import { createTokenProvider } from '../../../src/cli/oauth';

jest.mock('node:http', () => ({ createServer: jest.fn() }));

test.each(['listen', 'address', 'request', 'server', 'browser'])('ループバックの異常時もサーバを閉じる (%s)', async failure => {
  const server = Object.assign(new EventEmitter(), {
    listen: (_port: number, _host: string, ready: () => void) => {
      if (failure === 'listen') server.emit('error', new Error());
      else ready();
    },
    address: () => failure === 'address' ? null : { port: 1234 },
    close: (done: () => void) => done(),
    closeAllConnections: jest.fn(),
  });
  jest.mocked(createServer).mockReturnValue(server as unknown as Server);
  const log = jest.fn();
  const provider = createTokenProvider({
    clientId: 'desktop', clientSecret: 'fake-secret', credentialsPath: '',
    log, callbackTimeoutMs: 30, fetchImpl: jest.fn(),
    openBrowser() {
      if (failure === 'browser') throw new Error();
      if (failure === 'server') server.emit('error', new Error());
      if (failure === 'request') {
        const handle = jest.mocked(createServer).mock.calls[0]![0] as unknown as
          (request: { url?: string }, response: { writeHead: jest.Mock; end: jest.Mock }) => void;
        const response = { writeHead: jest.fn(), end: jest.fn() };
        handle({}, response);
        handle({ url: 'http://[' }, response);
      }
    },
  });
  await expect(provider.getAccessToken(true)).rejects.toThrow(/ローカルサーバ|ポート|コールバック|時間切れ/);
  if (failure === 'browser') expect(log).toHaveBeenCalledWith(expect.stringContaining('手で開いて'));
  expect(server.closeAllConnections).toHaveBeenCalled();
});
