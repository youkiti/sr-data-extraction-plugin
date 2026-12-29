import { dedupSelections, DUPLICATE_REASON_LABELS } from '../features/documents/dedupSelections';
import { readDocuments } from '../features/documents/documentRepository';
import { importDocuments } from '../features/documents/importDocuments';
import { ensureStudyDataColumns } from '../features/extraction/annotationRepository';
import { createProject } from '../features/project/createProject';
import { loadProjectMeta } from '../features/project/selectProject';
import { saveProtocol } from '../features/protocol/saveProtocol';
import { saveSchemaVersion } from '../features/schema/saveSchemaVersion';
import { ensureChildFolder } from '../lib/google/drive';
import { GoogleApiError, type GoogleApiDeps } from '../lib/google/types';
import type { WriteArgs } from './args';
import type { Inputs } from './inputs';
import { extractPdfPages, loadPdf } from './nodePdf';
import { sheetUrl } from './status';

const stageLabels = { copy: 'コピー', extract: '本文の抽出', save: '一覧への追記' };

interface Context {
  google: GoogleApiDeps;
  email: string;
  describe(error: unknown): string;
  stdout(line: string): void;
  stderr(line: string): void;
}

export async function writeProject(args: WriteArgs, inputs: Inputs, ctx: Context): Promise<number> {
  const { google, email, describe, stdout, stderr } = ctx;
  const creating = args.command === 'create';
  let stage = creating ? 'プロジェクト作成' : 'プロジェクト読み込み';
  let id = args.id;
  let folderId = '';
  let folder = '';
  const done: string[] = [];
  const report = (print: Context['stdout']) => {
    if (id) {
      print(`spreadsheet_id: ${id}`);
      print(`url: ${sheetUrl(id)}`);
    }
    if (folderId) print(`folder_id: ${folderId}`);
    if (folder) print(`folder_url: ${folder}`);
    done.forEach(line => print(line));
  };

  try {
    let documentsFolderId: string;
    let extractedTextsFolderId: string;
    let rawProtocolsFolderId = '';
    if (creating) {
      const project = await createProject({ projectTitle: args.title, createdBy: email }, google, {
        onCreated(created) {
          if (created.kind === 'folder') {
            folderId = created.id;
            folder = created.url;
          } else {
            id = created.id;
          }
        },
      });
      documentsFolderId = project.subfolders.documents.id;
      extractedTextsFolderId = project.subfolders.extractedTexts.id;
      rawProtocolsFolderId = project.subfolders.rawProtocols.id;
      done.push('プロジェクト作成済み');
    } else {
      const meta = await loadProjectMeta(id, google);
      id = meta.spreadsheetId;
      folderId = meta.driveFolderId;
      folder = `https://drive.google.com/drive/folders/${folderId}`;
      stage = '文献フォルダの準備';
      documentsFolderId = (await ensureChildFolder('documents', meta.driveFolderId, google)).id;
      extractedTextsFolderId = (await ensureChildFolder('extracted_texts', meta.driveFolderId, google)).id;
    }

    let failed = false;
    if (inputs.selections.length) {
      stage = 'PDF の重複照合';
      const { accepted, skipped, knownMd5 } = await dedupSelections({
        selections: inputs.selections,
        existingDocuments: creating ? [] : await readDocuments(id, google),
        documentsFolderId: creating ? null : documentsFolderId,
      }, { google });
      stage = '文献の保存';
      // importDocuments は例外を文字列にする。最後の HTTP 応答を控え、ファイルごとに理由を補う。
      const reasons = new Map<string, string>();
      let current = '';
      const upload: GoogleApiDeps = {
        ...google,
        async fetch(url, init) {
          const response = await google.fetch(url, init);
          const key = String(url).includes('sheets.googleapis.com/') ? 'save' : current;
          reasons.delete(key);
          if (!response.ok) {
            const body = await response.clone().text();
            reasons.set(key, describe(new GoogleApiError('', response.status, String(url), body)));
          }
          return response;
        },
      };
      const { imported, duplicateKeys, failures } = accepted.length
        ? await importDocuments({
          spreadsheetId: id, selections: accepted, documentsFolderId, extractedTextsFolderId,
          knownMd5, importedBy: email,
        }, { google: upload, loadPdf, extractPdfPages, onProgress: item => { current = item.key; } })
        : { imported: [], duplicateKeys: [], failures: [] };
      done.push(`取り込み ${imported.length} 件、スキップ ${skipped.length + duplicateKeys.length} 件、失敗 ${failures.length} 件`);
      for (const item of skipped) done.push(`${item.filename}: ${DUPLICATE_REASON_LABELS[item.reason]}`);
      for (const key of duplicateKeys) done.push(`${key}: ${DUPLICATE_REASON_LABELS.same_content}`);
      for (const item of failures) {
        const reason = reasons.get(item.stage === 'save' ? 'save' : item.key) ?? describe(new Error(item.detail));
        done.push(`${item.filename} (${stageLabels[item.stage]}): ${reason}`);
      }
      // 一括追記の失敗時は、どこまで書き込まれたか判断できない。
      if (failures.some(item => item.stage === 'save')) throw new Error('文献の一括追記に失敗しました。');
      failed = failures.length > 0;
    } else {
      done.push('取り込み 0 件、スキップ 0 件、失敗 0 件');
    }

    if (inputs.protocol) {
      stage = 'プロトコルの保存';
      const protocol = await saveProtocol({
        spreadsheetId: id, rawProtocolsFolderId, parsed: inputs.protocol, createdBy: email,
      }, { google });
      done.push(`プロトコル v${protocol.version}`);
      if (inputs.schema) {
        stage = '表のデザインの保存';
        const { version, fields } = await saveSchemaVersion({
          ...inputs.schema, spreadsheetId: id, createdBy: email, createdByType: 'user_edit',
          protocolVersion: protocol.version, existingFields: [], parentVersion: null, listModeBefore: false,
        }, { google });
        done.push(`表のデザイン v${version.schemaVersion}、項目 ${fields.length} 件`);
        const names = fields.filter(field => field.entityLevel === 'study').map(field => field.fieldName);
        try {
          await ensureStudyDataColumns(id, names, google);
        } catch (error) {
          stderr(`警告: StudyData の列を同期できませんでした。 ${describe(error)}`);
        }
      }
    }
    report(stdout);
    if (creating) stdout('拡張のプロジェクトを開く欄に url を貼ると開けます。');
    return failed ? 1 : 0;
  } catch (error) {
    stderr(`${stage}で停止しました。 ${describe(error)}`);
    report(stderr);
    if (creating) {
      if (!id) stderr('Google ドライブの SR Data Extraction フォルダを確かめてください。');
      stderr('同じコマンドを再実行すると別のプロジェクトがもう 1 つできます。画面で開いて続きを行うか、作りかけのフォルダをゴミ箱へ移してからやり直してください。');
    } else {
      stderr('再実行の前に画面の文献一覧で何が入ったかを確かめてください。');
    }
    return 1;
  }
}
