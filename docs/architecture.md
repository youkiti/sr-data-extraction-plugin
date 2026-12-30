# ディレクトリ構造案 / アーキテクチャ概要（v0.1）

- **作成日**: 2026-07-02
- **対象**: sr-data-extraction-plugin の `src/` 配下構成、ビルド構成、テスト方針
- **位置づけ**: 実装着手時に承認を取る起案。UI フレームワークは sr-query-builder / tiab-review と同じく **vanilla TypeScript** で確定
- **参照**: sr-query-builder-plugin の [docs/architecture.md](../sr-query-builder-plugin/docs/architecture.md) と同構成

## 1. ルート構成

```
sr-data-extraction-plugin/
├── .github/workflows/ci.yml       # CI-1（typecheck + lint + jest + dev ビルド + 本番バンドル予算。test-strategy.md §4）
├── docs/
│   ├── requirements.md
│   ├── ui-flow.md
│   ├── architecture.md            # 本ファイル
│   ├── ui-states.md
│   └── test-strategy.md
├── src/                           # 全ソース（HTML / CSS / TS が同居。webpack がコピー）
├── tests/
│   ├── setup/                     # jest 共通セットアップ（chrome モック等）
│   ├── fixtures/                  # テスト用 PDF fixture（test-strategy.md §2.2）
│   ├── unit/                      # 単体テスト（src/ 構成をミラー）
│   └── e2e/                       # Playwright（ルート別 spec + axe）
├── hosted/                        # GitHub Pages でホストする Drive Picker ページ（picker.html + README.md）
├── video/                         # 操作解説動画の制作パイプライン（tiab-review-plugin/video からの移植。§8）
├── tools/                         # 開発補助スクリプト（playwright-server.js / selenium/ / release/pack.ps1）
│   └── cli/                       # Node 用の起動スクリプトと偽の Google を使うテスト
├── experiments/                   # 抽出精度ベンチマーク（requirements.md §8。tiab-review の運用を踏襲）
├── sr-query-builder-plugin/       # サブモジュール（要件・UI 構成の参照実装）
├── tiab-review-plugin/            # サブモジュール（技術スタック・オフライン同期の参照実装）
├── .env.example                   # OAUTH_CLIENT_ID のテンプレ
├── eslint.config.mjs
├── .gitignore
├── .prettierrc
├── .stylelintrc.cjs
├── jest.config.ts
├── package.json
├── playwright.config.ts
├── tsconfig.json
├── webpack.config.js
├── LICENSE                        # MIT
├── README.md                      # データフロー図 + KAKENHI 25K13585 funding 表記
├── README.en.md                   # 英語版 README（日本語版の要約。正典は README.md。「なにをするツールか」「データフロー」「利用者向けセットアップ」を変える PR は対応節も更新する。issue #259）
├── THIRD_PARTY_NOTICES.md
├── AGENTS.md                      # 作業規則の正典
└── CLAUDE.md                      # AGENTS.md を読み込むポインタ
```

## 2. `src/` 配下

sr-query-builder と同じ方針：**UI ライブラリは使わず素の TypeScript + DOM API**。画面ごとのフォルダに HTML・CSS・TS を同居させ、`copy-webpack-plugin` で `dist/` へ転写する。

