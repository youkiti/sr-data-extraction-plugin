# Cochrane 数値抽出ベンチマーク

issue #356 の評価 A（結果は [REPORT.md](REPORT.md)）。[評価計画 §3–§5・§7–§9](../../docs/evaluation-plan.md) に従い、本番のプロンプト生成、応答検証、引用照合、プロバイダ、料金計算を直接利用する。対象は二値・連続の群ごとの数値。上流リポジトリは読み取り専用で、XML は入力しない。

## 実行順序

このフォルダで実行する。Node・依存パッケージは導入済みのものを使う。

1. `COCHRANE_BENCH_ROOT` に Cochrane-bench のルートの絶対パスを指定する。
2. `npm run extract-text` で PDF の文字層を抽出する。
3. `BENCH_DRY_RUN=1` を設定して `npm run run`。キー不要・書き込みなしで全依頼を組み立て、対象・除外・予定・スキップ件数、項目数、文書数、user プロンプト文字数だけを確認する。
4. dry run を解除し、`BENCH_STUDIES` に 3〜5 研究キーをカンマ区切りで指定して疎通確認する。`BENCH_RUN_LABEL=smoke` など本走と別のラベルを使う。実費と処理完了だけを確認し、この段階では採点しない。
5. 研究の限定を解除し、新しい本走ラベルと明示的な費用上限を設定して `npm run run`。同じ設定で再実行すると未確定 run だけを実行する。
6. cc-by-nc の裁定終了後、下記の再チェックを終えて `npm run lock-gold`。表示された全桁ハッシュを REPORT に記録する。
7. `npm run score`。lock のハッシュ、入力 manifest、全ラベル、全 run の存在を確認してから採点する。

上流 abd2102 での参考値（コードは固定件数を仮定せず毎回数える）: cc-by は 2 レビュー・42 研究・223 項目・1,050 値、cc-by-nc は 15 レビュー・102 研究・924 項目・4,374 値。各 tier で 3 研究に PDF パスがない。640 項目の両群ラベルが空で比較名には群が書かれている。PDF の欠落・空の文字層による除外後の件数を実行時に出力する。

task gold が trim 後に空の値は参照行の検索・整合性検査・採点から除き、全値が空の項目は依頼からも除いて残りを o1 から採番する。項目が残らない研究は `no_gold` で除外し、空 gold の項目・値数を tier 別に表示・保存する（文字層抽出では PDF パスなしを `no_pdf_path`、読み込み・解析エラーを `failed` として分ける）。

## 環境変数

| 名前 | 内容 |
|---|---|
| `COCHRANE_BENCH_ROOT` | 必須。上流ルートの絶対パス |
| `BENCH_MODELS` | モデル ID の部分集合で限定できる。既定は次の 3 モデル（gemini-3.8-flash、claude-sonnet-5-5、claude-haiku-5-5）。`optIn` のモデル（gemini-4-hydrogen、qwen4-35b-a3b、mistral5-nano）は明示したときだけ |
| `BENCH_CODEX_EFFORT` | codex 選択時は dry run でも必須。low / medium / high。既定値なし |
| `BENCH_CODEX_CONCURRENCY` | codex の並列数。1〜4 の整数、既定 1 |
| `BENCH_API_CONCURRENCY` | API のモデル（鍵を持つもの）の鍵ごとの worker の数。1〜4 の整数、既定 1。同じ鍵の worker は研究を 1 つずつ取り合い、小分けの依頼は研究を取った worker が順に流す。台帳と費用の見張りは全 worker で共有。評価計画 §7.2 により、Gemini・Anthropic の本走は 1 のまま流す。2 以上では各 worker が完了した依頼の費用だけを見て次を送るので、停止の閾値を最大で（worker の数 − 1）依頼分超えうる |
| `BENCH_CODEX_TIMEOUT_MS` | codex の時間上限（ミリ秒）。正の整数、既定 1800000（30 分） |
| `BENCH_CODEX_JS` | codex.js のパス。指定時は Node 経由で起動。未指定の Windows は APPDATA 配下の npm の導入先、他の OS は PATH の codex |
| `BENCH_TIERS` | cc-by / cc-by-nc の部分集合。既定は両方 |
| `BENCH_STUDIES` | `cc-by/REV1/S1` 形式の研究キーの部分集合 |
| `BENCH_RUN_LABEL` | 出力の版。既定 a-v1。英数字・_・- のみ |
| `BENCH_OUTCOMES_PER_REQUEST` | 正の整数 K で outcome を最大 K 件ずつ送る。両方の上限が未指定・空なら従来の 1 研究 1 依頼 |
| `BENCH_FIELDS_PER_REQUEST` | 正の整数 N で依頼の欄数に上限を設ける。項目数の上限と併用不可 |
| `BENCH_REASK` | 分割時に `1` で不備のある欄を 1 回だけ聞き直す。既定は無効 |
| `BENCH_CANDIDATES` | 分割時に `1` で時点ごとの候補と引用を求める。既定は無効 |
| `BENCH_POLICY_LABEL` | 規則作成時に必須の保存名。英数字・_・- のみ |
| `BENCH_SCORE_POLICY` | 採点に使う規則の保存名。未指定なら選択しない |
| `BENCH_SCORE_STAGE` | `before-reask` で聞き直し前を採点する。未指定なら最終結果を採点 |
| `BENCH_DRY_RUN` | 1 なら API 呼び出し・ファイル書き込みなし |
| `BENCH_COST_LIMIT_USD` | 実行時に必須の正数。既定値なし |
| `BENCH_COST_PAUSE_USD` | 正かつ上限以下。既定は上限 × 0.875 |
| `BENCH_OTHER_SPEND_USD` | 0 以上の数値、既定 0。評価 B と、同じ予算から使ったその他の費用 |
| `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` | 本走に必要。環境変数、当フォルダ `.env`、リポジトリ `.env` の順で優先 |
| `QWEN4_API_KEY` | qwen4-35b-a3b を選ぶときに必要。環境変数か `.env` で渡す。値はログに出さない |
| `MISTRAL5_API_KEY` | mistral5-nano を選ぶときに必要。環境変数か `.env` で渡す。値はログに出さない |

