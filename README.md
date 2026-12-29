**日本語** | [English](README.en.md)

# sr-data-extraction-plugin

値・判定・集計・Methods に影響した不具合の版の範囲と、シートでの確認・対処は [既知の不具合](KNOWN_ISSUES.md) を参照してください。

システマティックレビュー（SR）／スコーピングレビューの**データ抽出工程**を支援する、MIT ライセンスの OSS Chrome 拡張です。SR ツール群 3 部作（[sr-query-builder](https://github.com/youkiti/sr-query-builder-plugin) → [tiab-review](https://github.com/youkiti/tiab-review-plugin) → 本拡張）の 3 作目にあたります。

> **開発ステータス**: Chrome ウェブストアで **v0.1.0 を一般公開しました**（2026-07-12）。以降も継続的にリリースを重ねています。現在のストア公開版とリポジトリの版は [docs/project-facts.md](docs/project-facts.md) を参照してください。S1〜S12 まで実装済み（MVP の S1〜S10 + Options に加え、RoB テンプレート・独立二重レビュー・S12 裁定画面などを実装）。正典ドキュメントは [docs/requirements.md](docs/requirements.md) を起点に、残タスクは [docs/remaining-work-plan.md](docs/remaining-work-plan.md) を参照してください。実機通し確認の記録は [docs/manual-testing.md](docs/manual-testing.md) にあります。

> **📦 インストール**: [Chrome ウェブストアの掲載ページ](https://chromewebstore.google.com/detail/sr-data-extraction-plugin/ibpbkgffgkmdmflamhadbcfjgfljjgip)から「Chrome に追加」でインストールできます。

> **📖 使い方ガイド**: [https://youkiti.github.io/sr-data-extraction-plugin/help.html](https://youkiti.github.io/sr-data-extraction-plugin/help.html)（操作の流れを解説する動画を埋め込み。[ランディング](https://youkiti.github.io/sr-data-extraction-plugin/) / [プライバシーポリシー](https://youkiti.github.io/sr-data-extraction-plugin/privacy-policy.html) / [利用規約](https://youkiti.github.io/sr-data-extraction-plugin/terms-of-service.html)。ページの実体は [hosted/](hosted/)）

## なにをするツールか

1. Google Drive 上の**採用論文 PDF** と研究プロトコルから、AI が抽出スキーマ（コーディングシート）をドラフト
2. AI が各論文からスキーマに沿ってデータを抽出し、各値に**根拠となる本文箇所（verbatim quote）**を付与
3. PDF.js ビューア上で根拠箇所を**ハイライト表示**
4. 研究者がハイライトを目視確認しながら **accept / edit / reject / not_reported** で最終判定（全判断の監査証跡を記録）
5. 確定データを **CSV エクスポート**（study_wide / results_long / audit の 3 形式 + R 解析向けセット〔tab1 / ma / rob / data_dictionary〕）

「AI 事前抽出 + 人間検証」を方法論的に妥当な形（監査証跡・automation bias 対策込み）で完遂できることを狙っています。

> 抽出項目（スキーマのフィールド）数に上限はありません。AI ドラフト時のプロンプト内にある「10〜40 個程度を提案する」という指示は、あくまで AI が一度に提案する項目数の目安であり、ユーザーが手動で追加できる項目数やスキーマ全体の項目数を制限するものではありません。

## 精度の評価

詳しくは[論文](https://doi.org/10.48550/arXiv.2612.27714)と、各評価の REPORT を参照してください。

**事前登録した評価**（[REPORT](experiments/cochrane-numeric-benchmark/REPORT.md)）: Cochrane レビュー 17 本に含まれる 138 研究のオープンアクセスの報告から、群ごとの数値データを AI に抽出させ、レビュー著者の値と比べました。

| 指標（報告に載っている値について） | Gemini 3.8 Flash（既定） | Claude Haiku 5.5 |
|---|---:|---:|
| 感度（14 レビューの平均、95% 区間） | **56.1%**（39.6〜73.4%） | **36.3%**（21.4〜53.1%） |
| 値を返さなかった | 24.4% | 50.4% |
| 誤った値を返した | 7.9% | 6.2% |
| 引用を PDF 上で見つけられた割合 | 97.5% | 100% |

- 費用は Gemini 3.8 Flash で 1 研究あたり 0.055 USD（定価）
- **探索的な解析**: アウトカムを 2 つずつに分けて頼むと（スキーマ画面の「アウトカムを小分けで聞く」）、値の多い 30 研究で、返さなかった値は 55.3% から 0.4% に減り、感度（値をまとめた割合）は 36.7% から 78.4% に上がりました。一方で、誤った値は 3.7% から 6.9% に、本文に無い値に数値を返す割合は 4.4% から 11.1% に増え、費用は約 5.7 倍になりました
- **ローカル LLM**（探索的、同じ 30 研究で各 1 回）: DGX Spark の窓口で動かした Qwen4-35B-A3B と Mistral 5 Nano（Preview 版の重みの調整版）でも、小分けにすると感度（値をまとめた割合）が上がりました。Qwen4 は 35.5% から 73.3%、Mistral は 35.9% から 77.5% です。誤った値は Qwen4 で 3.3% から 10.1%、Mistral で 4.7% から 7.5% に増えました。API の費用は 0 ですが、小分けの 1 研究の応答時間の中央値は Qwen4 で 1,236 秒、Mistral で 2,701 秒でした。レビューが 6 つで各 1 回なので、2 つのモデルの優劣は判断できません
- **引用の照合**: 試験報告 2 本で、モデルが返した引用 78 件のうち 75 件（96.2%）を PDF 上で見つけました（[REPORT](experiments/anchor-spike/REPORT.md)）
- **公開ベンチ**（計画外の追加評価、[REPORT](experiments/public-bench-yun/REPORT.md)）: Yun ら（2024）の 110 RCT で、Gemini 3.8 Flash の完全一致は二値 0.690、連続 0.513 でした（同じベンチの GPT-4 の既報値は 0.655・0.487。依頼の形が原著と違うので、単純には比べられません）

ほかの LLM の評価と同じく、抽出された数値には欠落や誤りが少なくありません。本拡張は、すべての値を人が確かめる前提で作っています（人が判定していない値はエクスポートに含めません）。

## 画面イメージ

取り込み → スキーマ設計 → 検証 → 進捗ダッシュボードの流れです（画像はテスト用データで、実データは含みません）。

| S3 文献取り込み | S5 スキーマ設計 |
|---|---|
| [![S3 文献取り込み](docs/store/screenshots/s3-documents.png)](docs/store/screenshots/s3-documents.png) | [![S5 スキーマ設計](docs/store/screenshots/s5-schema.png)](docs/store/screenshots/s5-schema.png) |
| Google Drive Picker で採用論文 PDF（フォルダ単位も可）を取り込み、テキスト層を抽出。 | AI がプロトコルからコーディングシートをドラフトし、表形式エディタで確定。 |

| S8 検証（根拠ハイライト） | S9 ダッシュボード |
|---|---|
| [![S8 検証](docs/store/screenshots/s8-verify-highlight.png)](docs/store/screenshots/s8-verify-highlight.png) | [![S9 ダッシュボード](docs/store/screenshots/s9-dashboard.png)](docs/store/screenshots/s9-dashboard.png) |
| PDF ビューア上で AI の根拠 quote をハイライトし、accept / edit / reject / not_reported で判定。 | study × section の検証進捗・AI と人、人と人の一致・anchor 失敗率・not_reported 率を俯瞰。 |

## データフロー（サーバーレス構成）

外部サーバーは存在しません。データはユーザー自身の Google Drive / Sheets と、ユーザーが自分の API キーで契約する LLM API（BYOK）の間でのみ流通します。

```mermaid
flowchart LR
    subgraph User["ユーザーのブラウザ（Chrome 拡張）"]
        Ext[sr-data-extraction-plugin]
    end
    subgraph Google["ユーザーの Google アカウント"]
        Sheets[("Google Sheets<br/>（プロジェクト DB）")]
        Drive[("Google Drive<br/>（PDF・抽出テキスト・ログ実体）")]
    end
    LLM["Gemini / Anthropic / OpenRouter / Azure OpenAI / OpenAI 互換 API / ローカル LLM（BYOK）"]

    Ext <-->|"OAuth 2.0<br/>userinfo.email / drive.file スコープのみ"| Sheets
    Ext <-->|PDF コピー・テキスト保存| Drive
    Ext -->|"論文本文 + プロンプト<br/>（PDF の外部送信はここだけ）"| LLM
    LLM -->|抽出 JSON + verbatim quote| Ext
```

- OAuth スコープは `userinfo.email`（サインイン中アカウントのメール。監査証跡の記録者表示に使用）と `drive.file` のみ。`drive.file` により、アクセスできるのは**ユーザーが Picker で明示的に選択したファイルと拡張が作成したファイルだけ**です（プロジェクト DB の Sheets 読み書きもこの範囲で行い、Drive 全体や全スプレッドシートを読むスコープは要求しません）
- 学術研究目的のデータ抽出（テキスト・データマイニング）は著作権法上の権利制限規定（30 条の 4 等）の範囲内であり適法との整理です。PDF が外部へ送信されるのは LLM API への抽出リクエストのみです（詳細: [docs/requirements.md §1.5](docs/requirements.md)）

## 利用者向けセットアップ

ふだんの利用にビルドや開発ツールは不要です。Chrome ウェブストアからインストールして、ご自身の Google アカウントと LLM API キーを設定するだけで使えます。

1. **インストール**: [Chrome ウェブストアの掲載ページ](https://chromewebstore.google.com/detail/sr-data-extraction-plugin/ibpbkgffgkmdmflamhadbcfjgfljjgip)を開き、「Chrome に追加」を押します（一般公開中のため、ストア検索・リンクのどちらからでもインストールできます）。
2. **LLM 接続の設定**: 拡張のオプション画面の「LLM 接続」で接続方式（Gemini / OpenRouter / Anthropic / Azure OpenAI / OpenAI 互換 API / ローカル LLM）を選び、その方式の API キー（方式によっては URL）と既定モデルを入れて「保存して接続を確認」を押します。保存・モデル一覧の取得（Anthropic / OpenRouter / OpenAI 互換 / ローカル LLM）・選んだモデルでの構造化出力の呼び出しが順に走り、失敗したときはどの段階で失敗したかが表示されます。モデルの候補は選んだ接続方式のものだけに絞られます。ローカル LLM（Ollama・LM Studio など）は `http://localhost`、`http://127.0.0.1`、`http://[::1]` の URL に限り、API キーは不要です。外部の OpenAI 互換サービスは HTTPS の完全 URL + API キーを使います。別マシン上の HTTP API は直接接続せず、[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) または [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) などで HTTPS 化してください。キーはブラウザ内にのみ保存され、外部の開発者サーバーへは送信されません（BYOK）。
   - Gemini API キーは Google AI Studio（<https://aistudio.google.com/apikey>）で取得できます。
3. **Google アカウント連携（OAuth 同意）**: ポップアップから「ログイン」を押し、Google のアカウント選択・同意画面で **メールアドレス** と **Drive（選択したファイルのみ）** へのアクセスを許可します。要求されるスコープは `userinfo.email` と `drive.file` の 2 つだけです（Drive 全体は読みません。詳細は[データフロー](#データフローサーバーレス構成)）。
4. これでプロジェクト作成 → PDF 取り込み → スキーマ作成 → AI 抽出 → 検証 → CSV エクスポートまで一通り使えます。

> 操作の詳細は[使い方ガイド](https://youkiti.github.io/sr-data-extraction-plugin/help.html)を、プライバシーの詳細は [docs/store/privacy-policy.md](docs/store/privacy-policy.md)（[公開ページ版](https://youkiti.github.io/sr-data-extraction-plugin/privacy-policy.html)）を参照してください。

## 開発セットアップ

以下はソースからビルドして動かす開発者向けの手順です。ふだんの利用には不要です。Node.js `^22.22.2 || ^24.15.0 || >=26` が必要です。

```bash
git clone https://github.com/youkiti/sr-data-extraction-plugin
cd sr-data-extraction-plugin
npm install
cp .env.example .env   # WEBAUTH_CLIENT_ID（Web アプリケーション型）を設定（dev ビルドだけなら空でも可・ログインは不可）
npm run dev            # dist/ に開発ビルドを生成
```

`chrome://extensions` → デベロッパーモード → 「パッケージ化されていない拡張機能を読み込む」で `dist/` を選択します。

### npm スクリプト

| コマンド | 内容 |
|---|---|
| `npm run cli -- <コマンド>` | [本人用 CLI](tools/cli/README.md) でプロジェクトを作成、PDF を追加、件数を確認 |
| `npm run dev` / `npm run watch` | 開発ビルド（`dist/`）/ 監視ビルド |
| `npm run build` | 本番ビルド |
| `npm run typecheck` | TypeScript 型検査 |
| `npm run lint` / `npm run lint:css` | ESLint / stylelint |
| `npm test` | jest（`src/` の行・分岐カバレッジ 100% を強制） |
| `npm run test:e2e` | Playwright E2E（`dist/` を静的配信 + chrome スタブ。詳細: [docs/test-strategy.md](docs/test-strategy.md)） |
| `npm run build:demo` | 録画用のデモビルド（架空論文 3 本のモックデータで取り込み〜ダッシュボード〜エクスポートを再現） |
| `npm run release` | 前提チェック → version バンプ → 本番ビルド → zip 化・検証 → 版タグの作成・push → GitHub Release 作成までを一括実行（`tools/release/release.ps1`。PowerShell〔pwsh〕が必要） |
| `npm run pack:release` | 既存ビルドの zip 化・検証のみ（`tools/release/pack.ps1`） |
| `npm run manual:check` | 実機通し確認の Selenium 半自動ハーネス（詳細: [docs/manual-testing.md](docs/manual-testing.md)） |
| `npm run video:*`（`video:setup` / `video:fixtures` / `video:record` / `video:tts` / `video:assemble`） | 操作解説動画の制作パイプライン（詳細: [video/README.md](video/README.md)） |

E2E はローカルの chromium を使います。`npx playwright install chromium` するか、既存バイナリを `PLAYWRIGHT_CHROMIUM_PATH=/path/to/chrome npm run test:e2e` で指定してください。

## ドキュメント

| ドキュメント | 内容 |
|---|---|
| [docs/requirements.md](docs/requirements.md) | 要件定義書（データ設計・機能要件・quote アンカリング方式） |
| [docs/ui-flow.md](docs/ui-flow.md) | 画面遷移図 |
| [docs/architecture.md](docs/architecture.md) | ディレクトリ構造・ビルド・テスト方針 |
| [docs/ui-states.md](docs/ui-states.md) | UI 状態マトリクス（target spec + drift 注記） |
| [docs/test-strategy.md](docs/test-strategy.md) | テスト戦略（jest 100% + Playwright、PDF fixture 運用、CI 計画） |
| [docs/remaining-work-plan.md](docs/remaining-work-plan.md) | 残作業・実機テスト要否一覧 |
| [docs/maintenance-policy.md](docs/maintenance-policy.md) | 保守期の基準（新機能・リリース頻度・プロンプトと既定モデルの変更条件） |
| [docs/manual-testing.md](docs/manual-testing.md) | 実機通し確認のシナリオと結果記録 |
| [hosted/README.md](hosted/README.md) | 公開ページ（GitHub Pages）のデプロイ手順 |
| [experiments/anchor-spike/REPORT.md](experiments/anchor-spike/REPORT.md) | quote アンカリングの技術スパイク結果（anchor 成功率 96.2%） |

## 引用方法

本ツールを使った研究では、次の論文を引用してください。

> Kataoka Y, So R, Watanabe J, Ishida K, Banno M, Takayama T, Tsujimoto Y, Sato T, Dohi E, Furukawa TA. SR Data Extraction Plugin: A Browser-Based Tool for AI-Assisted Data Extraction with Source Highlighting and Human Verification in Systematic Reviews. arXiv. 2026. doi:[10.48550/arXiv.2612.27714](https://doi.org/10.48550/arXiv.2612.27714)

GitHub のリポジトリ画面にある「Cite this repository」から、この論文の引用形式（APA・BibTeX）をコピーできます。あわせて、利用した版を記載してください。版は `chrome://extensions` で確認できます。ソフトウェアそのものの著者・版の情報は [CITATION.cff](CITATION.cff) にあります。

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.24488766.svg)](https://doi.org/10.5281/zenodo.24488766)

Zenodo の DOI は [10.5281/zenodo.24488766](https://doi.org/10.5281/zenodo.24488766) です。この DOI は全版に共通で、最新の版を指します。特定の版を引用するときは、Zenodo のレコードの「Versions」から、その版の DOI を使用してください（例: v0.36.2 は [10.5281/zenodo.24488767](https://doi.org/10.5281/zenodo.24488767)）。

## ライセンス・資金

- ライセンス: [MIT](LICENSE)
- 本ツールの開発は JSPS 科研費 **25K13585** の助成を受けています（This work was supported by JSPS KAKENHI Grant Number 25K13585）
- 利益相反: 開発者は、本ツールが接続する AI 事業者（Google・Anthropic・OpenAI・OpenRouter・Microsoft 等）から金銭その他の利益を受けていません