```
src/
├── manifest.json                  # MV3 manifest。webpack ビルド時に OAUTH_CLIENT_ID 置換
├── _locales/
│   ├── ja/messages.json           # 既定
│   └── en/messages.json           # P1
├── icons/
│
├── cli/                           # Node での引数処理、手元の検査、認証、作成・取り込み・状況確認
├── popup/                         # S1: プロジェクト選択・新規作成
│   ├── popup.html / popup.ts / popup.css
│   └── bootstrap.ts
│
├── app/                           # メインビュー（chrome.tabs.create で開くフルページ）
│   ├── app.html / app.ts / app.css
│   ├── bootstrap.ts               # DI 配線（views × services × navigate）
│   ├── router.ts                  # #/home 〜 #/export のルート定義
│   ├── store.ts                   # in-memory ストア（currentProject のみ chrome.storage.local へ永続化）
│   ├── guards.ts                  # 前提条件ガード（ui-flow.md §4）
│   ├── services/                  # 画面とドメインロジックの仲介
│   │   ├── documentsService.ts
│   │   ├── protocolService.ts
│   │   ├── schemaService.ts
│   │   ├── extractionService.ts   # pilot / full / single_document の実行管理
│   │   ├── verifyService.ts       # 判定保存 + undo 履歴
│   │   └── exportService.ts
│   ├── guide/                     # 操作ツアーのカード・配置・一覧・提案とストアからのイベント生成
│   ├── views/                     # 各ルートの描画関数（render(state, ctx): HTMLElement。ctx は views/types.ts の ViewContext）
│   │   ├── homeView.ts
│   │   ├── documentsView.ts
│   │   ├── protocolView.ts        # sr-query-builder から移植
│   │   ├── schemaView.ts          # 表形式スキーマエディタ
│   │   ├── pilotView.ts
│   │   ├── extractView.ts
│   │   ├── verifyView.ts          # 2 ペイン検証（中核）
│   │   ├── dashboardView.ts
│   │   └── exportView.ts
│   └── ui/                        # DOM ヘルパ
│       ├── dom.ts / toast.ts / modal.ts
│       ├── pressGate.ts           # 押下中のストア更新による再描画を保留
│       ├── statusChip.ts          # 判定チップ（tiab-review トンマナ）
│       └── pdfViewer.ts           # PDF.js canvas + テキスト層 + ハイライトオーバーレイの UI コンポーネント
│
├── options/                       # S11: BYOK 設定（Gemini API キー等）
│   ├── options.html / options.ts / options.css
│   └── bootstrap.ts
│
├── background/
│   └── service-worker.ts
│
├── features/                      # ドメイン機能（UI に依存しない純粋ロジック）
│   ├── project/
│   │   ├── createProject.ts       # スプレッドシートの全タブ + Drive フォルダ 4 種の生成
│   │   ├── spreadsheetId.ts       # 共有 URL から ID を取り出す
│   │   ├── selectProject.ts
│   │   └── projectStore.ts
│   ├── documents/
│   │   ├── importDocuments.ts     # Picker 選択 → documents/ へコピー（Q9）→ テキスト抽出 → Documents 追記
│   │   ├── extractTextLayer.ts    # PDF バイト列 → テキスト層 + text_status + extracted_texts 本文
│   │   ├── extractedText.ts       # extracted_texts/{id}.txt の形式（form feed 区切り）の serialize / parse
│   │   ├── detectTextStatus.ts    # ok / partial / no_text_layer 判定（全ページ反復の定型行=複写スタンプ等を除外して数える）
│   │   ├── loadDocumentPages.ts   # text_ref → ページ別テキスト復元（extractionService へ注入）
│   │   └── documentRepository.ts
│   ├── protocol/                  # sr-query-builder から移植（parseManual / parseMarkdown / parseDocx /
│   │                              #   protocolRepository〔ProtocolBlocks 関連は除外〕）+ saveProtocol
│   │                              #   （raw_protocols/ 退避 → 新 version 追記。LLM 抽出なし）
│   ├── schema/
│   │   ├── parseSchemaImportFile.ts  # 画面と CLI で共通の CSV・JSON 読み込み
│   │   ├── skills/draftSchema.ts  # draft-schema skill（プロンプト構築 + 応答スキーマ + パース）
│   │   ├── schemaRepository.ts    # SchemaVersions / SchemaFields I/O（追記のみ）
│   │   ├── saveSchemaVersion.ts   # 「版として確定」パイプライン（検証 → 採番 → 追記）
│   │   ├── validateField.ts       # field_name の snake_case・重複・enum 許容値等のバリデーション
│   │   ├── types.ts               # SchemaEditorRow（エディタ行）
│   │   └── presets/outcomeTemplates.ts  # 二値 / 連続アウトカムのメタ解析入力テンプレート（§3.3）
│   ├── extraction/
│   │   ├── skills/extractData.ts  # extract-data skill（構造化 JSON 強制）
│   │   ├── skills/relocateQuote.ts# P1: アンカリング失敗 quote の再特定
│   │   ├── planRun.ts             # document × スキーマのバッチ分割 + トークン / コスト概算
│   │   ├── executeRun.ts          # 実行・進捗・partial_failure 処理
│   │   ├── validateAiOutput.ts    # zod 検証 + 「値と quote の矛盾 → confidence=low 強制」
│   │   ├── aiAnnotationRows.ts    # Evidence → ai annotator 行の転記素材（純粋関数。§4.3）
│   │   ├── evidenceRepository.ts  # Evidence タブ I/O（追記のみ）
│   │   ├── annotationRepository.ts# StudyData / ResultsData の annotator 行 I/O（upsert + 重複キー検出 + 値列の追加）
│   │   └── runRepository.ts       # ExtractionRuns タブ I/O（実行完了時に確定 status で 1 行追記）
│   ├── anchoring/                 # 技術的中核（requirements.md §5）
│   │   ├── normalizeText.ts       # 空白圧縮 / ハイフネーション結合 / リガチャ / NFKC
│   │   ├── anchorQuote.ts         # exact → normalized → fuzzy の段階的マッチング
│   │   ├── fuzzyMatch.ts          # スライディングウィンドウ + 編集距離（quote 長の 15% 閾値）
│   │   └── highlightMap.ts        # マッチ文字範囲 → テキスト層 span 座標への写像
│   ├── verification/
│   │   ├── decide.ts              # accept / edit / reject / not_reported → annotator 行更新 + Decisions 追記
│   │   └── undoHistory.ts
│   └── export/
│       ├── buildStudyWideCsv.ts   # StudyData の確定 annotator 行（Q6）
│       ├── buildResultsLongCsv.ts # ResultsData の long（arm / outcome / RoB）
│       ├── buildAuditCsv.ts       # Evidence + Decisions の結合
│       └── csvEncode.ts           # UTF-8 BOM 付き
│
├── lib/                           # 外部 API / 低レベルユーティリティ
│   ├── help/topics.ts             # 画面・機能とヘルプの対応表の正本。説明は hosted/help.html を
│   │                              #   唯一の正本とし、アプリ側の対応表に説明文を持たない
│   ├── google/
│   │   ├── auth.ts / sheets.ts / drive.ts / identity.ts   # 既存 2 拡張から流用
│   │   └── picker.ts              # Drive Picker（drive.file スコープ）。MV3 は apis.google.com を
│   │                              #   拡張ページで読めないため、ホスト済みページ（hosted/picker.html を
│   │                              #   GitHub Pages へデプロイ）+ externally_connectable メッセージングで実装
│   │                              #   【決定 2026-07-02。トークンは URL に載せず ready 応答で受け渡す】
│   ├── pdf/
│   │   ├── loadPdf.ts             # pdfjs-dist 初期化（worker は同梱、CSP 準拠。バージョンは 6.5.438 固定。古い Chrome でも動くよう legacy 版を使う。§3.1）
│   │   └── textLayer.ts           # ページ別テキスト + span 座標の取得（anchor-spike の抽出ロジックを正式化）
│   ├── docx/
│   │   └── extractDocxText.ts     # mammoth の文書から段落内の改行を残して本文を抽出（features/protocol の DocxExtractor 実装）
│   ├── llm/
│   │   ├── LLMProvider.ts         # interface（テキスト入力 + PDF 直接入力の両対応 ※Q3）
│   │   ├── GeminiProvider.ts      # MVP 実装
│   │   ├── OpenRouterProvider.ts  # OpenAI 互換 API（sr-query-builder から移植）
│   │   ├── providerFactory.ts
│   │   ├── apiLogger.ts           # LLMApiLog + Drive 保存（プロンプト版数も記録）
│   │   └── apiLogRepository.ts    # LLMApiLog タブへの行追記（apiLogger の appendLogEntry 実装）
│   ├── storage/
│   │   ├── chromeStorage.ts / secretsStore.ts
│   │   └── offlineQueue.ts        # tiab-review の実装を共通化して流用
│   └── diagnostics/
│       ├── apiErrorLog.ts         # Google API 失敗の診断ログ（issue #249）。ApiErrorLog タブへの
│       │                          #   ローカル退避キュー + フラッシュ + 自動タブ作成をここに実装する
│       │                          #   （lib/ から features/ を import できないため、reviewerRepository.ts
│       │                          #   と同じ「タブが無ければ書き込み時に自動作成する」パターンを複製）
│       └── apiName.ts             # GoogleApiError.endpoint（URL）→ 'drive.files.get' 等の短い API 名
│
├── domain/                        # 型定義・スキーマ（純粋型、runtime 依存ゼロ）
│   ├── project.ts / document.ts / protocol.ts
│   ├── schemaField.ts / schemaVersion.ts
│   ├── annotation.ts              # annotator / annotator_type と StudyData・ResultsData 行の型
│   ├── evidence.ts / decision.ts / extractionRun.ts
│   ├── anchor.ts                  # anchor_status / マッチ結果型
│   ├── exportLog.ts / llmApiLog.ts / apiErrorLog.ts
│   └── sheetsSchema.ts            # 16 タブ（Meta / Protocol / Documents / SchemaVersions / SchemaFields / ExtractionRuns / StudyData / ResultsData / ArmStructures / Evidence / Decisions / LLMApiLog / ExportLog / Reviewers / ApiErrorLog）の列定義。StudyData の値列はスキーマから動的生成
│
├── styles/
│   ├── tokens.css                 # tiab-review トンマナのカラートークン + ハイライト色
│   └── globals.css
│
└── utils/
    ├── uuid.ts / iso8601.ts / sanitizeSecret.ts
    └── entityKey.ts               # entity_key（arm:1 / outcome:x|arm:1|time:30d）の生成・パース
```