未対応の部分集合は拒否する。キーはログに出さない。評価 B と同じキーを使う実行や拡張の利用を重ねない（キーごとの並列制約は当プロセス内で保証する）。入力 manifest は対象集合も固定するため、部分集合を変えるときも新しいラベルを使う。

## 渡した文書に基づく再チェック

利用可能な PDF または文字層がなく文書を一部省いた研究では、上流が reported / derivable で、同じラベルを付けた読み手の根拠文書が一つも依頼に含まれない値を再判定する。全資料を渡す研究は対象外。`npm run recheck-list` が解析名・比較・群・subgroup・清掃済み脚注・gold と文書 ID を `outputs/recheck-needed.jsonl` に書く。拡張の出力を見ない読み手が、渡した文書だけを読み、`outputs/recheck-labels.jsonl` に `{ "rowId": "行 ID", "field": "フィールド", "label": "not_in_documents" }` 形式で記録する。label は reported / derivable / different_value / not_in_documents。必要なラベルが揃うまで lock-gold と score は拒否し、確定時にはファイルの sha256 も固定する。run は再チェック前にも実行できる。

`BENCH_STUDIES` で採点対象を絞っても、ラベルの検証は選択 tier の全研究で行い、選択研究の値だけに適用する。再チェック完了の確認は選択研究だけが対象で、ラベルファイルの sha256 は研究の絞り込みに依存しない。

2 人の独立の読み手（Opus と gpt-6-astra）に、拡張の出力を見せずに下読みさせる。`npm run recheck-readers -- freeze` で入力を固定し、読み手が `outputs/recheck-readers/responses/<名前>/<タスク ID>.json` に応答を書く。`ingest --reader <名前>` を各読み手に実行し、`summarize --reader-a <名前> --reader-b <名前>` で合議する。本人が `owner-queue.json` の値を判定し、`labels --adjudications <file>` で全値のラベルを書き出す（各コマンドは `npm run recheck-readers --` に続ける）。本人の判定は `{ rowId, field, label, note? }` の JSON 配列または JSONL とし、Artifact の `{key, value}` 形式も受け付ける。全コマンドで `--outputs <dir>` を指定できる。上流と異なり reported と derivable の割れと single_valid は自動で採らず、引用に数がなく reported から derivable に読み替えた判定も、両者の照合後ラベルが一致していても本人に回す。図は使わない。

## 変換と採点の確定事項

