# AGENTS.md

本リポジトリで作業する AI コーディングエージェント向けの規則の正典。Claude Code は [CLAUDE.md](CLAUDE.md) から本ファイルを読み込む。

> **注意**: 本ファイルは feature PR で編集しない（作業原則 9）。プロセスや正典ポインタの変更だけを、単独の PR で行う。

## 現在のフェーズ

**版・既定モデルなど「変わる値」は、このファイルに書かない。** 下の自動生成ファイルが現在の値で、正の場所もそこに書いてある（`npm run facts` で生成。CI と `tests/unit/projectFacts.test.ts` が鮮度を検査する。ストアの公開版だけは `docs/store/store-status.json` に手で記録する）:

@docs/project-facts.md

ストアの[掲載ページ](https://chromewebstore.google.com/detail/sr-data-extraction-plugin/ibpbkgffgkmdmflamhadbcfjgfljjgip)。v0.1.0 = 2026-07-12 に一般公開し、以降も継続的にリリースを重ねている。MVP（S1〜S10 + Options）に加え、P1 前倒し分（RoB テンプレート・独立二重レビュー + 裁定 S12・pdf_native・R セットエクスポート・数値整合性チェック・κ 一致度レポート・Methods 文案カード等）、UI 表示言語の英語切り替え（i18n）、LLM プロバイダ拡張（Anthropic・Azure OpenAI 追加）、GitHub Pages 公開ページ（ヘルプ・プライバシーポリシー・利用規約 + 操作解説動画）まで実装済み。v0.2.0 で OAuth スコープ縮小移行（issue #128〜#132）が完遂し、GCP 同意画面からの `spreadsheets` 削除まで完了（2026-07-19。100 人上限・未検証警告の対象外）。

**2026-11-13 に保守フェーズへ移行した。** 受け入れ基準は [docs/maintenance-policy.md](docs/maintenance-policy.md) を参照する。試験登録の情報との突き合わせ（#496）と、アウトカムを小分けで聞くスキーマのオプション（評価 A の結果を受けた 2026-12-15 の本人の決定）と、警告の見せ方の 2 件（#624・#625、2026-12-21 の本人の決定）と、整合性チェックを独自の項目名の表にも効かせる役割の対応づけ（#628、2026-12-21 の本人の決定）を除き、新機能は受け付けない。

- **現行の作業指示**: 作業は GitHub issue 単位で追跡する。実機 / 実 API テストの残作業は [docs/remaining-work-plan.md](docs/remaining-work-plan.md) の同名一覧を参照する。
- **実装済み機能の履歴**: [docs/dev-log-mvp.md](docs/dev-log-mvp.md)（〜v0.1.0 の凍結アーカイブ）+ git log / マージ済み PR。
- **実機 / 実 API テストが必要な項目**: remaining-work-plan.md の同名一覧を参照（ローカルの jest / Playwright だけでは完了確認できないもの）。

ドキュメント一式が正典：

| ドキュメント | 内容 |
|---|---|
| [docs/requirements.md](docs/requirements.md) | 要件定義書（版は docs/project-facts.md）。データ設計（Sheets 15 タブ、study / document 分離、annotator 軸、ArmStructures、rob_domain）・機能要件（S1〜S12）・quote アンカリング方式・未決定事項の解決記録 |
| [docs/remaining-work-plan.md](docs/remaining-work-plan.md) | 残作業の正典。M1〜M4 の issue index（クローズ済みの履歴）+ 実機テスト要否一覧（現行の残作業）+ 不採用の記録 |
| [docs/architecture.md](docs/architecture.md) | `src/` 構成・ビルド・テスト方針 |
| [docs/ui-states.md](docs/ui-states.md) | UI 状態マトリクス（target spec。実装より先に spec を書く運用） |
| [docs/ui-flow.md](docs/ui-flow.md) | 画面遷移図（Popup / hash ルーティング / ガード条件） |
| [docs/test-strategy.md](docs/test-strategy.md) | テスト戦略。jest 100% + Playwright・E2E seam・PDF fixture 2 層運用・CI |
| [docs/manual-testing.md](docs/manual-testing.md) | 実機通し確認のシナリオと結果記録（Selenium 半自動ハーネス `tools/selenium/manualCheck.mjs`） |
| [docs/status-and-roadmap-20260711.md](docs/status-and-roadmap-20260711.md) | 現状整理とロードマップのスナップショット（レビュー済み。M1〜M4 の設計判断の経緯） |
| [hosted/README.md](hosted/README.md) | 公開ページ（GitHub Pages）のデプロイ手順 |
| [video/README.md](video/README.md) | 操作解説動画の制作パイプライン |

## 目的（ゴール）

MIT ライセンスの OSS Chrome 拡張 **sr-data-extraction-plugin**。SR ツール群 3 部作（sr-query-builder → tiab-review → 本拡張）の 3 作目で、SR の**データ抽出工程**を支援する：

1. Drive 上の採用論文 PDF + プロトコルから、AI が抽出スキーマをドラフト
2. AI が各論文から抽出し、各値に **verbatim quote（根拠箇所）** を付与
3. PDF.js ビューア上で根拠箇所をハイライト表示
4. 人間が accept / edit / reject / not_reported で最終判定（全判断の監査証跡）
5. CSV エクスポート（long / wide / audit の 3 形式 + R セット）

サーバーレス（Sheets = DB、Drive = ファイル実体、BYOK の LLM API）。詳細は requirements.md。

## 技術スタック

[tiab-review-plugin](tiab-review-plugin/) / [sr-query-builder-plugin](sr-query-builder-plugin/) に準拠：

- Chrome Extension Manifest V3（メインビューは `chrome.tabs.create` で開くフルページ `app.html` + S1 プロジェクト選択ページ `popup.html`〔`default_popup` は持たず、アイコンクリックは service worker の `action.onClicked` が新規タブを開く: プロジェクト選択済み → `app.html` / 未選択 → `popup.html`〕+ Options）
- vanilla TypeScript（UI フレームワーク不使用）+ webpack
- Google OAuth 2.0（`chrome.identity.launchWebAuthFlow` + Web アプリケーション型クライアント。認証は service worker の認証ブローカー `src/background/authBroker.ts` に集約）+ Sheets / Drive API（スコープは `userinfo.email` + `drive.file` のみ。`spreadsheets` はセンシティブスコープの 100 人上限回避のため 2026-07-18 に廃止、issue #128〜#132、requirements.md §2.1。他人作成の共有シートは初回のみ Picker 許可が必要）
- PDF 描画: `pdfjs-dist`（worker は拡張に同梱、CDN 不可）
- LLM: Gemini API + Anthropic + OpenRouter + Azure OpenAI + 利用者指定の OpenAI 互換 Chat Completions API（`LLMProvider` 抽象経由。Anthropic は `src/lib/llm/AnthropicProvider.ts`、Azure OpenAI は専用クラスを持たず `OpenAICompatibleProvider` を `authMode: 'azure_api_key'` で再利用。ローカル LLM = localhost エンドポイントも可。モデル一覧の自動取得〔`src/lib/llm/modelListFetcher.ts`〕は Anthropic / OpenRouter / OpenAI 互換のみ対応（Gemini・Azure OpenAI は非対応）。Options で既定の reasoning effort を設定可能〔未設定時の扱いはプロバイダごとに違う。Gemini 3 系は 2026-10-16 から low を送る、`src/lib/llm/GeminiProvider.ts` 冒頭と requirements.md を参照〕。カスタムモデル一覧の手動管理 UI は不採用のまま、remaining-work-plan.md「不採用（記録）」参照。ブラウザ拡張コンテキストからの Anthropic 呼び出しには `anthropic-dangerous-direct-browser-access` ヘッダーが必須〔`Origin` ヘッダー付きリクエストはボディ検査前に 401 になり、host_permissions による CORS 除外では回避できない〕）
- i18n: UI 表示言語の切り替え（`src/lib/i18n/`。Options から切り替え可能）
- リリース自動化: `npm run release`（`tools/release/release.ps1`）が前提チェック → version バンプ → 本番ビルド → zip 化・検証 → push まで一気通貫。zip 化のみは `npm run pack:release`（`tools/release/pack.ps1`）。PowerShell（pwsh）が必要
- デモビルド: `npm run build:demo`（架空論文 3 本のモックデータで取り込み〜ダッシュボード〜エクスポートまでの流れを再現する、録画用のビルド）
- テスト: jest（jsdom、カバレッジ 100% 強制）+ Playwright + axe
- Node.js（対応する版は `package.json` の `engines.node` が正。依存の更新で変わるので、ここには値を書かない）

## 実装時に押さえる設計判断（requirements.md からの要点）

- **データ本体は 2 系統 + annotator 軸**: study レベルの Table 1 的内容は `StudyData`（wide）、arm 別のアウトカム・RoB は `ResultsData`（long）。全データ行に annotator / annotator_type（`ai` / `human_with_ai` / `human_independent` / `consensus`）を持ち、二重独立抽出（Q4）は annotator 行の複数化で表現。AI 根拠は `Evidence`、判定履歴は `Decisions`（追記型）
- **追記型・上書き禁止**: `StudyData` / `ResultsData` の annotator 行のみ上書き可。他タブは追記のみで、変更履歴は `Decisions` で監査
- **entity_level は 4 レベル**（study / arm / outcome_result / rob_domain）。`entity_key` の形式は requirements.md §3.3
- **quote アンカリング**（§5）が技術的中核: 正規化 → exact / normalized / fuzzy / failed の段階マッチ。`anchor_status` を計測対象にする
- **automation bias 対策**: human 行は空セル（未検証）から開始、accept にも 1 操作必須、未検証セル残存時のエクスポート警告
- **著作権**: 学術研究目的のデータ抽出（TDM）は著作権法上の権利制限規定（30 条の 4 等）により適法との整理（著作権の確認 UI・記録列は持たない）。取り込み画面の注意書き（`documents.notice`）は常時表示で、PDF の本文（スキャン PDF はページ画像）は AI 機能を使うときに設定した LLM API へ送られること、それ以外の外部送信先は利用者の Drive / Sheets だけであること、出版社の利用条件と送信先の規約を確かめてほしいことの 3 点を書く（短い注意は issue #381・PR #389 で追加）。別に、最初の AI 機能の実行前に送る内容と送信先を示す同意画面を 1 回だけ出し、同意を `chrome.storage.local` の `aiDataConsent` に版付きで記録する（著作権の確認ではなくデータ送信の告知。PR #392、requirements.md §6.1）
- 既定 LLM モデル（Q8）: **工場出荷の既定は `src/lib/storage/settingsStore.ts` の `FACTORY_DEFAULT_MODEL`**（現在の値は docs/project-facts.md。Options 未設定時に S5 初期値へ注入 → S6/S7 へ伝播）。2026-10-04 に `gemini-3.5-flash` から `gemini-3.8-flash` へ切り替えた（issue #295・PR #296）。根拠は実データ抽出ベンチマーク（`experiments/extraction-benchmark-real/`、不眠 SR 実 gold・非公開）の 2026-09-21 の run（各 1 反復）: 項目正確度 75.4% 対 72.5%（差は誤差の範囲）、1 論文の費用 0.07 対 0.23 USD、応答時間 32 対 75 秒、引用の照合成功率は断片照合（#294）を入れた再照合で 92.3% 対 94.7%。3 反復での比べ直しと、抽出以外の skill での確認は未実施（経緯は requirements.md の Q8）。3.5-flash は初回ベンチ（2026-07-06 REPORT.md: 成功 run 72%）で最良の項目正確度だったため採用していた。extract-data プロンプト（`EXTRACT_DATA_PROMPT_VERSION`）はセクション並び替え（#89・版数 5）で暗黙 prefix キャッシュ ≈79% ヒットを実測、arm completeness 追記（#97・版数 6）で flash 72.3% / flash-lite 68.4%（v5 で悪化した lite の arm omission を解消。2026-07-13 REPORT-20260713-prompt-v5-ab.md / REPORT-20260713-prompt-v6-lite-fix.md）。版数 7 で原文言語の保持（日本語論文対応、issue #95 層 2）、版数 8 で図表の高精度読み取りモードを追加したが、実 gold ベンチで効果がほぼゼロ（表由来項目の正確度 +0.1pp、全体 +0.2pp）な一方で入力トークン +56%・コスト +14% だったため、2026-07-29（issue #176）に不採用として撤去した（requirements.md v0.16）。版数 10 で `max_quotes` を持つ項目の複数引用（issue #275）を追加。現行版数は docs/project-facts.md。事前登録ベンチ（`experiments/extraction-benchmark/`）は別建てで凍結保持

## サブモジュール

| パス | 役割 | 参照すべきドキュメント |
|---|---|---|
| [tiab-review-plugin/](tiab-review-plugin/) | 技術スタック・オフライン同期・判定 UI トンマナ・LLM ベンチマーク運用の参照実装 | [tiab-review-plugin/AGENTS.md](tiab-review-plugin/AGENTS.md) |
| [sr-query-builder-plugin/](sr-query-builder-plugin/) | メインビュー構成・プロトコル入力画面・Sheets/Drive データ設計の参照実装（アルファ配布は zip 運用だが本拡張は踏襲せず Chrome ウェブストア公開を採用。2026-07-12 に v0.1.0 を一般公開） | [sr-query-builder-plugin/CLAUDE.md](sr-query-builder-plugin/CLAUDE.md) |

サブモジュール内で作業するときは、そのサブモジュールの CLAUDE.md / AGENTS.md を最優先する。OAuth / Sheets / Drive クライアント・オフラインキュー・LLM 抽象は既存 2 拡張からコピー流用する（npm 切り出しは 3 拡張が揃ってから判断。architecture.md §7-3）。

## 作業上の原則（tiab-review-plugin/AGENTS.md より継承 + 並列開発の運用）

1. **ブランチ強制**: `main` / `master` / `develop` で直接作業しない。変更前に `origin/master` から作業ブランチを切る。
2. **日本語化**: ユーザー向けアーティファクト（計画書・要件書・コミットメッセージ・コード内コメント）は日本語で書く。思考プロセスだけ英語でよい。
3. **既存テスト保護**: 既存テストが落ちたら、まず実装のバグを疑う。テスト側を直す場合は「意図した仕様変更」であることをユーザーに確認する。
4. **ドキュメント同期**: 仕様や機能を変えたら、関連ドキュメント（README、docs/、コメント）も同時に更新する。特に ui-states.md は「実装より先に spec を書く」運用。 **画面の機能を足す・変えたときは、公開ヘルプ（`hosted/help.html` の該当節。日英の両方）も同期の対象に含める。**使い方ガイドの図（`hosted/screenshots/help-*.png`）も同じで、図に写っている画面を変えたら `npm run help:shots -- <シーン名>` で撮り直して同じ PR に含める（手順と、節・シーン・ファイルの対応表は hosted/README.md「使い方ガイドの図（撮影と撮り直し）」）。画面・カードを足したら、見出しを `headingWithHelp`（`src/app/ui/helpButton.ts`）で作り、`src/lib/help/topics.ts` の対応表に足す（欠けると `tests/unit/lib/help/topics.test.ts` が落ちる。手順は hosted/README.md「ヘルプの見出しと画面の対応」）。既存の画面の中の変更はテストでは検出できないので、リリース時に `npm run help:gaps` の一覧で拾う（`npm run release` が候補ありで止まる）。操作ツアー（`src/lib/guide/tours/`）が案内している操作部を変えるときは、ツアーの手順と `data-tour` も確かめる。実例: 2026-09-29〜10-04 に入った質問パネル・担当セット・費用の集計など 5 機能が、ヘルプ未記載のまま v0.14.0 まで進んだ（issue #328）。
5. **機密情報**: API キー・OAuth トークン等はログ／アーティファクト／チャット応答に絶対出さない。トークンをログに出すときは `token.substring(0, 8) + '...'` で省略する。
6. **自動化の限界**: ツール実行が複数回失敗したら執拗に再試行せず、状況を報告する。
7. **テスト通過後の dev ビルド検証**: `npm test` が通ったら、完了報告前に必ず `npm run dev` で webpack の成功を確認する。
8. **UI 変更時は E2E も回す**: 画面・CSS・ルーティングに触れたら `npm run test:e2e` まで通す。
9. **AGENTS.md / CLAUDE.md は feature PR で編集しない**: この 2 ファイルは全並列 PR が衝突する競合源だったため、機能実装の記録先にしない。実装の記録は該当 issue / PR / git log と、関連 docs（requirements / ui-states 等）の更新で行う。両ファイル自体の変更（プロセス・正典ポインタ）は単独 PR で行う。
10. **実機 / 実 API テストの要否を PR 本文に明記**: 「実機不要（jest / E2E で完結）」か「実機確認が必要（何を・なぜ）」かを必ず書く。実機不要の PR は統合担当（ローカル環境の Claude）が CI green + code-review 後にマージする。実機が必要な確認は remaining-work-plan.md の一覧に集約し、まとめて実施する。
11. **共有ホットスポットの申告**: `src/app/store.ts` / `src/app/bootstrap.ts` / `src/app/app.css` / `src/app/views/types.ts` は全機能が触る競合源。これらに触る PR は変更を最小に保ち、PR 本文で該当ファイルを申告する（並列 PR の衝突解消は統合担当が行う）。
12. **AI の結果に影響する変更は CHANGELOG に書く**: 既定モデルとヘルプ相談などの固定モデル、プロンプトとその版数（`*_PROMPT_VERSION`）、推論の強さや temperature などの既定値、引用の照合や一致度・費用などの集計方法を変える PR は、同じ PR で `CHANGELOG.md` の「未リリース / Unreleased」の「AI の結果に影響する変更 / Changes that affect AI output」に、日本語と英語で 1 項目を足す（日付と PR 番号を添える）。それ以外の利用者に見える変更は「その他の変更 / Other changes」に書く。利用規約とヘルプは、AI の挙動の変更の告知先としてこのファイルを名指ししている。`npm run release` は、前回のリリースから既定モデル・ヘルプ相談の固定モデル・プロンプトの版数・推論の強さの既定（Gemini・Anthropic）・temperature が変わったのに `CHANGELOG.md` が更新されていなければ止まる（`tools/changelog/checkAiChanges.mjs`。単独では `npm run changelog:check`）。集計方法の変更は機械では拾えないので、書くかどうかは PR の作者が判断する。