### 2.1 レイヤ依存ルール

```
entries (popup / app / options / background)
            ↓
views / ui
            ↓
features
            ↓
lib / domain
            ↓
utils
```

- `src/cli/` は独立した Node 用の入口。参照先は cli、features、lib、domain、utils に限る。画面や background を参照しない。`tools/cli/run.mjs` が起動ごとに `.tmp/` の下に `cli-` で始まる一時フォルダを作り、そこへコンパイルして終了時に削除する。
- 上位は下位を import 可、逆は不可。ESLint の `no-restricted-imports`（`eslint.config.mjs` のディレクトリ別 `patterns`）で機械的に強制。相対パスはディレクトリの深さに応じて照合し、同じレイヤ内の同名ファイルを誤検出しない
- `domain/` は純粋型のみ。runtime バリデーションは `features/*` 側で zod
- LLM プロンプトは `features/*/skills/*.ts` の TS 定数として持ち（sr-query-builder の実装方式に合わせる。当初案の `skills/*.md` asset 読み込みは webpack / jest への loader 追加コストに見合わないため不採用）、明示版数（例: `EXTRACT_DATA_PROMPT_VERSION`）を `LLMApiLog` に記録する
- プロンプトの版数（RAISE 3: 文面を変えたら版を上げる。issue #381）: 4 つの skill（extract-data / draft-schema / relocate-quote / ask-paper）のシステムプロンプト・応答スキーマ・固定入力から作ったユーザープロンプトのハッシュを、版数と組にして `tests/unit/features/promptVersionFingerprint.test.ts` に固定している。文面を変えてこのテストが落ちたら、その skill の `*_PROMPT_VERSION` を 1 上げ、テストの version とハッシュ（失敗メッセージに出る現在値）を同じ PR で更新する（`EXTRACT_DATA_PROMPT_VERSION` を上げたときは `npm run facts` も実行し、版数を固定している skill 側のテストも直す）