- **ハーネス設計**: 必要な upstream field の和集合を固定順の float / outcome_result フィールドにする。項目順に o1, o2, … を採番し、解析名と subgroup を outcomeLabel に、比較・両群・outcome・型・HTML 清掃済み脚注を description にする。review_context を protocolContext にする。gold・参照ラベル・provenance は渡さない。
- **本人決定 2026-11-24**: 群名は group_label → intervention → 比較で最初／二番目に書かれた介入、の順で補う。
- **本人決定 2026-11-24**: 同一 outcome と field の候補で異なる値が複数あれば multiple_values。一つが gold と一致しても不一致。arm・time は採点に使わない。同じ数値の表記差は重複扱い。
- **本人決定 2026-11-24**: 再試行は 429、5xx、通信／timeout、output_limit。プロバイダの retryable も尊重する。最大 4 試行、待機は 15/45/90 秒と Retry-After の大きい方、上限 120 秒。形式不正は再試行しない。spend cap・認証失敗では run と台帳を追加せず全体停止。
- **本人決定 2026-11-24**: 誤り分類に 0（run 失敗）を加え、1 を not_reported と not_returned に分ける。2（反対群）→3（同研究の別項目・同群・同じ値の種類）→4（その他）と優先。multiple_values は 4 の独立内訳。
- **ハーネス設計**: figureOnly は reported の値について、reported と判定した読み手が一人以上いて全員 source=figure なら true、text が一人でもいれば false。該当読み手なし・非 reported は null。
- **ハーネス設計**: レビューを reviewId 順、研究を研究キー順にし、mulberry32(20261122) でレビュー、その中の研究を復元抽出する。2,000 回で全モデルに同じ抽出を使う。reported 分母ゼロのレビュー抽出は平均から除き回数を記録し、全レビューがゼロの反復も記録する。95% 区間は type 7 分位数。対応差は、選んだモデルのうち定義順で最初のもの（既定では gemini-3.8-flash。各差の `base` に基準のモデルを残す）を基準に、2番目以降の各モデル − 最初を同じ再抽出の中で求める（`differences`。`difference` は従来どおり 2番目 − 最初）。
- **ハーネス設計**: 監視費用はキャッシュ割引なしの定価で、claude-haiku-5-5 は常に高い長文脈単価（100万トークンあたり入力 0.50 / 出力 2.50 USD）で数える。定価の指標はリクエストごとに単価を選ぶ（入力 100,000 トークン以下は入力 0.10 / 出力 0.50 USD、超過は入力 0.50 / 出力 2.50 USD。いずれも100万トークンあたり）。報告費用は本番の日時・トークン数別単価（Gemini の期間割引と Haiku 5.5 の長文脈単価を含む）と Sonnet 補助単価。tokensOut は思考込みで追加加算しない。失敗は usage 実測を優先、出力打ち切りで usage がなければ入力文字数÷4 の切り上げと出力 65,536、それ以外は入力だけ見積もる。全試行を台帳へ先に書き、採点時の研究費用は再試行・中断前の試行も合算する。

成功応答でも入力トークン数が null なら文字数÷4 を切り上げ、費用基準を `estimated_input_tokens` とする。run の費用欄は最後の試行分で、`attemptsGuardCostUsd` は今回の実行内の全試行分（過去の中断分を除く）；累計監視費用が停止値に達すると理由と再開方法を stderr に一度表示して終了コード 1 で停止する。計画の 80 USD は疎通・本走・評価 B の共通予算で、全 `outputs/runs-*/_ledger.jsonl` の監視費用と `BENCH_OTHER_SPEND_USD` を合算し、開始時にラベル別とその他の内訳を表示する。再開後も run ごとの台帳行数から次の試行番号を復元し、4 試行済みなら追加依頼せず失敗を確定する。

主指標は reported のレビュー単位感度の単純平均。ゼロ reported レビューを列挙する。副指標は micro、誤値、二種類の無回答、本文なしへの回答、正確度、derivable 一致、全 gold 一致、引用照合、費用、応答時間、失敗割合。different_value は件数のみとし、ラベルを使わない全 gold 一致と全候補の引用照合には含む。層別も同じ主定義と micro・件数を出す。

正確度で本文なしの正答に数えるのは明示的な not_reported のみ。not_returned は別件数にする。応答時間は台帳の全試行の依頼単位と、従来の応答が得られた run 単位を明示的な別名で保存する。台帳には HTTP status と失敗分類も記録し、集計に分類別試行数・再試行数を含める。再チェック済み件数とラベル遷移は tier 別に、relabelled は層別にも保存する。

本番の planner は、このスキーマの全 8 フィールド（すべて outcome_result）を予算超過でも一つのバッチにまとめる。既定の 1 研究 1 依頼は本番と同じ。temperature・応答スキーマは本番を使い、出力上限や reasoning effort を上書きしない。入力は文字層だけなので図にだけある値の抽出には限界がある。

## outcome の分割送信（計画外の感度解析）

`BENCH_OUTCOMES_PER_REQUEST=K` で、研究内の項目順を保って最大 K outcome ずつ順番に送信する。本番の分割方法を再現する設定ではなく、計画外の感度解析である。outcome ID は研究全体の o1, o2, … を維持し、各依頼にはその outcome に必要なフィールドの和集合を渡す。dry run は予定する依頼の総数を `requests: N` として表示する。

各 chunk の確定結果を `outputs/runs-<label>/_chunks/<runId>.c<chunk>.json` に保存する。chunk は 0 始まりで、再開時は保存済みを再利用し、残りだけ送る。試行番号と最大 4 回の上限は chunk ごとに数える。研究の run JSON があれば従来どおりスキップする。
chunk ファイルは同じディレクトリの一時ファイルから原子的に保存し、読み取り時に JSON または必須の形式が不正なら `_corrupt-*.bak` に退避して台帳から再開する。

