// 組み込み fetch の headersTimeout（既定 300 秒）を避け、要求全体の時間切れだけで待つ。
// 文書本文を別の宛先へ送らないよう、HTTP のループバックだけを許可し、リダイレクトは追わない。
import { request, type IncomingMessage } from 'node:http';

export function loopbackFetch(timeoutMs: number): typeof fetch {
  return async (input, init) => {
    if (typeof input !== 'string' && !(input instanceof URL)) throw new TypeError('URL は string または URL で指定してください');
    let url: URL;
    try { url = new URL(input); } catch { throw new Error(''); }
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error(url.hostname);
    const body = init?.body;
    if (body !== undefined && typeof body !== 'string') throw new TypeError('本文は string で指定してください');
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, name) => { headers[name] = value; });
    if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body));
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal != null ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
    signal.throwIfAborted();

    return new Promise<Response>((resolve, reject) => {
      let response: IncomingMessage | undefined;
      const cleanup = () => signal.removeEventListener('abort', abort);
      const fail = (error: unknown) => { cleanup(); reject(signal.aborted ? signal.reason : error); };
      const req = request(url, { method: init?.method ?? 'GET', headers }, async (res) => {
        response = res;
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of res) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          signal.throwIfAborted();
          const responseHeaders = new Headers();
          for (let i = 0; i < res.rawHeaders.length; i += 2) responseHeaders.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
          const status = res.statusCode!;
          const responseBody = [204, 205, 304].includes(status) ? null : new Uint8Array(Buffer.concat(chunks));
          const result = new Response(responseBody, { status, statusText: res.statusMessage, headers: responseHeaders });
          cleanup();
          resolve(result);
        } catch (error) { fail(error); }
      });
      function abort() {
        req.destroy();
        response?.destroy();
        fail(signal.reason);
      }
      req.on('error', fail);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) { abort(); return; }
      try { req.end(body); } catch (error) { req.destroy(); fail(error); }
    });
  };
}