### 2.2 UI 実装方針

- UI ライブラリは使わない（既存 2 拡張と揃える）
- 各 view は「`render(state, ctx): HTMLElement` を返す純粋関数」（`ctx` は `views/types.ts` の `ViewContext`。サービス呼び出し等の副作用はここ経由）、状態は `app/store.ts` の中央ストアで単方向フロー
- **例外**: `ui/pdfViewer.ts` は PDF.js の canvas 描画・スクロール位置などリッチな内部状態を持つため、再レンダで破棄されない**長寿命コンポーネント**として実装する（store の再描画から分離。sr-query-builder の `draftRun` / `expandRun` と同じ思想）

### 2.3 quote アンカリングのデータフロー

```
extract-data skill ──ai_quote/ai_page──▶ anchorQuote()
extracted_texts/{id}.txt（ページ別）──▶   ├─ exact（ai_page ± 1）
                                          ├─ normalized（全ページ）
                                          ├─ fuzzy（編集距離 15%）
                                          └─ failed → verifyView のフォールバック検索 UI
anchorQuote() ──文字範囲──▶ highlightMap() ──span 座標──▶ pdfViewer オーバーレイ描画
```

- アンカリングは**取り込み済みテキスト層（extracted_texts）に対して実行**し、結果（`anchor_status` + 文字オフセット）を `Evidence` 保存時に確定する。ビューア表示時は座標写像のみ行う（再計算しない）

### 2.4 操作ツアーの追加と並列作業

動画が要るなら `npm run video:tours -- <ID>` で生成する（前提と読み替え表は [video/README.md](../video/README.md) の「操作ツアーの解説動画」を参照）。

定義は `src/lib/guide/tours/<名前>.ts`、固有条件と状態の立ち上がりイベントは `src/app/guide/adapters/<名前>.ts` に置く。登録順が一覧の表示順になる。空の枠は `draft: true`・`steps: []` とし、一覧・提案・開始から除外する。