全 chunk の確定後、成功 chunk の項目と全 chunk の rejected を研究単位に連結し、試行数・時間・トークン数・費用を合算する。cachedTokensIn と thoughtsTokens は一つでも null なら集約値も null とする。初回の chunk が一つでも失敗したら研究全体を run 失敗として採点する。研究の run に `requests` と chunk ごとの要約 `chunks` を残し、rawText は null とする。`outOfChunkItems` は、返された outcome_result のうち、その chunk に依頼した outcome ID の外にある項目数である。これらの項目は除かず保持する。台帳と chunk の `finishReason` は、応答取得時に completed、失敗時にプロバイダの failureKind または既存の失敗分類を記録する。

2026-12-09 の探索（評価計画 §15）では、K=2、版数 18、`gemini-3.8-flash` と `gemini-4-hydrogen` で、主評価の値が 44 以上の 30 研究に絞って流す。`gemini-4-hydrogen` は `BENCH_MODELS` で明示したときだけ選ばれ、既定の選択は変わらない。単価（入力 1.50・出力 7.50 USD/100 万トークン）は本番の単価表に無いので、監視と報告ともハーネスの値を使う。

全件で流した一括の run（§14 の `a-v18r1〜r3-20261209`）は入力 manifest が 138 研究で固定されているので、`BENCH_STUDIES` では採点できない。`BENCH_SCORE_SUBSET=<研究キーをカンマ区切りで書いたファイル>` と `BENCH_SCORE_SUBSET_NAME=<名前>` を付けて `npm run score` すると、全件で入力と gold を検査した後で研究と値を絞って採点し、`outputs/scores-<label>-sub-<名前>/` に保存する（既存の `scores-<label>/` は上書きしない）。

K と各 chunk の依頼内容を入力ハッシュに含める。K を変えるとき、および分割の有無を切り替えるときは新しい `BENCH_RUN_LABEL` が必要。未指定時の依頼内容とハッシュは従来のままである。

`qwen4-35b-a3b`（DGX Spark の本番のローカル LLM、vLLM の OpenAI 互換の窓口 `http://127.0.0.1:8602/v1/chat/completions`、ループバック固定）も `BENCH_MODELS` で明示したときだけ選ばれる。鍵は `QWEN4_API_KEY` を環境変数で渡し Bearer で送る。
1 要求の時間切れは 60 分（クラウドの API モデルは 10 分のまま）。temperature・reasoning_effort・max_tokens は送らない。費用は監視・定価・報告とも 0 で、`BENCH_COST_LIMIT_USD` は今までどおり必須。
Qwen の要求は組み込みの fetch ではなく `node:http` で送り、ヘッダー待ちの上限は 60 分の時間切れだけで、リダイレクトは追わない。環境変数のプロキシは使わない（専用の接続）。60 分の時間切れは台帳で `timeout` に分類する。
窓口はほかの処理も使うので、既定では依頼は鍵ごとに 1 本ずつ順に流れる（同時数 1）。`BENCH_API_CONCURRENCY` を 2 以上にすると Qwen にも同時に送る。

`mistral5-nano`（Mistral 5 Nano）も `BENCH_MODELS` で明示して選ぶ。`qwen4-35b-a3b` と窓口は同じで、送らない設定、費用（0）、時間切れ（60 分）も同じ。窓口に載っているモデルは片方だけで、同じコマンドで両方を選ぶと鍵の環境変数が別なので同時の依頼数の上限が `BENCH_API_CONCURRENCY` の 2 倍になる。実行時は載っているモデルを 1 つずつ選ぶ。

### 欄数による分割と聞き直し（評価計画 §16）

`BENCH_FIELDS_PER_REQUEST=12` のように指定すると、項目順に、フィールドの和集合の大きさ × 項目数が上限以下の間は同じ依頼にまとめる。次の項目で超える場合は新しい依頼に移り、単独で超える項目はそのまま 1 件で送る。研究内の outcome ID は変えない。

どちらの分割でも `BENCH_REASK=1` を追加できる。欄は outcome と fieldId の組で、各項目自身の fields だけを判定する。

| 初回の状態 | 扱い |
|---|---|
| 未返却、または検証ですべて破棄 | 聞き直す（missing） |
| すべて空で、明示の報告なしもない | 聞き直す（missing） |
| 値のある要素の一つ以上で forcedLowReasons が空でない、または anchorStatus が failed | 聞き直す（unsupported） |
| 値があり、上の不備がない（複数値を含む） | 保持 |
| 明示の報告なしだけ | 保持 |
| 初回の依頼が format_error または request_failed | 聞き直さず研究は失敗 |

