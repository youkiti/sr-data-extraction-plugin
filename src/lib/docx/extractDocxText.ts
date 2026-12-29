// mammoth.js による .docx → プレーンテキスト変換（requirements.md §2.2）。
// webpack は package.json の browser フィールドを解決するためブラウザでもこの import で動く。
// features/protocol/parseDocx.ts へ DocxExtractor として注入する（テストは fake で完結）
type MammothApi = typeof import('mammoth');

let mammothLoad: Promise<MammothApi> | null = null;

/** 初回利用時だけロードし、取得失敗時は次の呼び出しで再試行する */
function loadMammoth(): Promise<MammothApi> {
  if (mammothLoad === null) {
    mammothLoad = import(/* webpackChunkName: "mammoth" */ 'mammoth').then(
      (module) => module.default,
    );
    mammothLoad.catch(() => {
      mammothLoad = null;
    });
  }
  return mammothLoad;
}

interface MammothElement {
  type: string;
  value?: string;
  children?: MammothElement[];
}

// extractRawText は段落内の改行を消して前後の語をつなぐため、break だけ改行として扱う。
function elementText(element: MammothElement): string {
  if (element.type === 'text') return element.value!;
  if (element.type === 'tab') return '\t';
  if (element.type === 'break') return '\n';
  const tail = element.type === 'paragraph' ? '\n\n' : '';
  return (element.children ?? []).map(elementText).join('') + tail;
}

export async function extractDocxText(
  buffer: ArrayBuffer,
  toInput: (data: ArrayBuffer) => Parameters<MammothApi['convertToHtml']>[0] = (data) => ({ arrayBuffer: data }),
): Promise<string> {
  const mammoth = await loadMammoth();
  let text = '';
  await mammoth.convertToHtml(toInput(buffer), {
    transformDocument(document: MammothElement) {
      text = elementText(document);
      // 画像の base64 化など、本文の HTML 変換を省く。
      return { ...document, children: [] };
    },
  });
  return text;
}