追加済みの枠に手順を入れる順序は、定義を書く → 固有の条件・イベントを自分の型とアダプタに足す → 対象に `data-tour` を付ける → 日英辞書の自分の区画の Desc 直後に文言を足す（i18n テストの登録キー数の固定値も合わせる）→ `draft: true` を外す → テスト、とする。新しい ID の枠を増やす場合は、先に共有ファイルの型・登録・条件合成を別の変更で整える。

- 並列作業で触ってよいのは、自分の `src/lib/guide/tours/<名前>.ts`、自分の `src/app/guide/adapters/<名前>.ts`、日英辞書の自分の区画、対象画面への `data-tour` 属性の追加、自分のテストファイル。
- 共有ファイルへの変更は別に分ける: `tours/index.ts`・`tours/types.ts`・`tourConditions.ts`・`guideEvents.ts`・`adapters/index.ts`・実行部（`tourRunner.ts`・`placement.ts`・`index.ts`）・`tourProgress.ts`。i18n の登録キー数の固定値は共有テストにあるため、並列作業の統合時に合算する。

## 3. ビルド構成

### 3.1 webpack エントリ

| エントリ | 出力 |
|---|---|
| `src/background/service-worker.ts` | `dist/background/service-worker.js` |
| `src/popup/popup.ts` | `dist/popup/popup.js` |
| `src/app/app.ts` | `dist/app/app.js` |
| `src/options/options.ts` | `dist/options/options.js` |

- `npm run build:demo`（`webpack --mode development --env demo`）は動画収録用の**デモビルド**を
  `dist-demo/` へ出力する。`background/service-worker.ts` はそのまま使い、
  `popup/popup.ts` / `app/app.ts` / `options/options.ts` の 3 エントリだけを
  `src/demo/popup-entry.ts` / `src/demo/app-entry.ts` / `src/demo/options-entry.ts` へ差し替える
  （`webpack.config.js` の `isDemo` 分岐。通常の `dev` / `production` ビルドの挙動は変えない）。
  各デモエントリは起動直後に fetch モック（`src/demo/fetchMock.ts`）をインストールし、
  `chrome.storage.local`（選択中プロジェクト・ダミー API キー）とインメモリ Sheets ストア
  （`src/demo/seed.ts`）をシードしてから、実物のエントリ処理（`bootstrapApp` 等）を動的 import する。
  `src/app/services/factories.ts` / `src/lib/google/auth.ts` / `src/lib/google/identity.ts` /
  `src/lib/google/picker.ts` の 4 ファイルは `NormalModuleReplacementPlugin` で
  `src/demo/googleDeps.ts` / `src/demo/auth.ts` / `src/demo/identity.ts` / `src/demo/picker.ts`
  へビルド設定だけで差し替わる（**既存 `src/` の実装は 1 行も変更しない**）。詳細は
  `src/demo/*` 各ファイル冒頭のコメントと [video/fixtures/README.md](../video/fixtures/README.md) を参照