初回の依頼ごとに最大 1 件、対象の outcome と対象フィールドの和集合を通常の文面で送る。前の答えや正解は渡さない。dry run は追加件数の上限も表示する。初回の依頼数を M とすると、元の chunk 番号に M を足した番号で保存・再開する。台帳の chunkCount は番号の枠数（2M）で、実際の総依頼数は研究の run の requests に残す。

対象欄に値または明示の報告なしが返れば、その欄の初回の全候補を差し替える。対象外の回答は捨て、使える回答がない欄は初回を保つ。値と「報告なし」を同時に返した矛盾した回答は使わない。初回の依頼が 1 つでも失敗した研究は聞き直さない。再開時に保存済みの聞き直しの対象欄が現在と違えば、エラーで止める。聞き直しの失敗は試行・費用・chunks に残し、研究の成否は初回だけで決める。run の `items` は最終結果で、聞き直し有効時だけ `itemsBeforeReask`（初回結果）、`reask`（初回件数 firstRequests、追加件数 requests、追加の失敗件数 failedRequests、理由別の対象欄数 targetCells、差し替え欄数 replacedCells）、各 chunk 要約の thoughtsTokens を保存する。

上限や聞き直しの有無を変えるときは新しい `BENCH_RUN_LABEL` を使う。入力ハッシュには上限と初回の依頼内容を含め、聞き直し有効時は応答で変わる追加依頼の代わりに `reask: { version: 1 }` を加える。

実行時と同じ分割・聞き直し設定で `npm run score` を実行する。`BENCH_SCORE_STAGE=before-reask npm run score` では初回結果と初回分だけの費用・トークン・時間を集計する。初回結果がない run はエラーになる。出力先の末尾に `-before-reask` を付け、summary の inputs.stage に `before-reask` を記録する。`BENCH_SCORE_SUBSET` 併用時は `scores-<label>-sub-<名前>-before-reask/` に保存する。

### 時点ごとの候補と規則による選択（評価計画 §17、計画外の探索）

介入終了時は `time:end_of_intervention` とし、開始からの期間が分かれば `time:end_of_intervention_12w` のように追記する。終了後の追跡は終了からの期間で `time:follow_up_6mo` と書く。`end_of_intervention` 規則は日数を問わず終了時の候補だけを選び、該当なしや値の食い違いがあれば元の候補を残す。日数で選ぶ規則では、期間のない終了時を 0 日とみなさず、時点を日数に直せなければ元の候補を残す。

`BENCH_POLICY_LABEL=timing BENCH_DRY_RUN=1 npm run policy` で対象件数を確認する。レビューを絞る場合は `BENCH_POLICY_REVIEWS` に reviewId をコンマ区切りで指定する。実行時は dry run を外し、費用の上限と停止線を設定する。レビューごとに時点の規則・転帰の定義・項目名だけを送り、結果と費用台帳を `outputs/policy-timing/` に保存する。停止線はこの台帳の累計に適用する。抽出と予算を共有する場合は、規則作成の費用を抽出時の `BENCH_OTHER_SPEND_USD` に含める。

まず保存済みの抽出と同じ設定で `BENCH_SCORE_POLICY=timing npm run score` を実行する。候補も取り直す場合は新しい run 名を使い、分割設定に `BENCH_CANDIDATES=1` を加えて抽出と採点を行う。食い違う値がある欄だけを選択対象とし、規則が none、群が複数、または範囲外も含めて同じ時点表記の値が食い違う場合は候補を残す。日数で選ぶときは、介入終了からの期間とそれ以外の時点が混ざる場合も残す。部分集合・聞き直し前の指定も併用できる。出力先の末尾は `-policy-timing` になり、`selection` に欄ごとの結果と集計を記録する。

### 事前の採用規則（評価計画 §18、計画外の探索）

レビューの図から正解を読み、規則なし（A）・方法の節から決めた規則（B）・練習の後に直した規則（C）で抽出を比べる。入力・正解・規則・応答はすべて `BENCH_RULES_ROOT`（絶対パス）の下に置き、git に入れない。

| 順 | コマンド | 内容 |
|---|---|---|
| 1 | `npm run forest-plots -- --pdf-dir <PDF> --out <plots>` | フォレストプロットの群ごとの数値を文字の位置から読み、効果量を計算し直して照合する |
| 2 | `npm run rules-select -- allocate --candidates <json> --plots <plots>`、`npm run rules-select -- tasks … --contexts <json>` | 練習用と採点用の割り付け、項目と正解の作成 |
| 3 | `npm run rules-lock -- add --step <名前> <相対パス…>`、`npm run rules-lock -- verify` | 固定した時刻とハッシュを `locks.jsonl` に追記し、照合する |
| 4 | `npm run rules-finalize -- --answers <json> --questions <json> --out <rules.json>` | 確定用の画面で保存した答えを、確定した規則（`status: final`）に変換する。出力は 3 の `rules-final` で固定する |
| 5 | `npm run rules-run` | 3 条件を混ぜて並列に抽出する |
| 6 | `npm run rules-score -- --plot-rate <率> --median-minutes <分>` | 主・副指標、反復ごとの一致率、2 段の再抽出による区間、2 段目へ進む条件の判定 |

