import '../lib/i18n/registerAppMessages';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { SheetsAccessDeniedError } from '../lib/google/sheets';
import { googleFetch, GoogleApiError } from '../lib/google/types';
import { parseArgs, usage } from './args';
import { readInputs } from './inputs';
import { createTokenProvider } from './oauth';
import { status } from './status';
import { writeProject } from './write';

export function openBrowser(url: string, platform = process.platform): Promise<void> {
  const command = platform === 'win32' ? 'rundll32' : platform === 'darwin' ? 'open' : 'xdg-open';
  const args = platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject());
    child.unref();
  });
}

function apiError(error: unknown) {
  if (error instanceof SheetsAccessDeniedError) {
    return new Error('ID とログインしたアカウントを確かめてください。拡張と同じ Google Cloud プロジェクトのクライアントを使っているか、このシートを拡張で一度開いて許可してあるかを確かめてください。');
  }
  const cause = error instanceof Error && error.cause instanceof GoogleApiError ? error.cause : error;
  if (!(cause instanceof GoogleApiError)) return error;
  const context = error instanceof Error && error !== cause ? error.message + ' ' : '';
  const prefix = `${context}Google API HTTP ${cause.status}`;
  try {
    const message = JSON.parse(cause.responseBody)?.error?.message;
    return new Error(typeof message === 'string' ? `${prefix}: ${message}` : prefix);
  } catch {
    return new Error(prefix);
  }
}

export async function main(
  argv: string[],
  stdout: (line: string) => void = console.log,
  stderr: (line: string) => void = console.error,
  env = process.env,
): Promise<number> {
  const args = parseArgs(argv);
  if (args === 'help') {
    stdout(usage);
    return 0;
  }
  if ('error' in args) {
    stderr(args.error.replace(/[\r\n]+/g, ' '));
    stderr(usage);
    return 2;
  }
  let inputs;
  if (args.command !== 'status') {
    try {
      inputs = await readInputs(args, stdout);
    } catch (error) {
      stderr((error as Error).message);
      return 1;
    }
    if (args.dryRun) {
      if (args.command === 'import') stdout('手元の PDF の検査だけで、取り込み済みとの照合はしていません。');
      stdout('検査が完了しました。Google には接続していません。');
      return 0;
    }
  }
  const clientId = env.CLI_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.CLI_OAUTH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    stderr('CLI_OAUTH_CLIENT_ID と CLI_OAUTH_CLIENT_SECRET を設定してください。tools/cli/README.md を参照してください。');
    return 2;
  }
  const provider = createTokenProvider({
    clientId, clientSecret, openBrowser, log: stderr,
    credentialsPath: env.SRDE_CLI_CREDENTIALS_PATH || path.join(homedir(), '.sr-data-extraction-plugin/cli-credentials.json'),
  });
  const describe = (error: unknown) => provider.formatError(apiError(error));
  try {
    await provider.getAccessToken(true);
    const google = { fetch, getAccessToken: () => provider.getAccessToken() };
    const response = await googleFetch('https://www.googleapis.com/oauth2/v3/userinfo', { method: 'GET' }, google);
    const { email } = await response.json();
    if (typeof email !== 'string' || !email.trim()) throw new Error('メールアドレスを取得できませんでした。');
    if (args.command === 'status') {
      stdout(await status(args.id, args.json, google));
      return 0;
    }
    return await writeProject(args, inputs!, { email: email.trim(), google, stdout, stderr, describe });
  } catch (error) {
    stderr(describe(error));
    return 1;
  }
}