- UI 文言辞書はページ共通群（`popup.` / `options.` / `common.` / `modelSelect.`）と app 群に分割し、popup / options にはページ共通群だけを同梱、app 起動時に app 群を登録する。新しいキーを popup / options から参照する場合はページ共通群へ置き、取りこぼしは unit テストで参照元とともに検出する。
- `mammoth` / `pdfjs-dist` 本体は dynamic import で `dist/chunks/mammoth.js` / `dist/chunks/pdfjs.js` へ分割し、docx テキスト抽出 / PDF ロードの初回呼び出し時に取得する。ロード中の Promise は共有し、取得失敗時には次回呼び出しで再試行する。
- mermaid 13 は `@mermaid-js/mermaid-base` と `@mermaid-js/diagram-flowchart` を 1 つの遅延チャンク（`chunks/mermaid.js`）にまとめる。ビルド間で API が変わりうるため、公式の指示どおり両パッケージの版を完全固定し、更新時も必ず同じ版にそろえる。`strict` は画像ノードの HTTPS URL を許すため、論文や AI 出力に由来する図から外部通信が起きないよう `securityLevel: 'stricter'` を使う。`layout: 'dagre'` で初期化し、フロー図だけを登録する。未登録の図種には未対応の理由を表示し、数式（`$$…$$`）も描画前に未対応と判定する。
- `pdfjs-dist` の **worker（`pdf.worker.min.mjs`）は `copy-webpack-plugin` で `dist/` へ同梱**（CDN 参照不可、MV3 CSP 準拠）。`GlobalWorkerOptions.workerSrc` は `chrome.runtime.getURL()` で解決
- pdfjs-dist 6.5.438 でも、文書の解放は `PDFDocumentProxy.loadingTask.destroy()`、ページ描画は `render({ canvas, viewport })` を使う。任意の描画用 worker（`pdf.renderer.*`）は `GlobalWorkerOptions.rendererSrc` を設定した場合に使われるため、設定していない本拡張では追加同梱しない。
- **pdfjs-dist は本番も legacy 版を使う**（main は `webpack.config.js` の `resolve.alias`（`pdfjs-dist$` を `legacy/build/pdf.mjs` へ）、worker は `legacy/build/pdf.worker.min.mjs` を同梱。出力名は `pdf.worker.min.mjs` のまま）。通常版は `Uint8Array.prototype.toHex`（Chrome 140 で追加）・`Map.prototype.getOrInsertComputed`・`Math.sumPrecise` などの新しい組み込みを前提にし、PDF の指紋を作る処理で `toHex()` を必ず呼ぶため、古い Chrome ではどの PDF も「n.toHex is not a function」で取り込みに失敗する。legacy 版はその代わりの実装を同梱する。main と worker は必ず同じ系統（両方 legacy）にそろえる。cmaps・wasm・standard_fonts・iccs は legacy 版が持たず通常版と共通なので、コピー元は変えない。回帰は `tests/e2e/pdf-ccitt.spec.ts` が、これらの組み込みを消した状態で描画できることで検知する
- **既定 CMap（`cmaps/*.bcmap`）も同様に `dist/cmaps/` へ同梱**し、`getDocument` の `cMapUrl` に `chrome.runtime.getURL('cmaps/')` を渡す（issue #95: 和文 PDF の CID フォントは既定 CMap がないとテキスト抽出がほぼ空になる）
- **画像デコーダの wasm（`dist/wasm/`）・標準 14 フォント（`dist/standard_fonts/`）・既定 ICC プロファイル（`dist/iccs/`）も同梱**し、`getDocument` にそれぞれ `wasmUrl` / `standardFontDataUrl` / `iccUrl` を渡す。pdfjs-dist 6.x は CCITTFax/JBIG2・JPEG2000・ICC のデコーダが wasm 実装になっており、`wasmUrl` 未指定だと `Jbig2Error` 等で初期化に失敗し、スキャン PDF の該当ページ（CCITTFaxDecode 等）が白紙になる（テキスト層は無事なためハイライトだけ出る症状）。`quickjs-eval.*`（PDF 内 JavaScript の隔離実行用）は本拡張が使わないため同梱から除外する。manifest には `content_security_policy.extension_pages` に `'wasm-unsafe-eval'` を追加している。この CSP による wasm の実行許可を前提として、画像デコーダの JavaScript 版フォールバック（`*_nowasm_fallback.js`）は同梱しない。
- `.env` 運用（`OAUTH_CLIENT_ID` / `LOCAL_OAUTH_CLIENT_ID`）、dev ビルドの拡張名 `(dev)` 付与、固定 `key` による拡張 ID 固定は sr-query-builder の `webpack.config.js` / `release-alpha.ps1` を踏襲

- ヘルプ相談の小節データは `hosted/help.html` からビルド時に生成し、dynamic import で `help-sections-ja` / `help-sections-en` チャンクへ分離する。相談の利用時に必要な言語だけ取得する。

### 3.2 npm スクリプト

`dev` / `watch` / `build` / `bundle:report` / `bundle:check` / `syntax:check` / `build:demo` / `pack:release` / `lint` / `lint:css` / `typecheck` / `test` / `test:watch` / `test:coverage` / `test:e2e` / `test:e2e:ui` / `manual:check` / `video:setup` / `video:record` / `video:tts` / `video:assemble`。

`bundle:report` は `npm run bundle:report -- /tmp/stats.json` で webpack stats のエントリ資産・チャンク別に npm パッケージと `src/` の寄与を表示する。stats は本番ビルドに `--profile --json=/tmp/stats.json` を追加して生成する（本番用の `WEBAUTH_CLIENT_ID` が必要）。資産サイズは圧縮後、モジュールの寄与は圧縮前の KB（1024 bytes）で、合計値は一致しない。

