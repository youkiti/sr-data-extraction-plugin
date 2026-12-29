// テスト専用。未対応の要求は実際のネットワークへ渡さず失敗させる。
const fs = require('node:fs');
const { createHash } = require('node:crypto');

function fakeGoogle(file) {
  const state = file && fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : { files: [], tabs: {}, calls: [] };
  const { files, tabs, calls } = state;

  function read(range) {
    const [tab, cells] = range.split('!');
    const rows = tabs[tab];
    if (!rows) throw new Error('未知のタブ ' + tab);
    if (!cells) return rows;
    if (cells === '1:1') return rows.slice(0, 1);
    if (cells === 'A2:A') return rows.slice(1).map(row => row.slice(0, 1));
    if (cells === 'B2:I') return rows.slice(1).map(row => row.slice(1, 9));
    throw new Error('未知の範囲 ' + range);
  }

  function add(meta) {
    const id = 'file' + (files.length + 1);
    const entry = { id, webViewLink: 'https://drive.google.com/open?id=' + id, parents: ['root'], ...meta };
    files.push(entry);
    return entry;
  }

  async function handle(url, { method = 'GET', body } = {}) {
    const { hostname, pathname, searchParams } = new URL(url);
    const route = decodeURIComponent(pathname);
    calls.push(method + ' ' + route);
    if (hostname === 'oauth2.googleapis.com' && route === '/token' && method === 'POST') {
      return { access_token: 'fake-access', expires_in: 3600 };
    }
    if (hostname === 'www.googleapis.com') {
      if (route === '/oauth2/v3/userinfo' && method === 'GET') return { email: 'me@example.org' };
      if (route === '/drive/v3/files') {
        if (method === 'POST') return add(JSON.parse(body));
        if (method === 'GET') {
          const query = searchParams.get('q');
          const parent = query.match(/'([^']+)' in parents/)[1];
          const name = query.match(/name='([^']+)'/)?.[1];
          return { files: files.filter(item => item.parents.includes(parent) &&
            (name ? item.name === name : item.md5Checksum)) };
        }
      }
      if (route === '/drive/v3/files/sheet' && method === 'GET') return { parents: ['root'] };
      if (route === '/drive/v3/files/sheet' && method === 'PATCH') {
        state.parent = searchParams.get('addParents');
        return {};
      }
      if (route === '/upload/drive/v3/files' && method === 'POST') {
        const bytes = typeof body === 'string' ? Buffer.from(body) : Buffer.from(await body.arrayBuffer());
        const start = bytes.indexOf('\r\n\r\n') + 4;
        const end = bytes.indexOf('\r\n', start);
        const meta = JSON.parse(bytes.subarray(start, end).toString());
        const payload = bytes.subarray(bytes.indexOf('\r\n\r\n', end) + 4, bytes.lastIndexOf('\r\n--'));
        if (/\.pdf$/i.test(meta.name)) meta.md5Checksum = createHash('md5').update(payload).digest('hex');
        else meta.text = payload.toString();
        return add(meta);
      }
    }
    if (hostname === 'sheets.googleapis.com') {
      const base = '/v4/spreadsheets';
      if (method === 'POST' && route === base) {
        for (const sheet of JSON.parse(body).sheets) tabs[sheet.properties.title] = [];
        return { spreadsheetId: 'sheet', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet/edit' };
      }
      if (method === 'GET' && route === base + '/sheet') {
        return { sheets: Object.keys(tabs).map(title => ({ properties: { title } })) };
      }
      if (method === 'GET' && route === base + '/sheet/values:batchGet') {
        return { valueRanges: searchParams.getAll('ranges').map(range => ({ values: read(range) })) };
      }
      if (route.startsWith(base + '/sheet/values/')) {
        const range = route.split('/').at(-1);
        if (method === 'GET') return { values: read(range) };
        const tab = tabs[range.split('!')[0]];
        const rows = JSON.parse(body).values.map(row => row.map(String));
        if (method === 'PUT' && range.endsWith('!A1')) {
          tab[0] = rows[0];
          return {};
        }
        if (method === 'POST' && range.endsWith('!A1:append')) {
          tab.push(...rows);
          return { updates: { updatedRows: rows.length } };
        }
      }
    }
    throw new Error('未対応の要求 ' + method + ' ' + route);
  }
  return { state, fetch: async (...args) => {
    const result = await handle(...args);
    if (file) fs.writeFileSync(file, JSON.stringify(state));
    return Response.json(result);
  } };
}

const csv = 'section,field_name,field_label,entity_level,data_type,extraction_instruction\nmethods,design,Design,study,text,Report study design.';
function schema(fieldName = 'design') {
  return JSON.stringify({
    format: 'sr-data-extraction-schema', formatVersion: 1,
    source: { projectName: '研究', schemaVersion: 1, exportedAt: '2026-12-01', exportedBy: 'me@example.org' },
    fields: [{ section: 'methods', fieldName, fieldLabel: 'Design', entityLevel: 'study', dataType: 'text',
      extractionInstruction: 'Report study design.', required: true, maxQuotes: null, multiSelect: null,
      unit: null, allowedValues: null, example: null, note: null }],
    outcomesPerRequest: 'auto',
    outcomes: [{ outcomeId: 'pain', outcomeLabel: 'Pain', description: null, typicalTimepoints: null, note: null }],
  });
}
module.exports = { fakeGoogle, csv, schema };
if (process.env.SRDE_FAKE_GOOGLE) globalThis.fetch = fakeGoogle(process.env.SRDE_FAKE_GOOGLE).fetch;
