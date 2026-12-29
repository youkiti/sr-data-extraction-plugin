import { extractSpreadsheetId } from '../features/project/spreadsheetId';

export const usage = `使い方: node tools/cli/run.mjs <コマンド>
  create --title <名前> [--pdf <フォルダまたはファイル>] [--protocol <.md/.markdown/.docx> [--schema <.csv/.json>]] [--dry-run]
  import <ID または URL> --pdf <フォルダまたはファイル> [--dry-run]
  status <ID または URL> [--json]
  --help, -h  使い方を表示
npm run cli -- <コマンド> でも同じことができます。`;

export type WriteArgs = {
  command: 'create' | 'import';
  title: string;
  id: string;
  pdf?: string;
  protocol?: string;
  schema?: string;
  dryRun: boolean;
};

const options = {
  create: ['--title', '--pdf', '--protocol', '--schema', '--dry-run'],
  import: ['--pdf', '--dry-run'],
  status: ['--json'],
};

export function parseArgs(argv: string[]): WriteArgs | { command: 'status'; id: string; json: boolean } | 'help' | { error: string } {
  if (argv.includes('--help') || argv.includes('-h')) return 'help';
  const [command, ...args] = argv;
  if (!command) return { error: 'コマンドがありません' };
  if (command !== 'create' && command !== 'import' && command !== 'status') {
    return { error: `知らないコマンドです: ${command}` };
  }
  const values = new Map<string, string>();
  const positional: string[] = [];
  while (args.length) {
    const key = args.shift()!;
    if (!key.startsWith('-')) {
      positional.push(key);
      continue;
    }
    if (!options[command].includes(key)) return { error: `知らないオプションです: ${key}` };
    if (values.has(key)) return { error: `${key} が 2 回あります` };
    if (key === '--dry-run' || key === '--json') {
      values.set(key, '');
      continue;
    }
    const value = args.shift();
    if (!value || value.startsWith('--')) return { error: `${key} に値がありません` };
    values.set(key, value);
  }
  const title = values.get('--title')?.trim() ?? '';
  const pdf = values.get('--pdf');
  const protocol = values.get('--protocol');
  const schema = values.get('--schema');
  let id = '';
  if (command === 'create') {
    if (positional.length) return { error: `余分な引数です: ${positional[0]}` };
    if (!title) return { error: '--title が要ります' };
    if (schema && !protocol) return { error: '--schema には --protocol が要ります' };
  } else {
    if (!positional.length) return { error: 'ID または URL が要ります' };
    if (positional.length > 1) return { error: `余分な引数です: ${positional[1]}` };
    id = extractSpreadsheetId(positional[0]!);
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
      return { error: `スプレッドシートの ID または URL の形ではありません: ${positional[0]}` };
    }
    if (command === 'status') return { command, id, json: values.has('--json') };
    if (!pdf) return { error: '--pdf が要ります' };
  }
  return { command, title, id, pdf, protocol, schema, dryRun: values.has('--dry-run') };
}