本番バンドルの上限は `tools/bundle/budget.json` で管理する。上記の stats を使い、
`npm run bundle:check -- /tmp/stats.json` で検査する。対象は 4 エントリそれぞれの初期 JS の合計
（共有チャンクを含み、source map と CSS は除外）、`chunks/pdfjs.js`、`pdf.worker.min.mjs`。
サイズは minify 後、gzip 前の bytes で、上限と同値は成功、超過・対象の欠落・不正なサイズは非 0 終了となる。
初期予算は実測値に約 12% の余裕を加えて読みやすい整数に切り上げている。
CI の check ジョブは dev ビルドを維持し、その後に本番ビルドを 1 回行い、構文と予算を検査する。
この検査用ビルドでは `WEBAUTH_CLIENT_ID=bundle-budget-check.apps.googleusercontent.com` というダミー値を使う。
この成果物は配布せず、実 API への接続にも使わない。

上限を引き上げる場合は、本番ビルドと `bundle:report` で増加した資産・依存関係を確認し、
予算ファイルの対象の `measuredBytes`（実測記録）と `maxBytes`（検査上限）を更新する。
**PR 本文には実測値、変更前後の上限、増加を許容する理由を書く。**
検査処理の純粋関数と終了コードは `node --test tools/bundle/checkBudget.test.mjs` で確認でき、
`npm run test:tools` にも含まれる。実機・実 API での確認は不要。
リリース zip は PowerShell による `pack:release` が必要なため予算に含めず、通常の本番ビルドが生成する資産のみ検査する。

`npm run syntax:check -- dist` は指定フォルダを再帰的に調べ、全 .js を classic script（`vm.Script`）、全 .mjs を ES module（`node --check`）として実行せずに解析する。
成功時は終了コード 0、構文エラー・検査不能（読み取り失敗やシンボリックリンクなど）・対象なし・引数不正は 1。CI と `pack.ps1` で実行する。
検出できる破損は構文エラーに限る。構文が正しいまま動作だけ変わる破損の検出には製品版ビルドでの E2E が必要で、現在は行っていない。

`pack:release`（= `tools/release/pack.ps1`）は Chrome ウェブストア提出用 zip を作る。`npm run build` 済みの `dist/` を入力に、事前検証（構文検査を含む）→ `release/*.zip` の全削除（過去ビルドは残さない）→ manifest からの `key` 除去 → zip 化 → 展開し直しての検証（構文も再検査）、までを行い、検証 NG なら非 0 終了する。運用手順は `.claude/skills/release-build/SKILL.md` が正典。

`release`（`tools/release/release.ps1`）は版のバンプ時に `CITATION.cff` の版と公開日も更新し、ビルドと zip 検証後に `vX.Y.Z` タグを作る。ブランチとタグを同時に push した後、`gh release create` で `CHANGELOG.md` の該当版の本文を公開する。`-NoPush` はローカルタグまでを作り、push と GitHub Release 作成を省略する。gh が使えない場合や Release 作成が失敗した場合は警告を表示し、手動作成を案内する。Zenodo の GitHub 連携はオーナーが初回に有効化する必要がある。`tools/release/releaseMetadata.mjs` は引用情報の改行を保って更新し、Release の本文を抽出する補助スクリプトで、`npm run test:tools` で検証する。

> sr-query-builder のアルファ配布用 `release:alpha` は踏襲していない（本拡張は Chrome ウェブストア公開を採用）。

## 4. テスト方針

実装フェーズの詳細計画（フェーズ分け・E2E seam・PDF fixture 運用・CI）は [test-strategy.md](test-strategy.md) を参照。本節はその前提となる方針を定める。

### 4.1 カバレッジ目標

sr-query-builder と同じく **`src/` 配下の TS に対して行・分岐カバレッジ 100 %** を `coverageThreshold` で強制。エントリは起動フックのみに薄くし、実処理を `bootstrap*.ts` に分離する。

### 4.2 モック戦略

| 対象 | モック方法 |
|---|---|
| `chrome.*` API | `tests/setup/chrome-mock.ts`（sr-query-builder から流用） |
| Google Sheets / Drive / Picker | `lib/google/*` をモジュールモック。`fetch` スタブ + fixture |
| Gemini API | `lib/llm/GeminiProvider.ts` をモジュールモック |
| PDF.js | `lib/pdf/*` をモジュールモック。anchoring / highlightMap のテストは**テスト内のインライン合成 fixture**（合成文字列 + 等幅ジオメトリ）で完結させ、canvas 描画は E2E でだけ実弾を使う【方針転換 2026-07-02: 当初計画の事前生成 JSON fixture は見送り → test-strategy.md §2.2 注記】 |

