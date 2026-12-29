import { extractSpreadsheetId } from '../features/project/spreadsheetId';

export const usage = `使い方: npm run cli -- <コマンド>
  create --title <名前> [--pdf <フォルダまたはファイル>] [--protocol <.md/.markdown/.docx> [--schema <.csv/.json>]] [--dry-run]
  import <ID または URL> --pdf <フォルダまたはファイル> [--dry-run]
  status <ID または URL> [--json]
  --help, -h  使い方を表示`;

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

export function parseArgs(argv: string[]): WriteArgs | { command: 'status'; id: string; json: boolean } | 'help' | null {
  if (argv.includes('--help') || argv.includes('-h')) return 'help';
  const [command, ...args] = argv;
  if (command !== 'create' && command !== 'import' && command !== 'status') return null;
  const values = new Map<string, string>();
  const positional: string[] = [];
  while (args.length) {
    const key = args.shift()!;
    if (!key.startsWith('-')) {
      positional.push(key);
      continue;
    }
    if (!options[command].includes(key) || values.has(key)) return null;
    if (key === '--dry-run' || key === '--json') {
      values.set(key, '');
      continue;
    }
    const value = args.shift();
    if (!value || value.startsWith('--')) return null;
    values.set(key, value);
  }
  const title = values.get('--title')?.trim() ?? '';
  const pdf = values.get('--pdf');
  const protocol = values.get('--protocol');
  const schema = values.get('--schema');
  let id = '';
  if (command === 'create') {
    if (positional.length || !title || (schema && !protocol)) return null;
  } else {
    if (positional.length !== 1) return null;
    id = extractSpreadsheetId(positional[0]!);
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) return null;
    if (command === 'status') return { command, id, json: values.has('--json') };
    if (!pdf) return null;
  }
  return { command, title, id, pdf, protocol, schema, dryRun: values.has('--dry-run') };
}