規則の答えは 11 問とも、決まった選択肢のほかに `as_planned`（方法の節のとおり）を選べる。英語の `detail` が必須で、依頼文にはその文がそのまま入る。分母の問い（`denominator`）でも、配列でなく `choice: "as_planned"` と書く。

`rules-finalize` の入力と動き:

- `--answers` は画面の保存先の書き出しで、`{"answers": [{"id", "data"}…], "locks": [{"id", "data"}…]}` の形。全件を書き出す（読んだ件数が表示されるので、画面の「保存 N 件」と照らす）
- `--questions` は画面の `<script id="data">` の JSON。答えを保存したときと同じ版を使う
- 保存された答えだけを使い、Claude の案では埋めない。C は、保存が無ければ B の答えを引き継ぐ。C で変える案があった項目に C の保存が無い、必要な答えか固定（locks）が無い、保存と問いが食い違う、同じアウトカムと問いの例外が 2 つあるなどの誤りが 1 件でもあれば、全件を表示して何も書かない。既存のファイルは上書きしない
- 画面で出していない問いは未指定にする。残っている保存は使わず `ignored` に、C で外れた例外は `dropped` に表示する
- レビューごとの確定にかかった分数と中央値を表示する。中央値を `rules-score` の `--median-minutes` に渡す

`rules-run` は `BENCH_MODELS`（本走は `openrouter/qwen4-35b-a3b`）・`BENCH_FIELDS_PER_REQUEST=12`・`BENCH_REASK=1` を必ず指定する。ほかの指定は次のとおり。

- `BENCH_COST_LIMIT_USD`: 費用の上限。`BENCH_RULES_ROOT/runs/` の全 run の累計と `BENCH_OTHER_SPEND_USD` に、送信中の依頼の見積もりも足して監視する。達すると新しい依頼を送らない
- `BENCH_API_CONCURRENCY`: 同時の依頼数（既定 16、最大 32）。混雑のエラーで半分に落とし、続けて成功すれば戻す
- `BENCH_RULES_ROLE=practice`: 練習用の研究だけを流す。下書きの規則（`status: draft`）で B・C を流せるのは練習用だけ
- `BENCH_CONDITIONS`・`BENCH_RULES_REPEATS`（既定 3）・`BENCH_STUDIES`・`BENCH_RULES_FILE`: 条件、反復、研究、規則ファイルの指定
- `BENCH_PROVIDER_SLUG`: 提供元。1 社に固定し、応答の提供元が違えば止まる。Qwen4 の既定は、圧縮していない 16 ビットの重みを配信する `coreweave`（bf16）。ほかに 8 ビット（fp8）の `venice`・`pearl-research`・`modal` を選べる。`BENCH_MODELS=openrouter/deepseek-v4.1-flash` では `morph` か `deepinfra` を必ず指定する
- `BENCH_DRY_RUN=1`: 送信せずに件数と費用を見積もる。出力トークンの仮定は `BENCH_EST_OUTPUT_TOKENS`、入力の倍率は `BENCH_EST_INPUT_FACTOR`

応答は依頼ごとに保存し、同じコマンドで未完了の分だけ再開する。ハーネスのコミットか入力が変わったら新しい `BENCH_RUN_LABEL` を使う。`rules-score` は `BENCH_RUN_LABEL` の結果を読み、割り付け（`allocation`）・正解（`gold`）・確定した規則（`rules-final`）の固定の記録が今の内容と一致しなければ止まる。

## 保存と公開

`outputs/textlayer/` は PDF ハッシュ付き文字層、`outputs/runs-<label>/` は `_inputs.json`・`_ledger.jsonl` と run JSON、`outputs/gold-lock.json` は gold 固定情報、`outputs/scores-<label>/` は summary.json と values.jsonl。これらと `.env` は git 対象外。破損 run は退避、確定した失敗は永久にスキップ、版数違い・入力ハッシュ違いでは新しいラベルが必要。

`_inputs.json` は空 gold の件数も保存し、`summary.json` の `inputs` は採点日時、ハーネス commit、プロンプト版数、run ラベル、モデル・tier、gold lock 全体、tier 別のレビュー・研究・項目・値・ラベル別値数、理由別除外数と空 gold 件数を記録する。実行・採点の開始時にもハーネス commit とプロンプト版数を表示する。

入力 manifest は全予定 run の messages・chatOptions の sha256 と既存のファイルハッシュを含む。両 tier の task gold と cc-by の final は既定接頭辞も検証し、全桁を保存する。裁定中の cc-by-nc final は manifest に含めない。既存 run または台帳がある場合、manifest 欠落では実行を拒否する。採点には manifest・台帳が必須で、台帳行のない run も拒否する。