### 4.3 アンカリングの重点テスト

`features/anchoring/` は本拡張の技術的中核のため、以下を fixture ベースで網羅する：

- 行末ハイフネーション（`exam-\nple`）、リガチャ（`ﬁ`）、全角/半角、NFKC の各正規化
- 2 段組み PDF の読み順ずれ、表セル由来 quote、ページまたぎ quote
- fuzzy 閾値（15%）境界、複数一致時の ai_page 近接選択

## 5. コーディング規約

sr-query-builder と同一（TypeScript strict + `noUncheckedIndexedAccess`、日本語コメント / コミット、named export のみ、`any` 禁止、シークレットは `sanitizeSecret` 経由）。

## 6. 依存ライブラリ（MVP 想定）

| 用途 | ライブラリ | ライセンス |
|---|---|---|
| PDF 描画・テキスト層 | pdfjs-dist | Apache-2.0 |
| docx パース | mammoth | BSD-2-Clause |
| ランタイムバリデータ | zod | MIT |
| ID 生成 | uuid | MIT |
| 編集距離 | 自前実装（準大域アライメント DP。anchor-spike で実用性を検証済み → `features/anchoring/fuzzyMatch.ts`） | — |
| ビルド | webpack / ts-loader / copy-webpack-plugin | MIT |
| 環境変数の読み込み | dotenv（ルートの開発依存は 18 系） | BSD-2-Clause |
| テスト | jest / ts-jest / jest-environment-jsdom / @playwright/test / @axe-core/playwright | MIT / Apache-2.0 |

## 7. 実装フェーズで承認を取るチェックポイント

1. **本ファイル全体の方針承認**（最初のスケルトン PR で）
2. **PDF.js のバージョンと worker 同梱方式**【解決済み 2026-07-02】: pdfjs-dist 6.1.200 + `chrome.runtime.getURL` での worker 同梱が MV3 CSP 下でフォールバックなしで動作（[anchor-spike REPORT](../experiments/anchor-spike/REPORT.md)）。その後、古い Chrome で通常版が `toHex` 未実装により PDF を開けなかったため、本番は legacy 版（main は webpack の alias、worker は legacy の `pdf.worker.min.mjs` を同梱）に替えた
3. **共通ライブラリ化の範囲**: `lib/google/` / `lib/storage/offlineQueue.ts` / `lib/llm/` を既存 2 拡張からコピーするか npm パッケージへ切り出すか（requirements.md 付記。暫定: MVP はコピー流用、3 拡張が揃った時点で切り出し判断）
4. **fuzzy マッチの実装**【解決済み 2026-07-02】: 自前 DP（準大域アライメント）を採用。スパイクで 2 論文 × 2 モードの実弾に対し実用十分（§6 の表参照）
5. **100 % カバレッジ到達が難しいファイル**: 都度 exclude 申請

## 8. 操作解説動画の制作パイプライン（`video/`）

姉妹リポジトリ tiab-review-plugin の `video/`（Playwright 収録 → VOICEVOX で TTS → ffmpeg で
合成のパイプライン）を移植したもの。`src/` の実装やテストとは独立しており、
`npm run build:demo` の `dist-demo/`（デモビルド。§3.1）を実拡張として読み込んで収録する
（`video/scripts/config.mjs` の `resolveExtensionDir()` が `dist-demo/` を優先し、無ければ
`dist/` へフォールバックする）。
`npm run video:setup` / `video:record` / `video:tts` / `video:assemble` の 4 コマンドで
「セットアップ → 収録 → 音声合成 → 最終合成」を実行できる（`video:setup` の最終ステップで
`npm run video:fixtures`（= `video/fixtures/build-fixtures.mjs`）も実行し、デモビルドが埋め込む
架空デモ論文 PDF を HTML フィクスチャから生成する）。
tiab との差分（拡張のページ構成の違いに合わせた `ctx.openExtensionPage()`、可視マウスカーソルの
追加等）を含め、詳細は [video/README.md](../video/README.md) と
[video/REQUIREMENTS.md](../video/REQUIREMENTS.md) を参照。デモビルド層自体（`src/demo/`）の設計は
§3.1 と [video/fixtures/README.md](../video/fixtures/README.md) を参照。
