# 独立二重レビュー機能 設計書（issue #44 / 案 A）

- **作成日**: 2026-07-11（v0.1 ドラフト・レビュー待ち）/ **ステータス**: v0.2・**実装済み**（2026-07-11。フェーズ 1〜3 = PR 相当のコミット d9d5c72 / 3816ccc / 61be220 / 6f050be 完了。jest 144 suites / 2042 tests green・カバレッジ 100%・E2E 64 本 green。**2 アカウントでの実機通し確認〔§7.3 のスパイク含む〕は 2026-07-19 に完了**〔issue #62。残る未実施は 3 アカウント目のペア選択確認のみ〕。§11 の「スコープ外」に挙げていた arm 並べ替えマッピング・3 人以上の reviewer 対応・一致率 / κ 統計は 2026-07-12〜07-13 に issue #63 / #66 で解消済み。設計からの逸脱・実装結果は §13 を参照）
- **対象 issue**: [#44 独立した第 2 の human reviewer による盲検レビュー](https://github.com/youkiti/sr-data-extraction-plugin/issues/44)
- **前提決定**: 盲検化は**案 A（同一スプレッドシート共有 + アプリ内盲検）**で行う。サテライトシート分離（案 B）は採用しない
- **位置づけ**: requirements.md §7 P1「二重独立抽出 + 不一致解決画面」（※Q4）の詳細設計。採用時は requirements.md を v0.11 へ改訂する（§11 参照）

## 0. 方針要約

1 プロジェクト（= 1 スプレッドシート = 1 Drive フォルダ）を第 2 レビュアーと**そのまま共有**し、盲検はアプリの表示制御で担保する。データ構造は現行の annotator 軸（`annotator` = email / `annotator_type` = `ai` / `human_with_ai` / `human_independent` / `consensus`）が最初から受け皿として設計済みのため、**タブ 1 枚の新設と consensus 行のキー規約の確定以外、シート構造は変更しない**。

issue の 3 モードは次の対応になる：

| issue のモード | annotator_type | 実装 |
|---|---|---|
| ① AI の結果をレビュー | `human_with_ai` | 既存の検証フローがほぼそのまま動く（§5） |
| ② AI 抜きのレビュー | `human_independent` | 検証パネルの「独立入力モード」を新設（§6） |
| ③ ヒトの不一致のレビュー | `consensus` | 裁定画面 `#/adjudicate` を新設（§7） |

**盲検の担保範囲**: 本設計の盲検は「アプリを通して作業する限り、他レビュアーの判定・値が一切表示されない」こと。Google Sheets を直接開けば見える点は構造上防げないため、**運用ルール（レビュー protocol への明記）で補完する**。この割り切りは案 A 採用時の合意事項。

## 1. ロールモデル

| ロール | 誰か | できること |
|---|---|---|
| **owner** | `Meta.created_by` と一致する email | 全画面（現行どおり）+ レビュアー管理（§8.1）+ 裁定（既定で adjudicator を兼務） |
| **reviewer** | `Reviewers` タブに登録された email | Home（縮退版）+ 検証のみ。`review_mode` により ①（`with_ai`）/ ②（`independent`）に分岐 |
| **adjudicator** | `Reviewers` タブで指定（省略時 = owner） | reviewer の権能 + 裁定画面 `#/adjudicate` |

ロール解決はメインビュー起動時に 1 回行う：ログイン email が `Meta.created_by` と一致 → owner。`Reviewers` の有効行に一致 → その role。**どちらでもない → 「このプロジェクトのレビュアーとして登録されていません」の全画面エラーで読み込みを中断**（共有はされているが未登録、のケースを防ぐ）。

```mermaid
flowchart LR
  A[owner: AI 抽出 + 検証\nhuman_with_ai 行] --> C
  B[reviewer: 盲検レビュー\nmode① human_with_ai 行\nmode② human_independent 行] --> C
  C{両者の検証が\nstudy 単位で完了} --> D[adjudicator: 裁定画面\n一致は一括採用 / 不一致は個別裁定]
  D --> E[consensus 行\nStudyData / ResultsData / ArmStructures]
  E --> F[CSV エクスポート\nselectFinalAnnotator が consensus を優先\n= 既存実装のまま]
```

## 2. データ設計の変更

### 2.1 `Reviewers` タブの新設（14 → 15 タブ）

レビュアー割り当てとモードの置き場。**追記型・email ごとに最新行が有効**（latest-wins。上書きしない方針は他タブと同じ）。

| 列 | 型 | 必須 | 説明 |
|---|---|---|---|
| email | string | ✓ | レビュアーの Google アカウント |
| role | enum | ✓ | `reviewer` / `adjudicator` / `revoked`（解除も追記で表現） |
| review_mode | enum | | `with_ai` / `independent`。role = `reviewer` のとき必須 |
| assigned_by | string | ✓ | 割り当て操作を行った owner の email |
| assigned_at | ISO8601 | ✓ | |

- owner 自身は登録不要（`Meta.created_by` で解決）。
- **モード変更は、作業の痕跡がある email についてハードブロックする**（2026-09-29 決定・issue #255 案 C。それまでの「原則禁止・警告 + 監査行のみ」を強制に改めた）。
  - **判定基準**: 登録しようとする行の**実効 annotator_type**（`role = reviewer` × `review_mode = independent` → `human_independent`、`reviewer` × `with_ai` と `adjudicator` → `human_with_ai`。`revoked` は作業しないので対象外）が、その email を `annotator` とする既存の判定（`Decisions`）・データ行（`StudyData` / `ResultsData`）・群構成（`ArmStructures`）の `annotator_type`（`human_with_ai` / `human_independent`）と 1 件でも食い違えば、Reviewers への追記を拒否する。比べる相手は直前の登録行ではなく**実データ**なので、「解除（`revoked`）→ 別モードで再登録」「reviewer ↔ adjudicator の往復」といった迂回路も同じく塞がる。
  - **理由**: 読み出し側（検証パネルのセル状態・独立モードの進捗・群構成）と `StudyData` / `ResultsData` の更新キーは `annotator`（email）だけで絞り、`annotator_type` を含まない。`accept` は AI 値をそのまま `Decision.value` に保存するため、`with_ai` → `independent` に変えると過去に承認した AI 値が独立入力画面の現在値・編集初期値・進捗・群構成として現れる（独立二重抽出と κ の比較可能性が崩れる）。`independent` → `with_ai` では独立に入れた値が AI 表示と並び、盲検が事後的に破れる。
  - 実データが 1 件も無い email（登録直後で未着手）のモード変更は、従来どおり警告ダイアログ（`#reviewer-mode-confirm`）を経て許可する。誤登録の訂正の余地は**着手前に限って**残す。
  - 登録のたびに 4 タブを読み直して判定する（Home のキャッシュは使わない。`StudyData` / `ResultsData` は重複キーの敗者行も含めて全行を見る）。警告ダイアログの「変更する」でも確定直前にもう一度読み直す（ダイアログ表示中に作業が始まった場合に備える）。読み込みに失敗したら登録しない（フェイルクローズ）。
  - **受け入れた割り切り**: (1) 着手後の誤登録を訂正する逃げ道は無い。別モードで作業させたいときは別の Google アカウント（email）で登録する。(2) 本決定より前のモード変更で既に `annotator_type` が混在している email・プロジェクトは救済しない（混在を検出する警告バナー等 = 案 D の追加分も持たない）。混在した email はどちらのモードにも再登録できず、解除だけができる。データは追記型のまま残し、書き換えない。(3) 読み出し側を `annotator_type` で絞る案（案 A）と、`StudyData` / `ResultsData` の行キーに `annotator_type` を加える案（案 B・データ設計変更 + 移行が必要）は採らない。(4) Sheets を直接編集して `Reviewers` タブを書き換えることは防げない（§0「盲検の担保範囲」と同じ割り切り）。(5) ロールはメインビュー起動時に 1 回だけ解決するため、未着手の email のモードを変えた時点で相手がアプリを開いたままだと、その画面は変更前のモードで保存を続けうる（混在が生じる）。書き込み経路での再検証は持たず、警告ダイアログの文言で「変更後に開き直してもらう」よう owner に案内する運用で補う。
- 旧プロジェクトにはタブが無い → 書き込み時に自動作成（`ArmStructures` 導入時の `sheets.addSheetTab` パターンを踏襲）。読み出しでタブ欠如は「登録なし」として扱う。

### 2.2 consensus 行のキー規約

`StudyData` / `ResultsData` / `ArmStructures` の consensus 行は **`annotator` にリテラル `'consensus'` を使う**（`'ai'` と同格の予約値）。

- 理由: 更新キーが `study_id × annotator`（+ entity_key × field_id）のため、裁定者の email を annotator にすると「裁定者交代で consensus 行が 2 系統できる」。`selectFinalAnnotator` は consensus 重複を選定不能（null）として弾く実装なので、リテラル固定で一意性を構造的に保証する。
- **誰が裁定したかは `Decisions.decided_by` が監査する**（既存設計のとおり。`Decisions.annotator` = 判定対象行 = `'consensus'`、`decided_by` = 裁定者 email）。
- requirements.md §3.2 の「annotator: 人間は email、AI 抽出行は `ai`」に「consensus 行は `consensus`」を追記する。

### 2.3 変更しないもの

- `StudyData` / `ResultsData` / `Decisions` / `ArmStructures` / `Evidence` の列構造（annotator 軸で既に対応済み）
- `DecisionAction` の enum（裁定も `accept` / `edit` / `not_reported` / `undo` の読み替えで足りる。§7.5）
- エクスポート（`selectFinalAnnotator` が consensus 優先 → 唯一 human の順で既に実装済み。consensus 行が現れた瞬間に自動で切り替わる）

## 3. 盲検ガード（アプリ内の漏えい面の遮断）

「reviewer に他人の判定・値・進捗を見せない」を面で列挙し、それぞれの遮断方法を確定する。

| 漏えい面 | 現状 | 対応 |
|---|---|---|
| 検証パネルのセル状態 | **対応済み**。`verificationPanel` は `data.annotator` 一致の Decisions だけを畳み込む（ownDecisions） | 変更なし |
| 進捗チップ / ダッシュボード集計 | **対応済み**。`verifyService` / `dashboard.ts` とも ownDecisions ベース | 変更なし |
| `#/export`（audit.csv に全 annotator の判定が載る） | 全ロールが到達可能 | **reviewer には非表示**（§3.1 のシェル制限） |
| `#/extract` / `#/pilot` / `#/dashboard` / `#/documents` / `#/protocol` / `#/schema` | 同上 | **reviewer には非表示**。①検証に不要 ②mode② では AI の実行状況・anchor 率自体が盲検対象 ③編集系（文献・スキーマ）は owner の責務、の 3 点から一律で隠す |
| Home の進捗カウント | Decisions 総数などが見える（値は見えない） | reviewer には**縮退版 Home**（プロジェクト名 + 自分の検証進捗 + 検証への導線のみ）を出す |
| mode② への AI 情報 | — | Evidence・ハイライト・AI 値・AI ドラフト（群構成）を独立入力モードで一切描画しない（§6） |
| 論文への質問パネル（issue #264） | — | **reviewer_independent には出さない**（質問で値を聞けば実質的に AI 抽出になり `human_independent` の区分が崩れるため）。owner / reviewer_with_ai / adjudicator の `#/verify` と `#/adjudicate` だけに出す。文脈は 1 study の本文とスキーマ定義だけで、Evidence・データ行・他の人の Decisions は入れない。質問と回答の本文は共有フォルダ（`logs/llm/`）にも `LLMApiLog.prompt_summary` / `error` にも残さない（質問文からもう一方の reviewer へ関心の向きが漏れるのを避けるため）。質問後の判定には `Decisions.note` に `[chat-assist]` を付ける |
| スプレッドシートの直接閲覧 | 防げない | 運用ルール（protocol 明記）。設計上のスコープ外と明記 |

> **引用の一覧（`QuoteSets`。issue #307・2026-10-05 追記）**: 人が直した引用の一覧も盲検の対象。S8 は `QuoteSets` のうち `annotator` と `annotator_type` の両方が自分と一致する行だけをパネルへ渡す（同じ email がモードを変えた場合に、with_ai のときの一覧が independent 側へ流れ込まないよう、型まで一致させる）。独立入力モードでは `Evidence` を読まず、`QuoteSets` は自分の行（`annotator_type = human_independent`）だけを読んで、**本人が足した引用だけ**を一覧とハイライトに出す（v0.32）。AI の引用とは合成せず（有効な引用を決めるときの AI の束は常に無し）、「あとから抽出された AI の引用があります」「AI の引用に戻す」のような AI の実行状況が分かる表示も出さない。引用だけを直して判定をまだ残していない人も、モード変更ガード（作業の痕跡）の対象にする。両レビュアーの引用を並べて見せるのは裁定画面（S12）だけで、既存の入場条件（両者の検証が完了した study）に従う。裁定者が選んだ最終の根拠は `consensus` のスナップショットとして別に保存し、A・B のスナップショットは書き換えない（v0.33。requirements.md §4.6）。

### 3.1 reviewer 用シェル

`bootstrap` のロール解決結果を `AppState.role`（`owner` / `reviewer_with_ai` / `reviewer_independent` / `adjudicator`）に置き、ナビゲーション構築と `guardRoute` に食わせる：

- **reviewer**: ナビは `#/home`（縮退版）と `#/verify` のみ。他ルートへの直接 hash 遷移は `guardRoute` で `allowed: false`（「このプロジェクトではレビュアー権限のため利用できません」）。
- **adjudicator**: reviewer + `#/adjudicate`。
- **owner**: 現行どおり全ルート + `#/adjudicate`（既定で adjudicator 兼務のため）+ Home にレビュアー管理カード。

`#/verify` の入場ガードは mode で分岐：mode① は現行どおり `evidenceRows ≥ 1`。**mode② は Evidence 非依存**なので `schemaVersions ≥ 1 かつ studies ≥ 1` に差し替える。

## 4. モード①: AI 結果のレビュー（reviewer / `with_ai`）

**新規実装はほぼ無い**。reviewer が自分の Google アカウントでログインすると：

- `loadVerificationBundle` が `annotator` = 自分の email で束を組む → セルは全て未検証（空）から開始（automation bias 対策の既存原則がそのまま独立性を担保）
- 判定は自分の `human_with_ai` 行の upsert + Decisions 追記（既存経路。オフラインキューも `spreadsheetId × userEmail` 分離済み）
- 群構成も自分の `ArmStructures` 版系列を確定する（AI ドラフトからの編集で可 — mode① は AI を見てよい）

差分は §3 のシェル制限とロール解決だけ。

## 5. モード②: AI 抜きのレビュー（reviewer / `independent`）

### 5.1 対象一覧（Evidence 非依存）

現行 `#/verify` の対象一覧は「最新 run の Evidence がある study」から組むが、独立モードでは **`Studies` × 最新確定スキーマ**から組む（AI 抽出の有無・実施状況を見せない）。`readVerifyTargetMaterials` に独立モード分岐を追加し、`evidence: []` で束を返す。

### 5.2 独立入力モード（検証パネルの新モード）

`verificationPanel` に `panelMode: 'review' | 'independent'` を追加：

- **描画しない**: Evidence quote・ハイライト・「他 n 箇所に一致」・AI 値のプレフィル・anchor failed バナー
- **残す**: PDF ビューア（ページ送り / ズーム / **テキスト検索** — 自力で根拠を探す道具）、フォーカスモードのマトリクス、フィールドのラベル + extraction_instruction（何を抽出するかの定義はスキーマ由来であり AI 出力ではないため表示可）、**enum 項目の許容値チップ**（issue #254。許容値も extraction_instruction と同じくスキーマ由来であり AI 出力ではないため表示可。白紙スタートの独立入力でこそ効く）
- **候補リストの盲検保護**（issue #254）: 「その他（自由入力）」の `<datalist>` に出す過去入力値は、`annotator` と **`annotator_type` の完全一致**で絞る（`startsWith('human_')` のような緩い絞りは不可）。`accept` は AI 値をそのまま `Decision.value` に保存し、同一 email はモードを変更できるため、緩く絞ると **`with_ai` 時代の AI 値が `independent` の候補に現れる**。なお、セル現在値・編集初期値・進捗・群構成など**他の経路**は `annotator`（email）のみで絞っている。この経路への漏えいは、読み出し側ではなく**作業の痕跡がある email のモード変更をハードブロックする**ことで防ぐ（issue #255。§2.1）
- **操作**: `入力`（値を直接入力 → `action='edit'`）/ `not_reported` / `undo` の 3 種。`accept` / `reject` は AI 値が無いので出さない（キーボード a / x も無効化）
- **書き込み**: `annotator_type='human_independent'` で自分の annotator 行 upsert + Decisions 追記。経路は既存と同一で、現在 4 箇所にハードコードされている `'human_with_ai'`（verificationPanel / verifyService / pilotService / armStructureRepository 呼び出し）を bundle の `annotatorType` に差し替える

### 5.3 群構成と outcome インスタンス

- 群構成: AI ドラフト（`armDraft`）を**表示しない**。空の行追加 UI から自分で確定 → 自分の `ArmStructures` 版系列へ `annotator_type='human_independent'` で追記
- outcome_result インスタンス: 既存の宣言機構（`instanceDeclarations` = 予約 field_id `__entity_instance__` の Decisions 追記）をそのまま使い、自己申告で行を増やす。`buildOutcomeDeclarationDecisions` の `annotatorType` 固定値も bundle 由来へ差し替え

## 6. モード③: 不一致レビュー = 裁定画面 `#/adjudicate`（S12）

### 6.1 入場と単位

- adjudicator / owner のみ。**study 単位**で裁定する（検証・抽出と同じ単位）
- study ごとのゲート: 原則として対象 2 annotator の検証進捗が 100% になったら開始可。進捗は検証画面と同じセル集合で数え、with_ai は表示中の run の Evidence を含め、independent は含めない。未完了 study は一覧で進捗表示（両者の「完了 / 未完了」だけを見せ、値・判定内訳は見せない — 裁定開始までは盲検を維持）
- 例外として、確定したペアの両者が開始済みなら owner / adjudicator は「途中で開いて相談する」で相談開始日時を記録し、検証途中でも盲検を解いて裁定に進める。取り消しはできない。相談前の一致度は開いた時点で両者が判定済みのセルだけで計算する。記録後に 3 名以上になった場合も、組を選べば裁定できる。

### 6.2 群構成の突き合わせ（セル裁定の前提）

arm 別セルは `entity_key`（`arm:n` / `outcome:...:arm:n`）で突き合わせるため、先に consensus 群構成を確定する：

1. 両者の最新 `ArmStructures` を並べて表示し、「A の各群に対応する B の群」をマッピングテーブル（`#adjudicate-arm-map`）で対応づける。既定マッピングは名称一致（trim）→ 位置対応 → 残り物同士の順で自動対応し、裁定者はセレクトで手動変更できる（**v1 の「`arm:1` ↔ `arm:1` の位置対応固定」は 2026-07-13〔issue #63〕に解消済み**。詳細・実装は §13 参照）
2. 本数・対応する名称が一致 → 「このまま採用」1 クリック。不一致 → 裁定者が consensus の本数・名称を編集して確定
3. `ArmStructures` へ `annotator='consensus'` / `annotator_type='consensus'` の版として追記（マッピング辞書を note へ直列化して永続化。§13）

RoB タブ（`rob_domain`）と study タブは群構成に依存しないため、群構成確定前でも裁定可（検証画面の `isArmDependentLevel` と同じ規約）。

### 6.3 セル突き合わせと一致判定

- 素材: `StudyData` / `ResultsData` の owner 行 vs reviewer 行（= 各セルの**現在値**。判定履歴ではなく確定値を比べる） 裁定操作にはこの現在値を使う。一致度には、2 人とも初めて検証を終えた時点の相談前の判定を `Decisions` から復元して使う（[要件 §8](requirements.md#相談前後の一致の集計)）。
- セル集合: 両者の entity_key の**和集合**。片側にしかないセル（インスタンス宣言の差）は相手側を「未入力」として不一致扱い
- **一致判定は trim 後の完全文字列一致**（`not_reported` トークン同士も一致）。数値の表記ゆれ（`12.5` vs `12.50`）の同一視は v1 ではやらない（§12 Q-b）
- **両者とも空（未入力・空値）のセルは比べられないため一致に数えない**（issue #381。2026-10-20）。`bothEmpty` として区別し、一致件数・一括採用・一致度の統計（対象セル・一致・κ）・不一致一覧のいずれにも入れない。裁定画面では件数を別に示し、裁定者が見るべきセルとして「不一致のみ」フィルタでも表示する（一括採用できないため、隠すと個別裁定の機会がなくなる）
- schema_version が両行で異なるセルは警告バッジ付きで不一致側に列挙（改訂 → 再検証の促し）

### 6.4 裁定 UI

2 ペイン構成（検証画面の骨格を流用）：

- 左: セル一覧。「不一致のみ」フィルタ既定 ON。各行 = フィールド名 / owner の値 / reviewer の値 / 状態チップ
- 右: PDF ビューア（既存 `pdfViewer` + study の文書切替タブをそのまま流用）。**裁定フェーズは盲検解除後なので、AI の Evidence ハイライトと両者の判定メモ（`Decisions.note`）を表示してよい**（根拠探しの補助）
- セルごとの裁定アクション: **A を採用 / B を採用 / 第 3 の値を入力 / not_reported / スキップ**（スキップ = consensus セルを作らない。片側だけのインスタンスを「採用しない」場合に使う）
- 「第 3 の値を入力」は `data_type = enum` の項目では**検証画面と同じ許容値チップ UI** になる（issue #254。`.adjudicate__custom-input` を `enumChoiceEditor` へ差し替え）。裁定済みセルには許容値外の警告（形態 A）を出す。候補（「その他」の `<datalist>`）は **過去の consensus 値**とする — `buildChoiceWrite`（A/B 採用）と `buildCustomValueWrite`（第 3 の値）はどちらも `action:'edit'` を書くため、consensus_source を持たない古い行では第 3 の値だけを厳密に識別できない。「A/B 採用を含む過去 consensus 値」という正直な規則を採る。**`<datalist>` の id はモジュール内連番**にする（S12 は全 visible セルの入力欄を同時描画し、同じ `field_id` が複数 `entity_key` へ展開されるため、`field_id` 由来の id は必ず衝突し axe `duplicate-id` になる） 新しい行は `consensus_source` で A/B 採用と第 3 の値を区別できる。
- 一致セル（両者とも空のセルを除く。§6.3）は「**一致セルを一括採用**」ボタンで 1 操作確定（1 セル = 1 Decisions 行を batch 追記。automation bias 対策の「1 操作必須」原則は一括操作 1 回で満たすと整理する）

### 6.5 書き込み

- consensus 行の upsert: `annotator='consensus'` / `annotator_type='consensus'`（更新キーの一意性は §2.2）
- Decisions 追記: `decided_by` = 裁定者 email / `annotator='consensus'`。action の読み替え —「A・B 一致の一括採用」= `accept`、「どちらか採用・第 3 の値」= `edit`、「not_reported 裁定」= `not_reported`、取り消し = `undo`（cellState の畳み込みがそのまま効く）
- エクスポートは変更不要（§2.3）。consensus 行が揃った study から study_wide.csv が consensus 値になる

## 7. マルチユーザーアクセス（オンボーディング）

### 7.1 owner 側: レビュアー管理カード（Home）

フォルダの権限一覧を読み、共有先に含まれない有効なレビュアーには「フォルダ未共有」を表示する（anyone / domain / group 権限があれば表示しない）。確認失敗は注記だけとし、登録一覧は維持する。
各有効行の「フォルダを共有し直す」でシート（編集者・通知メールあり）とフォルダ（閲覧者）を再共有できる。追加・再共有の失敗は email と理由、Drive フォルダへのリンクと手動共有の案内をカードに残し、同じ email の共有成功で消して権限を再確認する。

1. アプリ側の登録: email + role + review_mode を入力 → `Reviewers` へ追記
2. **Drive の自動共有（2026-07-11 改訂）**: 登録確定と同時に、アプリがスプレッドシート（**編集者** = 判定行・Decisions の書き込みに必要）とプロジェクトフォルダ（**閲覧者** = PDF 読み取り）を対象 email へ共有する（Drive `permissions.create`）。**追加スコープは不要** — `drive.file` スコープでも「アプリが作成・操作したファイル」には権限付与でき（tiab-review-plugin の `addPermission` が同方式で実運用済み）、本アプリのフォルダは `createFolder`、スプレッドシートは `moveFileToFolder` でいずれもアプリが Drive 操作済みのため対象になる。共有失敗（クロスドメイン制限等）は登録行を残したまま警告トーストで手動共有を案内する縮退動作
3. 招待情報を reviewer へ渡す: 各レビュアー行の操作列にある**コピーボタン**（コピーアイコン）で、参加手順 + スプレッドシート URL + レビュー方式を含む依頼文（`buildReviewInvite`）をクリップボードへコピーし、そのまま送れる。行の削除（登録解除）は同じ操作列の**ごみ箱アイコン**

> 旧設計（〜2026-07-11）は「Drive 共有 API には追加スコープが要るためアプリからは行わず案内のみ」としていたが、これは誤りで `drive.file` で共有可能なため自動共有へ変更した（§13）。

### 7.2 reviewer 側: 初回オンボーディング

1. 拡張をインストール → 自分の Google アカウントでログイン
2. Popup の「スプレッドシート ID / URL で開く」に ID **または共有 URL**（`https://docs.google.com/spreadsheets/d/{ID}/edit…`）を貼る → `extractSpreadsheetId` が URL から ID を取り出し `loadExistingProject` が Meta を読む。**2026-07-18 改訂（issue #128〜#131）**: `spreadsheets` スコープ廃止により、`drive.file` では他人が作成した共有シートを ID だけでは開けない。初回はアクセス拒否（`SheetsAccessDeniedError`）→「**Google で許可する**」→ スプレッドシート Picker で当該シートを選択（ユーザー × シートごと 1 回）→ 自動再試行で開く（[ui-states.md §1](ui-states.md) の「アクセス許可が必要」）。メインビュー再入場でロール解決が拒否された場合も同じ導線をロールエラー画面に出す（issue #131）
3. ロール解決 → reviewer と判明
4. **ファイルアクセス付与ステップ**（2026-07-18 改訂・issue #139。2026-07-19・issue #141 で差分付与へ改訂）: `drive.file` スコープでは他人が作成したファイルのバイナリを読めないため、Picker で本アプリに権限を付与する。旧設計の「プロジェクトフォルダを選択」は実機で不成立が確定した（§7.3 の検証結果）ため、Documents タブから必要ファイル ID（PDF = `drive_file_id` / 抽出テキスト = `text_ref`）を集めて Picker のファイル許可モード（`view=files` + `setFileIds`）に列挙し、reviewer にファイル単位で付与してもらう。**選択分は記録され、不足分のみ再提示される（収束型）**: 付与済みファイル ID（`granted` / `skipped`）を `chrome.storage.local` に永続化し、Picker には required からその集合を除いた不足分だけを列挙する。一部のみ選択しても付与漏れとして弾かない — 選択した分はその場で永続化し、残り不足分の件数を画面に表示するだけで、再度ボタンを押せば残りの不足分だけが Picker に列挙される。読めないファイル（Drive 上で削除済み等）はスキップして続行できる（該当文書は検証画面で個別に読み込みエラーになる。issue #141 課題 2: 削除済みファイルの残存 Documents 行が全選択ゲートを恒久ブロックする問題の回避）。加えて、付与済みで再入場した際は起動時に不足分の有無を静かに確認し（owner が後から取り込んだ文献の検知。issue #141 課題 1）、見つかれば同じ banner + スキップ導線を表示する

> 旧設計（〜2026-07-17）の手順 2 は「Sheets API はフル `spreadsheets` スコープのため共有シートは ID で開ける」を前提にしていたが、`spreadsheets` はセンシティブスコープで OAuth 未検証アプリは同意 100 人で打ち止めになるため廃止した（issue #128。スコープは `userinfo.email` + `drive.file` のみ。requirements.md §2.1）。

試し読みは `skipped` を除いた先頭の抽出テキスト、無ければ先頭 PDF を対象にし、全件スキップ済みなら省略する。
最終的に失敗したら `granted` を空にして `skipped` を保持し、読めなかったファイル名（空なら Drive ファイル ID）・種別・理由と再選択の案内を表示する。
もう一度ボタンを押すとスキップ済み以外の全件で一覧が開き直るので、すべて選択し直す。

### 7.3 技術リスク（最優先の実機確認項目）→ 実機検証済み（2026-07-18・不成立が確定）

**Picker でプロジェクトフォルダ（他人がオーナー）を選択したとき、`drive.file` スコープで配下ファイルの `files.get?alt=media`（PDF バイナリ / extracted_texts）まで読めるか**は Google の仕様が曖昧。S3 のフォルダ取り込みで「選択フォルダ直下の列挙 + コピー」の実績はあるが、共有フォルダ + 孫階層（`pdfs/` / `extracted_texts/`）の読み出しは未検証。

- フォールバック 1: サブフォルダ（`pdfs/` / `extracted_texts/`）を個別に Picker 選択させる
- フォールバック 2: Picker のファイル複数選択で全 PDF を明示付与
- フォールバック 3（最終手段）: `drive.readonly` スコープの追加（Chrome Web Store / OAuth 審査の負担が大きいため回避したい）

**実機検証の結果（2026-07-18・issue #62 の 2 アカウント通し・issue #139）**: 不成立が確定。reviewer アカウントで共有プロジェクトフォルダを Picker 選択しても配下ファイルの読み出しは HTTP 404 のままで、`extracted_texts` サブフォルダを直接選択（対象は直下ファイル）でも 404 だった。つまり**他人所有の共有フォルダでは、Picker のフォルダ選択は直下のファイルにすら読み取りを付与しない**（2026-07-09 の自分所有フォルダでの成功は一般化できなかった）。一方、共有スプレッドシート本体はファイル単位の Picker（issue #130 の `setFileIds` 方式）で付与に成功しているため、**フォールバック 2 を拡張した「必要ファイル ID を `setFileIds` で列挙して全選択」方式へ切り替えた**（§7.2 手順 4。抽出テキストも対象に含むので mime フィルタなし）。

## 8. 画面・状態の追加一覧（ui-states.md へ転記する骨子）

| 画面 | 状態 |
|---|---|
| Home（reviewer 縮退版） | ロール解決中 / 未登録エラー / フォルダ権限未付与（Picker 導線）/ 通常（自分の進捗 + 検証導線） |
| Home（owner レビュアー管理カード） | 一覧 / 追加フォーム / モード変更警告 / 解除確認 |
| `#/verify`（mode② 独立入力） | 既存 5 状態と同じ + Evidence 非表示・入力系操作のみの differences |
| `#/adjudicate` | 読み込み中 / 失敗 / study 一覧（両者進捗 + ゲート）/ 群構成突き合わせ / セル裁定（一致一括採用・不一致個別）/ study 完了 |

## 9. 実装分割（3 PR + 事前スパイク）

| # | 内容 | 主な新規モジュール |
|---|---|---|
| PR 0（スパイク） | §7.3 の drive.file 実機検証。結果次第でオンボーディング設計を確定 | tools/ 配下の検証スクリプト or 手動手順書 |
| PR 1 | `Reviewers` タブ + ロール解決 + reviewer シェル制限 + オンボーディング（owner 管理カード / reviewer フォルダ付与）+ **mode① 成立** | `domain/reviewer.ts` / `features/project/reviewerRepository.ts` / `app/services/roleService.ts` / guards・bootstrap・homeView 改修 |
| PR 2 | mode② 独立入力モード | `verificationPanel` の panelMode / `verifyService` の独立分岐 / annotator_type のハードコード解消 |
| PR 3 | mode③ 裁定画面 + consensus 書き込み | `features/adjudication/`（突き合わせ・一致判定・consensus upsert）/ `app/services/adjudicationService.ts` / adjudicateView / ルート追加 |

テスト方針（test-strategy.md 準拠）：

- jest: ロール解決 / 盲検ガード（reviewer で各ルートが `allowed: false`）/ 一致判定の正規化 / consensus キー規約 / `selectFinalAnnotator` との整合（既存テストに consensus ケース追加）— カバレッジ 100% 維持
- E2E: `app-reviewer.spec.ts`（reviewer ログイン → シェル制限 → mode① 判定 → 自分の行だけに書き込み）/ `app-independent.spec.ts`（mode② で Evidence 非表示 + 直接入力 → `human_independent` 行）/ `app-adjudicate.spec.ts`（ゲート → 群構成 consensus → 一括採用 + 個別裁定 → consensus 行 + Decisions 追記の実弾検証）+ 各 axe
- 実機: 2 アカウントでの共有 → 付与 → 検証 → 裁定 → エクスポートの通し（manual-testing.md へ §追加）

## 10. ドキュメント更新一覧（採用時）

- requirements.md → v0.11: `Reviewers` タブ（14 → 15）/ annotator 予約値 `consensus` / §4 に S12 裁定画面と S8 独立入力モード / §7 の P1「二重独立抽出 + adjudication」を MVP 昇格 or 本設計参照へ / Q4 の運用詳細
- ui-flow.md: ロール別ナビ + `#/adjudicate` ルート + reviewer オンボーディングフロー
- ui-states.md: §8 の状態マトリクス
- manual-testing.md: 2 アカウント通し手順
- 実装の記録は該当 issue / PR / git log に残す（[AGENTS.md](../AGENTS.md) の作業原則 9 を参照）

## 11. スコープ外（明示）

- サテライトシートによるハード盲検（案 B）— 不採用決定
- ~~3 人以上のレビュアー~~ → **2026-07-13（issue #63）にペア選択方式で解消**（§13）。担当セット分割（tiab-review の担当セット思想の移植）は 2026-09-30 に issue #263 で実装（§14）
- ~~一致率 / κ 統計の表示（裁定画面のサマリに件数のみ。統計量は P2）~~ → **2026-07-12（issue #66）に解消**（`#/adjudicate` 一覧のオンデマンド計算カード。項目単位の一致率・Cohen's κ・不一致セル一覧 + CSV 2 種の保存。§13） 一致率・κ・不一致一覧と両 CSV は相談前の判定に基づき、相談後の修正では変わらない。
- ~~arm の並べ替えマッピング UI（v1 は位置対応固定）~~ → **2026-07-13（issue #63）に解消**（§13）
- ~~Drive 共有操作のアプリ内実行（追加スコープ回避のため案内のみ）~~ → **2026-07-11 にスコープ外から撤回し実装**（§7.1・§13。`drive.file` で共有可能と判明したため）
- 解除（revoked）時の自動アンシェア（他人の Drive アクセスを消す破壊的操作のため v1 は追加のみ。必要なら将来対応）

## 12. 未決定事項（レビューで確認したい点）

| # | 論点 | 起案 |
|---|---|---|
| Q-a | mode② の対象一覧に AI 抽出済みバッジ等を見せるか | 見せない（AI の実施状況も盲検対象とみなす） |
| Q-b | 一致判定で数値の表記ゆれ（`12.5` / `12.50`）を同一視するか | v1 は trim 完全一致のみ。不一致に出てきたら裁定 1 クリックで済むため過剰実装を避ける |
| Q-c | adjudicator を owner 以外にできるか | 構造上は可能（Reviewers の role）。v1 の UI 既定は owner |
| Q-d | reviewer 作業中に owner がスキーマ改訂した場合 | 裁定画面で schema_version 不一致セルに警告バッジ。ブロックはしない |
| Q-e | reviewer の作業完了を owner へ通知する手段 | v1 は裁定画面の進捗表示のみ（プッシュ通知等は持たない） |

## 13. 実装結果と設計からの逸脱（2026-07-11）

フェーズ 1〜3（コミット d9d5c72 / 3816ccc / 61be220 / 6f050be）の実装で確定した、本設計からの意図的な逸脱・追加判断を記録する。

- **ガードの counts 非依存化（§3.1 からの逸脱）**: §3.1 は mode② の `#/verify` 入場ガードを「`schemaVersions ≥ 1 かつ studies ≥ 1`」へ差し替えるとしていたが、reviewer 系ロールは盲検のため `loadProgressCounts` を一切呼ばず `state.counts` が常に初期値（全 0）のままになる。この設計どおりに実装すると `evidenceRows ≥ 1` 等の counts 依拠条件が reviewer には恒久的に `false` となり、フォルダアクセスを付与していても `#/verify` へ永久に入れないバグになることを監査で発見。**reviewer 系ロールは `#/verify` を含め counts ベースの判定を一切行わず、フォルダアクセス付与のみをゲートにする**よう変更した（`src/app/guards.ts`）。「AI 抽出未実施」「確定スキーマ無し」は検証画面（`verifyService` の読込結果）内の空状態表示に譲る
- **v1 の簡略化（§6.4・§9・§11 で予告済みの範囲を実装でも維持 → 2026-07-13 時点で 5 点とも解消済み）**: ~~arm の並べ替えマッピング UI~~〔2026-07-13・issue #63 で解消。本節の「arm 並べ替えマッピング」項〕・~~一致率 / κ 統計~~〔2026-07-12・issue #66 で解消。一致率・κ・不一致一覧を実装〕・~~3 人以上の reviewer 対応~~〔2026-07-13・issue #63 でペア選択方式により解消。本節の「3 人以上のレビュアー対応」項〕。~~裁定画面の PDF ペインは表示 + ページ送り / ズーム / テキスト検索のみとし、Evidence ハイライトの再特定・`Decisions.note` の表示は実装しなかった~~ / ~~裁定の書き込み失敗時は `lib/storage/offlineQueue` への退避を実装せず、トースト表示のみに留めた~~ → **2026-07-12（issue #63）に解消**:
  - 裁定 PDF ペインの Evidence ハイライト: `app/views/adjudicatePdfPane.ts` が `features/verification/highlights.ts` の `buildDocumentHighlights`（検証画面 S8/S9 と同じ実装）を再利用し、表示中文書の Evidence を矩形化して表示する（色分けは検証画面と揃えず一律 'unverified' に簡略化）。セル一覧（`adjudicateView.ts`）の「根拠を表示」ボタン（AI の Evidence があるセルのみ）→ `focusAdjudicateEvidence` が該当文書へ切替え + ハイライトへジャンプする。AI の Evidence が無いセル（human_independent 由来・not_reported 等）はボタン自体を出さず従来どおり。study に Evidence が 1 件も無い（独立入力のみのペア）ときは PDF ペインに案内文を出す
  - `Decisions.note` の表示: `features/adjudication/cellMatch.ts` の `buildAdjudicationCells` が任意引数 `decisionsA` / `decisionsB`（各 annotator の Decisions 全量）を受け取り、セルごとに直近（decided_at 最新）の note を `AdjudicationCell.noteA` / `noteB` へ畳み込む。`adjudicateView.ts` が A / B の値の下に「A のメモ: …」の形で表示する
  - 裁定書き込みの offlineQueue 退避: `app/services/verificationService.ts` に `QueuedConsensusWrite`（`applyConsensusWrites` 1 回ぶんの引数を保持）を追加し、`QueuedDecisionWrite` との判別共用体 `QueuedWrite` として検証側と**同じ** `sharedDecisionQueue`（用途名 'decisions'）を共有する（`.decision` の有無による構造的判別。既存の `QueuedDecisionWrite` 構築箇所は無改修）。`persistConsensusWrite`（`persistDecisionWrite` の consensus 版）が即時保存 → 失敗時はキューへ退避 → 成功時は同キューに残る過去の退避分（判定・裁定どちらも）を再送する。楽観ロック（issue #64）は consensus 書き込みに導入しない（`expectedUpdatedAt` 無し）ため conflict 状態は返さない。`adjudicationService.ts` の `applyWrites` はキュー退避（'queued'）でも検証パネルと同じ「人間の判断は確定済み」の原則で `working.consensusDecisions` を楽観反映し、退避件数を `AdjudicateState.queuedWrites` へ反映してヘッダにバナー表示する
- **arm 並べ替えマッピング（§6.2・§11 の「位置対応固定」を 2026-07-13 に解消。issue #63）**: `features/adjudication/armMatch.ts` を「A の各群に対応する B の群」のマッピングベースへ改めた。既定マッピングは名称一致（trim）→ 位置対応 → 残り物同士の順で自動対応し（同名同順の従来ケースは従来どおり全一致、同名別順は自動で正しく対応する）、裁定者は群構成カードのセレクト（`.adjudicate__arm-map-select`）で手動変更できる（同じ B 群の二重選択は元の行の対応を自動解除して 1:1 を維持）。セル突き合わせは B 側の entity_key（`arm:n` / `outcome:...|arm:n`）を「B の armKey → 正準 armKey」辞書（`buildArmKeyRemap`。正準キー空間 = A の armKey + どの A にも対応しない B のみ群への新規採番キー）で書き換えてから行う（`remapArmEntityKey`）。これに伴い consensus 群構成ドラフトの armKey も「位置で `arm:n` を振り直す」から「A の armKey を引き継ぐ + B のみ群は新キー」へ変更し、consensus の `ArmStructures.arm_key` と consensus セルの entity_key が構造的に一致するようになった。**辞書は群構成確定時に `ArmStructures` の note へ `arm_mapping:{...}` 形式で直列化して永続化**し（`serializeArmKeyRemap` / `parseArmKeyRemapNote`）、再入場時に同じ突き合わせを復元する（note に辞書が無い旧データは既定マッピングにフォールバック）。マッピングの変更は consensus 群構成の確定前のみ可（確定後はセルの裁定が始まるため固定）
- **3 人以上のレビュアー対応（§11 のスコープ外を 2026-07-13 に解消。issue #63）**: N-way 比較ではなく**ペア選択方式**を採用した。`resolveAnnotatorPair` の 3 名以上は `ambiguous`（裁定不可）から `selectable` へ変更し、一覧読込時に全 2 名組合せ（C(n,2)）それぞれのゲートを事前計算（`AdjudicateStudyRow.pairOptions`）、裁定者が一覧のセレクトで 2 名を選ぶと選択ペアのゲート判定で裁定を開始できる（選択は `AdjudicateState.pairSelections` にセッション内のみ保持）。裁定・consensus 書き込み・undo は既存の A/B パイプラインを無変更で流用する。選ばれなかったレビュアーの値は当該裁定の比較・consensus に関与しない（必要なら別ペアを選び直して追加裁定できる。既裁定セルは裁定済み表示になる）。一致率 / κ レポート（issue #66）は従来どおり ready（ちょうど 2 名）の study のみを対象とし、3 名以上の study は統計から除外される（κ がペア統計であるため。N-way の担当セット分割は引き続き将来対応）
- **裁定一覧に annotator の email を表示する判断**: §6.1 は「両者の完了状況（n/m）のみを見せ、値・判定内訳は見せない」としていたが、この「完了状況」の内訳表示（`#adjudicate-list`）では A / B の区別のために各 annotator の email を併記している（値そのものは見せないため盲検の担保範囲は維持できると判断。email は元々 owner が `Reviewers` へ登録した情報であり新規の漏えいではない）
- **Drive 自動共有の後付け実装（§7.1・§11 の設計判断の撤回。2026-07-11）**: 当初は「Drive 共有 API には追加スコープが要る」との誤認からアプリ内共有を見送り案内文言のみとしていた。実機テストで owner が登録しても reviewer にシート/フォルダが共有されず手間がかかる指摘を受け再検討したところ、`drive.file` スコープでもアプリが作成・操作したファイルには `permissions.create` で共有可能（tiab-review-plugin の `addPermission` が同スコープで実運用済み）と確認できたため、レビュアー登録確定時にスプレッドシート（編集者）＋プロジェクトフォルダ（閲覧者）を自動共有する実装を追加した（`lib/google/drive.ts` の `shareFileWithUser`、`app/services/reviewerAdminService.ts` の既定 `shareProjectWithReviewer`）。共有失敗は登録行を残したまま警告に縮退。解除時の自動アンシェアは破壊的なため見送り
- ~~**未実施の確認事項**: 2 アカウント（owner + reviewer）を使った実機通し確認（§7.3 の drive.file スコープでの共有フォルダ配下読み出しスパイクを含む）は未実施。`docs/manual-testing.md` に確認手順を追記済みだが、実施は今後のタスク~~ → **2026-07-19 に完了**（issue #62）。`docs/manual-testing.md` §5-6-2 の #1〜#9 全項目が問題なしで記録済み: with_ai / independent 両モードの検証・arm 順序食い違いの名称一致自動対応・`arm_mapping` の再入場復元・consensus 行 + `Decisions` 追記・エクスポートの consensus 優先まで確認。**残る未実施は 3 アカウント目を使ったペア選択の確認（§5-6-3）のみ**
- **裁定 arm マッピングの残エッジ 4 件の解消（2026-07-18・issue #117）**: issue #63 のマッピング実装（本節上記）で残っていた 4 件のエッジケースを修正した。
  1. **`remapArmEntityKey` のセグメント順序保存**: outcome_result キーを `makeOutcomeEntityKey` で正準順（outcome|arm|time）へ再構築する実装だと、LLM が非正準順（例 `outcome:x|time:30d|arm:1`）のキーを出力していた場合、恒等マッピングでも A/B のキー文字列が食い違い「偽の不一致」になっていた。元のセグメント順序を保ったまま `arm:` セグメントだけをその場で置換するよう修正（`armMatch.ts`）。`validateAiOutput` 側での正準化（根治策）は既存保存データとの意味論が変わるため見送った
  2. **B 素通しキーと写像先の衝突検知**: B の `ResultsData`/`Decisions` に「B の確定 `ArmStructures` に無い arm キー」（evidence 由来の旧データ等）が残っていると、辞書はそれを素通しし、写像された別の B 群キーと衝突した場合に `indexResultsRows` の `Map` で後勝ちの 1 行が他方を無言で潰す不具合があった。`escapeArmKeyRemapCollisions`（`armMatch.ts`）で衝突を検知し、衝突する素通しキーだけを衝突しない新規 `arm:n` へ退避する。衝突を検知した場合はトースト（`adjudicate.toastArmKeyCollision`）で裁定者に知らせる
  3. **一致度レポート（issue #66）へのマッピング適用**: 裁定画面は arm マッピングで並べ替え後に一致するセルが、一致度統計（`agreement.ts` が集計元にする `collectReadyStudyInputs`）では B の生 entity_key のまま位置対応で突き合わせていたため不一致計上され、画面と統計が食い違っていた。`collectReadyStudyInputs` で consensus 版 `ArmStructures` の note に**永続化済みの**マッピングがあればそれを適用するよう修正（`app/services/adjudicationService.ts`）。マッピング未確定（consensus 群構成が未確定）の study は、裁定者の判断が入っていないため既定マッピングへのフォールバックはせず、従来どおり B の生キーで比較する挙動を維持する 現在は `agreementStudies.ts` で相談前の判定と現在の判定の双方に保存済みの対応を適用する。一致度は相談前の値で計算する。
  4. **本節（§6.2）の残置記述の是正**: 本節の「v1 は位置対応固定」の記述を、上記の解消結果に合わせて修正した（本追記）。あわせて UI にも「ペア選択はセッション内のみで永続化しない」旨の注記（`.adjudicate__pair-session-note`。一覧に選択可能な study が 1 件以上あるとき表示）と、arm マッピングテーブルで B に同名の群が複数あるときの選択肢のキー併記（`adjudicate.armMapOptionWithKey`）を追加した

## 14. 担当セット（issue #263・2026-09-30）

3 人以上のチームで「誰がどの study をやるか」をアプリ内で決めるため、tiab-review-plugin と同じ**担当セット**を導入した。割り当ての単位は study ではなくセット（姉妹ツールと操作をそろえるため）。

- **データ**: `Studies.review_set`（`calibration` / `group-n` / 空）+ 追記型の `ReviewSets` タブ（`set_id` / `reviewer_emails` / `seed` / `updated_by` / `updated_at` / `study_ids`。requirements.md §3.2）。`updated_by` が `Meta.created_by` と違う行は無視して owner に警告する。
- **有効化の条件**: owner の `ReviewSets.study_ids` にアクティブ study が 1 件以上含まれるプロジェクトだけが担当セットを使う。この条件を満たさないプロジェクトは従来どおり（全件表示・実データからの推定ペア）。
- **作成（owner のみ・Home のレビュアー管理カードの下）**: キャリブレーション本数 c とグループ数 n を指定して一括で分ける。アクティブな study を乱数種付きでシャッフルし（種は `ReviewSets.seed` に記録して再現できる）、先頭 c 本を `calibration`、残りを `group-1` … `group-n` へ順に配る。各グループの担当者（既定 2 名・同じ人が複数グループに入ってよい）は後から編集できる。後から取り込んだ study は未割当になり、owner が 1 件ずつセットを選ぶ。一括分割のやり直しは確認ダイアログを経て全件を上書きする（`review_set` は上書き列。履歴は `ReviewSets` の追記行に残る）。**現在のグループ**は「最新の分割（`seed` を持つ行のうち `updated_at` が最新の種）で作ったグループ + それ以外でもアクティブな study がまだ割り当てられているグループ」とする（グループ数を減らして分け直したときに、使われなくなった `group-k` を一覧・割当の選択肢・分割フォームの既定値から外すため。行の削除や廃止フラグは持たない）。保存は `ReviewSets` → `Studies.review_set` の順に行い、途中で失敗したら両タブを読み直して画面をシートの実値に戻す（`ReviewSets` だけが書けた状態でも担当はその記録で判定し、`Studies.review_set` との食い違いを警告する）。`study_label` / `registration_id` / `note` の編集は先頭 6 列だけを書き、`review_set` を上書きしない。
- **フェイルクローズ**: 担当セットを読めない（読込前・失敗）間は、owner 以外の対象一覧・ファイル許可・Home の進捗を出さず、エラーと再試行を出す（全件を出して担当外が見えることを防ぐ）。担当セットを読み直したとき・owner が書き込んだときは、検証対象・進捗・裁定一覧のキャッシュを破棄して作り直し、検証画面を開く直前にも担当範囲を確かめる。owner は読めなければ担当セット未使用として扱う。
- **表示の絞り込み**: owner 以外（reviewer_with_ai / reviewer_independent / adjudicator）の `#/verify` 対象一覧・Home の進捗には、自分が担当者に含まれるセットの study と `calibration` の study だけを出す（担当セットが 1 つも無い人は calibration だけ）。Picker で許可を求めるファイル（`collectRequiredFileIds`）も同じ範囲に絞る。**adjudicator は裁定のため全 study の PDF が必要なので、Picker の範囲だけは全件のまま**にする（`#/adjudicate` の一覧も全件）。owner には `#/verify` に「自分の担当のみ」切り替えを出す。
- **裁定と一致度**: 担当者がちょうど 2 名のグループに属する study は、その 2 名を担当ペアとして `resolveAnnotatorPair` に渡す。担当ペアの両方が判定行を持てば他の人の行があっても ready、片方が未入力なら waiting。担当外の人の判定はその study の裁定・一致率 / κ から除外し、一覧と一致度カードで警告する。calibration・未割当・担当者 2 名以外のグループは従来の推定（2 名 = ready、3 名以上 = selectable）。**calibration セットの一致度は、その study に判定行を持つ全員の全ペアについて別枠で出す**（キャリブレーションの目的どおり。本体の κ には含めない）。arm の対応は、その study の consensus 群構成に保存された対応辞書（`arm_mapping`）があれば適用する。辞書はペアを識別しないため、判定者が 3 名以上の calibration study では裁定者が選んだペアにだけ適用し、それ以外のペアは生の `arm:n` で比べる。R1 / R2 に意味は持たせない（with_ai / independent は既存どおり reviewer ごとの `review_mode` で決まる）。 担当ペアも較正の各ペアも、その組の 2 人が検証を終えた時点の判定で一致度を計算する。
- **進捗**: owner のダッシュボードに reviewer × セットの完了数（`computeAnnotatorProgress` を担当ごとに回す。行はグループの担当者 + `Reviewers` に登録済みの reviewer / adjudicator + calibration に判定を残した人。calibration だけを担当する未着手の人も出す）。reviewer の Home には「担当 n 件中 m 件完了」だけを出し、他人の進捗は見せない。
- **統合・分離**: 新しい study_id を発行するとき、元の study の所属を `ReviewSets.study_ids` から引き継ぐ。統合元どうしでセットが違うときは統合ダイアログで owner に選ばせる（既定 = 最初に取り込まれた study の値）。分離は元の study の値をそのまま各新 study に引き継ぐ。
- **担当の正と食い違い**: 表示対象・裁定ペア・一致度・進捗・統合時の継承は、owner が書いた行を畳み込んだ `ReviewSets.study_ids` を正とする。`Studies.review_set` は従来どおり書き込むが、アクティブ study の所属が食い違えば owner の Home に件数を警告し、reviewer には警告しない。`study_ids` は `;` 区切り、空セル（`null`）は直前の同じセットの所属を引き継ぐ。空集合は `;` と記録して引き継ぎと区別する。分割・分け直しでは全セット（使用しなくなる旧セットは空集合）、個別割当では移動元と移動先、統合では統合元を除き新 study を加えた影響セットの行を追記する。メールだけの編集では所属を引き継ぐ。
- **限界**: `ReviewSets.updated_by` は行に書かれた値であり、Sheets の値にはセルの書き手の記録がない。reviewer が owner のメールを `updated_by` に書けば、この検査を迂回できる。確実に防ぐには reviewer が閲覧のみのファイルに担当を置く必要がある。