公開対象はコード・マニフェスト・この手順・後日の REPORT の集計値。本文、gold の複製、依頼、応答、引用原文は公開しない。values.jsonl は引用・raw response を含まないが、公開は上流 gold の公開範囲に従い、tier 別ライセンス・別レコードで扱う。未公開 gold 部分の値別採点は保留する（計画 §9）。

## ローカル検証

`npm run typecheck` と `npm test` は上流データ・ネットワーク不要。合成入力で結合、変換、再試行、費用、台帳、再開、採点、ブートストラップ、公開安全性を確認する。dry run は実データの文字層キャッシュを用意してから行う。

## codex 経路（gpt-6.2-sol、計画外の追加解析）

事前登録に無い追加解析として、片岡本人が 2026-11-26 に依頼した。既定の選択は従来の 3 モデルのままで、`BENCH_MODELS=gpt-6.2-sol` と明示したときに codex CLI を使う。`BENCH_CODEX_EFFORT=low` または `medium` を指定し、それぞれ別の `BENCH_RUN_LABEL` で比較する（high も指定可能）。同じラベルで effort を変えると入力ハッシュの検査で停止する。codex はログイン済みの動作確認済み版を用意する。0.162.1 はシェル準備処理の不具合のため拒否する。

`BENCH_CODEX_CONCURRENCY` は既定 1、最大 4。`BENCH_CODEX_TIMEOUT_MS` は既定 30 分で、超過時はプロセスを終了して既存の再試行処理へ渡す。`BENCH_CODEX_JS` で起動する codex.js を指定できる。実行対象の codex 依頼があるときだけ、試行前に一度、版と `codex login status` の ChatGPT ログインを検査する。検査失敗時は run・台帳を追加せず停止する。dry run では検査しない。起動環境から `CODEX_API_KEY` と `OPENAI_API_KEY` を除き、サブスクリプション認証に限定する。使用量の上限と認証失敗では台帳に追加せず全体を停止し、同じコマンドで再開できる。一時的な 429・rate limit は既存の待機付き再試行を使う。費用の見張りの `BENCH_COST_LIMIT_USD` は引き続き必須。

`npm run pick-pilot` は、評価集合からレビューを非復元に 10 件選び、各レビューから 1 研究を選ぶ。レビューは reviewId 順、研究は studyKey 順に並べ、mulberry32 を使う。既定の種は 20261126。`npm run pick-pilot -- --seed 20261126 --n 10` で変更できる。`BENCH_TIERS` は有効、`BENCH_STUDIES` は無視する。標準出力の最初の行を `BENCH_STUDIES` に貼り付けられ、内訳と抽出方法は `outputs/pilot-seed<seed>-n<n>.json` にも保存する。

本番との差:

- codex の固定の上乗せがある。道具を切った状態の短い依頼で入力 6,347 トークンを実測した。本番の API 呼び出しには無い。
- システムプロンプトは `model_instructions_file` で codex 自身の指示文と置き換える。user 本文は標準入力で渡す。依頼ごとに空の一時作業フォルダを使い、画像閲覧（`view_image`）を含む道具・アプリ・プラグイン等を無効化する。
- 応答スキーマは根を object の `items` に包み、受け取り後に剥がして本番と同じ応答検証へ渡す。
- temperature は codex では渡せないので送らない。本番は `EXTRACT_DATA_TEMPERATURE` を使う。
- 出力上限は本番と同じく上書きしない。
- reasoning effort は既存の 3 モデルと違い明示的に指定する。low と medium の比較のためである。
- 費用はサブスクリプション経由で算出できず、トークン数だけを記録する。監視単価は 0、採点の費用 2 欄は null とし、`costNote: subscription_not_computable` を付ける。全経路で台帳の `measured`・`measured_failure` の試行だけの入出力トークン数を研究あたりで集計し、推定試行数は `tokensUnmeasuredAttempts` に分ける。取得できた run の思考トークン数も平均する。

終了コード 0・時間切れなし・失敗ターンなし・最後のターン終了イベントが `turn.completed`・最終メッセージが空でない場合に成功とする。回復した途中の error イベント数は `sentSettings.codexRecoveredErrors` に保存する。

## 探索的解析（査読対応、2026-12-01）

保存済みの run と採点結果だけから、図由来値の本文・和差による説明可能性、設定選択に使った pilot 10研究を除いた感度と対応差、未返却値と出力上限・棄却・脚注、誤値（4_other）の細分類を集計する。API 呼び出しは行わず、既存の採点定義を再利用する。解析に先立ち、3モデルの primary・micro・誤り内訳・ブートストラップ区間が保存済み summary と一致することを確認し、不一致なら終了コード1で停止する。

```bash
npm run analyses -- --source upstream
npm run analyses -- --source scores
```

既定の `upstream` は `COCHRANE_BENCH_ROOT`、文字層、gold lock、再裁定ラベルを必要とし、入力ハッシュとプロンプト版数を検証する。`BENCH_STUDIES` は設定できない。`scores` は上流データなしで values.jsonl の順序から項目番号を復元し、run の利用可能な候補と保存状態を照合する。不一致は件数を JSON に残して停止する。このモードの解析1・解析4・解析3の脚注集計は `status: needs_upstream` となる。

入力の既定ラベルは `--main-label a-v1-20261125`、`--sol-label sol-med-v1-20261126`、`--smoke-label smoke`。pilot は `--pilot outputs/pilot-seed20261126-n10.json` で変更できる。出力は既定で `outputs/analyses-20261201/analyses.json` と `analyses.md`（`--out <dir>` で変更）。相対パスはハーネスのフォルダを基準とする。JSON は全集計と本文の文脈標本を含むため、従来の outputs と同じく git に含めない。Markdown は解析ごとの要約表と誤値細分類の優先規則を含む。

## プロンプト版数の比較

版数 17 の run は `06a78a01` の checkout で採点する。比較に必要な採点出力はその `values.jsonl` だけであり、現在の版数の採点コードで旧 run を採点し直さない。各側のプロンプト版数（17 / 18）と、両側を通じた絶対 run パスの重複を検査する。3 回未満の入力もスモーク確認用に受け付け、警告を出す。保存状態と run の構造的な回答状態を照合し、summary があればラベル・版数も検証する。`values.jsonl` に gold がないため、一意な回答の match / wrong_value は保存状態を引き継ぐ。計算値は値数とラベル×状態を残し、再計算一致・全入力照合の分母は導出 ID ごとのレコード数とする。直接記載候補は導出集計に含めず、ID 欠落の導出候補は各項目を別レコードとする。

`docs/evaluation-plan.md` §14 の反復平均と対応差の区間・後退判定を、保存済みの採点値、run、台帳から求める。各版は 3 回を用意し、`--v17` と `--v18` に `ラベル@outputsフォルダ` をそれぞれ繰り返して渡す。フォルダの相対パスはハーネス基準で、別チェックアウトの絶対パスも使える。件数照合後、出力先に `compare.json` と `compare.md` を保存する。

```bash
npm run compare-versions -- --v17 old1@outputs --v17 old2@outputs --v17 old3@outputs --v18 new1@outputs --v18 new2@outputs --v18 new3@outputs --model gemini-3.8-flash --out outputs/comparison
```

### 本番の計画と実行を使う評価

ハーネスのディレクトリで以下の環境変数を設定する。実行前に `BENCH_DRY_RUN=1 npm run prod-run` で件数を確かめる。本実行は既存の費用上限と Gemini のキーを設定して `npm run prod-run`。研究の並列数は `BENCH_API_CONCURRENCY`、試走の上限は `BENCH_PROD_LIMIT_STUDIES`。同じラベルで再開し、API 失敗のある研究も再実行するときは `BENCH_RETRY_FAILED=1` を付ける。応答を含む outputs は非公開とする。

2026-12-22 の結果は [REPORT.md](REPORT.md) の末尾の節にある。

この測定は、自動で分け始める区切りが 24 欄のときのもの（#638 の `ae06d638`、ハーネス `ef94adcb`）。同じ条件での流し直しと、保存した出力の採点のし直しには `ef94adcb` を使う。結果を受けて、本人が 2026-12-22 に #638 の区切りを 44 欄に上げたので、現在のコードでは 24〜43 欄の研究が分かれない。44 は結果を見た後に選んだ値である。

- 評価 A は `BENCH_PROD_DATASET=evalA`、`BENCH_PROD_FIELDS=product`、`BENCH_PROD_CHUNKING=auto` と専用の `BENCH_RUN_LABEL` を指定。必要に応じて `BENCH_REVIEWS` にレビュー ID をカンマ区切りで指定し、同じ設定で `npm run prod-score`。出現判定の照合だけなら `BENCH_PROD_PROXY_CHECK=1 npm run prod-score`。
- MedSR は `MEDSR_ROOT` に絶対パスを指定して `npm run medsr-text`。続いて `BENCH_PROD_DATASET=medsr`、`BENCH_PROD_FIELDS=grouped` で、`BENCH_PROD_CHUNKING=whole` の全件と `BENCH_PROD_CHUNKING=auto BENCH_PROD_MIN_CELLS=24` を別々のラベルで実行。自動側の設定に `BENCH_PROD_COMPARE_LABEL` で一括側のラベルを加え、研究数の試走上限を外して `npm run prod-score`。集計は scores- ラベル別の prod-summary.json、レビュー別件数は prod-reviews.json に保存する。
