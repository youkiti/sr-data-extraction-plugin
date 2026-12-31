# 変更履歴 / Changelog

この拡張の公開の変更履歴です。AI の出力（抽出値・引用・スキーマのドラフト・回答）や、その集計の結果を変えうる変更は、必ず「AI の結果に影響する変更」に載せます。対象は、既定モデルとヘルプ相談などの固定モデル、プロンプトとその版数、推論の強さや temperature などの既定値、引用の照合と一致度などの集計方法です。プロンプトの版数は、各 AI 呼び出しのログ（プロジェクトのシートの LLMApiLog タブの prompt_version 列）に記録されます（この列を足す前の行は空です）。

This is the public changelog of this extension. Any change that can alter AI output (extracted values, quotes, schema drafts, answers) or the way those results are counted is always listed under "Changes that affect AI output". This covers the default model and fixed models such as the one used for help consultation, prompts and their version numbers, defaults such as reasoning effort and temperature, and counting methods such as quote anchoring and agreement statistics. The prompt version is recorded in the log of each AI call (the prompt_version column of the LLMApiLog tab in the project sheet; rows written before that column was added are empty).

- v0.27.0 以前は、AI の結果に影響する変更だけを、git の履歴と PR からさかのぼって載せています。それ以外の変更は [GitHub の PR](https://github.com/youkiti/sr-data-extraction-plugin/pulls?q=is%3Apr+is%3Amerged) を参照してください。  
  Up to v0.27.0, only changes that affect AI output are listed, reconstructed from the git history and pull requests. For other changes, see the [merged pull requests](https://github.com/youkiti/sr-data-extraction-plugin/pulls?q=is%3Apr+is%3Amerged).
- 版は、その変更が最初に入ったリポジトリの版です。Chrome ウェブストアへの反映は審査の後になるため、ストアの公開版が少し遅れることがあります。  
  The version is the first repository version that contains the change. The Chrome Web Store version can lag behind because of store review.
- 日付は変更がマージされた日です。  
  Dates are the dates the change was merged.

## 未リリース / Unreleased

（まだありません / Nothing yet）

## v0.43.0（2026-12-31）

### AI の結果に影響する変更 / Changes that affect AI output

- 検証の途中で研究を開いて相談できるようにしました。途中で開いた研究では、開いた後の判定を一致率・κ・不一致セル一覧から外します（2026-12-30、PR #669）。<br>
  You can now open a study early to discuss it. Decisions made after opening are excluded from the agreement rate, κ, and the list of disagreements (2026-12-30, PR #669).
- 一致率・κ・不一致セル一覧を、2 人とも検証を終えた時点の判定で計算するようにしました。以前は現在値を使っていたため、相談後に判定を直すと κ が上がることがありました。過去の研究も判定履歴から計算し直すので、数が変わる場合があります。ダッシュボードの「AI 採用率」を相談前後の一致の表に置き換え、除外済みの研究を集計から外しました（2026-12-30、PR #668）。<br>
  The agreement rate, κ, and list of disagreements now use decisions recorded when both reviewers finished verification. Previously, editing current values after discussion could inflate κ. Results for past studies may change because the extension recalculates them from decision history. The dashboard now shows agreement before and after discussion in place of the AI acceptance rate. Excluded studies no longer count toward totals (2026-12-30, PR #668).

### その他の変更 / Other changes

- 要相談の一覧で、2 人とも検証を終えるか途中で開くまで、ほかの人の値とメモを隠すようにしました。以前はオーナーに見えていました（2026-12-30、PR #669）。<br>
  The discussion list now hides other reviewers’ values and notes until both reviewers finish verification or the study is opened early. Owners could previously see them (2026-12-30, PR #669).
- 表のデザインの確定に失敗しても、項目が空の版が現行版にならないようにしました。すでに空の版がある場合も、項目のある最新の版を表示します。「前の版の内容に戻す」で、戻し元の項目名が予約名でもそのまま確定できるようにしました（2026-12-30、PR #666）。  
  If saving a table design fails, an empty version no longer becomes current. If empty versions already exist, the latest version with fields is shown. You can also restore an earlier version and confirm it even if it contains reserved field names (2026-12-30, PR #666).
- 検証画面で「要相談」のメモを入力している間に、直前の保存が終わっても、続きの入力が失われないようにしました。複数のセルに印があるとき、入力中の文字が別のセルのメモ欄に入ることも防ぎます。保存ボタンを押している間に直前の保存が終わっても、メモが保存されます（2026-12-30、PR #672）。  
  Text typed into a “Needs discussion” note on the verification screen is no longer lost when the previous save finishes while you are typing. The text also no longer ends up in another cell's note when several cells are flagged. The note is also saved if the previous save finishes while you are pressing the save button (2026-12-30, PR #672).
- 検証画面で、承認・棄却・未報告などのボタンを押している間に直前の保存が終わっても、クリックが無視されないようにしました。ほかの画面のボタンやリンクも同じです（2026-12-31、PR #674）。  
  Clicks on Accept, Reject, Not reported and other buttons on the verification screen are no longer ignored when the previous save finishes while you are pressing the button. The same applies to buttons and links on other screens (2026-12-31, PR #674).

## v0.42.0（2026-12-29）

### AI の結果に影響する変更 / Changes that affect AI output

- 表のデザインの初回の AI ドラフトで、群ごとの結果を抽出するレビューには、「欠測への対応」（完全例のみ・LOCF・多重代入などの選択肢）と「欠測の人数（群ごと）」の 2 項目を、アウトカムの項目の最後に自動で入れるようにしました。抽出した値がどの対応の解析から出たものかを引用つきで残し、感度分析に使えます。要らなければ、確定する前に削除できます。再ドラフトでは足さず、消した 2 項目も戻しません。項目が増えるため、1 アウトカムあたり 4 欄（2 項目 × 2 群）ぶん、抽出の量が増えます。確定済みの表の抽出は変わりません。表のデザインのドラフトのプロンプトは版数 6 になりました。抽出のプロンプトは版数 19 のままです（2026-12-24、PR #651）。  
  The first AI draft of the table design now adds two fields after the outcome fields when a review extracts results per group. “欠測への対応” records how missing data were handled (complete case, LOCF, multiple imputation and other choices), and “欠測の人数（群ごと）” records the number of participants with missing data per arm. They keep, with quotes, which kind of analysis each extracted value came from, for use in sensitivity analyses. Delete them before confirming the version if you do not need them. A redraft does not add them or bring back deleted ones. Extraction grows by 4 cells per outcome (2 fields × 2 groups). Extraction for confirmed tables is unchanged. The prompt for drafting the table design is now version 6. The extraction prompt stays at version 19 (2026-12-24, PR #651).

### その他の変更 / Other changes

- 20 ページを超える PDF は、保存前にそのまま取り込むか、指定ページだけを取り込むか、取り込まないかを選べるようになりました。学会の抄録集から対象の論文だけを切り出せます（2026-12-29、PR #654）。
  For PDFs over 20 pages, you can now import the whole file, select pages or skip the file before saving. This lets you isolate a single paper from conference proceedings (2026-12-29, PR #654).
- 取り込み済みの PDF から、要らないページを後から外せるようになりました。文献一覧の「ページを指定し直す」で残すページか外すページを指定すると、新しい文書を作り、元の文書を「除外済み」に移します。抽出済みの試験は未抽出に戻るため、抽出と検証をやり直してください（2026-12-29、PR #655）。
  You can now remove unneeded pages from a PDF after import. Click “Change pages” in the document list and enter the pages to keep or remove. This creates a new document and moves the original to “Excluded”. If the study was already extracted, it returns to the unextracted state, so run extraction and verification again (2026-12-29, PR #655).
- 検証画面の PDF で、同じ文を多くの項目が引用しても、ハイライトが濃く重ならず、下の文字が読めるようになりました。重なった所は、選択中（青）、検索ヒット（青・破線枠）、低信頼度（橙）、未検証（黄）、検証済み（緑）の順に優先した色で表示します（2026-12-29、PR #660）。  
  When many fields quote the same sentence, highlights in the PDF no longer build up into a dark block, so the text underneath stays readable. Where highlights overlap, one color is shown in this order of priority: selected (blue), search hit (blue with a dashed outline), low confidence (orange), unverified (yellow) and verified (green) (2026-12-29, PR #660).
- 「ページを指定し直す」で文書を作り直したとき、試験の名前がファイル名のままなら、新しいファイル名に合わせて変わるようになりました。以前は古いページ番号が残っていました。自分で直した名前は変わりません（2026-12-29、PR #659）。  
  When you rebuild a document with “Change pages”, the study name now changes to match the new file name if it still matched the old one. Previously, the old page numbers stayed in the name. A name you edited stays the same (2026-12-29, PR #659).

- 使い方ガイドの「数値の整合性チェック」に、⚠ が付いた値への対処を足しました。警告は論文の側の矛盾のこともあるので、PDF のとおりなら承認し、警告を消すために値を書き換えないでください（2026-12-25、PR #652）。  
  The help section “Numeric consistency check” now explains what to do with a value that has a ⚠ badge. The conflict may be in the paper itself, so accept a value that matches the PDF and do not change it just to clear the warning (2026-12-25, PR #652).

## v0.41.1（2026-12-23）

### その他の変更 / Other changes

- フロー図のプレビューで、枠が薄い青になり、線が直角に曲がるようになりました。図の中の外部画像は読み込まず、外部サイトへのリンクも張らないようにしました（2026-12-23、PR #648）。  
  Flowchart previews now have light blue borders and lines that bend at right angles. They no longer load external images or link to external sites (2026-12-23, PR #648).

## v0.41.0（2026-12-23）

### AI の結果に影響する変更 / Changes that affect AI output

- Word のプロトコルで、段落や表のセルの中の改行が消えて前後の語がつながる問題を修正しました。これから取り込む Word では改行が残り、AI に渡るプロトコルの本文が変わります。保存済みのプロトコルは変わりません。修正を反映するには取り込み直してください。プロンプトの版数は 19 のままです（2026-12-23、PR #643）。  
  Word protocol imports now preserve line breaks within paragraphs and table cells. Previously, removing these breaks joined adjacent words. This changes the protocol text sent to the AI for new Word imports only. Saved protocols remain unchanged. Reimport the Word file to apply the fix. The prompt version stays at 19 (2026-12-23, PR #643).
- 「アウトカムを小分けで聞く」のオンを、2 件ずつの固定から、欄の数に応じて自動で分ける設定に替えました。アウトカムの項目数 × 2 群 × 一覧の件数が 44 欄以上の表のとき、1 回の依頼が約 12 欄に収まるように分け、44 欄未満なら分けません。既定はオフのままで、オフの版と、2 件ずつで確定済みの版の抽出は変わりません。2 件ずつの版を編集して確定し直すと自動になります。オフの版で欄が多いときは、費用の概算の欄に、オンにすることを勧める文が出ます。プロンプトの版数は 19 のままです（2026-12-22、PR #638）。  
  Turning on “Ask about outcomes in batches” now splits requests automatically by table size instead of always sending 2 outcomes at a time. When outcome fields × 2 groups × listed outcomes comes to 44 cells or more, each request covers about 12 cells. Smaller tables are not split. The setting is still off by default, and extraction is unchanged for versions with it off and for versions already confirmed with 2 at a time. Editing and confirming such a version again switches it to the automatic split. When the setting is off and the table is large, the cost estimate shows a note that suggests turning it on. The prompt version stays at 19 (2026-12-22, PR #638).

## v0.40.0（2026-12-21）

### その他の変更 / Other changes

- 表のデザインで、整数・小数の項目ごとに「整合性チェックの役割」（イベント数・解析対象数・平均・標準偏差など）と群（群 1・群 2）を選べるようにしました。独自の項目名の表でも、検証画面の数値の整合性チェックとダッシュボードの警告の件数が効きます。1 行に両群の値を並べる表は、群ごとに分けてチェックします。役割を付け直した版を確定すれば、抽出済みの研究にも抽出し直さずに反映されます。アウトカムのプリセットの項目名は今までどおり選ばなくてもチェックされます。二値の解析対象数と連続の人数は 1 つの役割にまとめたため、連続のアウトカムの行で数える規則が 1 件減ります。AI に送る文面は変わりません。（2026-12-21、issue #628）  
  In the table design, each integer or float field can now have a “Role in the consistency check” (events, analyzed participants, mean, SD and others) and a group (Group 1 or Group 2). The numeric consistency check on the verification screen and the warning counts on the dashboard now work for tables with their own field names. Tables that put both groups on one row are checked group by group. Roles in a newly confirmed version also apply to studies already extracted, without extracting again. Outcome preset field names are still checked without choosing a role. The binary total and the continuous n now share one role, so continuous outcome rows count one rule fewer. Text sent to AI is unchanged. (2026-12-21, issue #628)
- ダッシュボードで研究ごとに警告の種類別の件数を確認し、研究名から最初の警告があるセルに移れるようになりました。（2026-12-21、PR #629）  
  The dashboard now shows warning counts by type for each study. Select a study name to open the first cell with a warning. (2026-12-21, PR #629)
- 検証画面で、アウトカムの行ごとに数値の整合性チェックを実施した規則と未実施の規則の件数を表示します。数値として読めない値は項目名とともに示し、対象の項目がない表ではタブの上部に案内を表示します。（2026-12-21、issue #624）  
  Verification now shows how many numeric consistency rules ran and how many were skipped for each outcome row. It names fields with unreadable numeric values and shows a notice at the top of the tab if the table has no covered fields. (2026-12-21, issue #624)

## v0.39.0（2026-12-16）

### AI の結果に影響する変更 / Changes that affect AI output

- 「アウトカムを小分けで聞く」をオンにした版の抽出で、各依頼の文面を、担当のアウトカムだけを返すよう求めるものに変え、先行の依頼で見つけたキーも担当のアウトカムの分だけを見せるようにしました。これまでは各依頼が担当外のアウトカムまで返し、保存の前に捨てていたため、出力のトークンと費用が無駄になっていました。保存される結果の扱いは変わりません。extract-data のプロンプトの版数を 18 から 19 に上げました。オフの版の依頼文の本文は変わらず、版数だけが上がります（2026-12-15、PR #617）。  
  For schema versions with “Ask about outcomes in batches” on, each request now asks for its assigned outcomes only, and shows the entity keys found by earlier requests only for those outcomes. Previously each request also returned the other outcomes, which were discarded before saving, wasting output tokens and cost. How results are saved is unchanged. The extract-data prompt version increased from 18 to 19. For versions with the setting off, the request text is unchanged and only the version number increases (2026-12-15, PR #617).

## v0.38.0（2026-12-15）

### AI の結果に影響する変更 / Changes that affect AI output

- 表のデザインのアウトカムの一覧に「アウトカムを小分けで聞く（2 件ずつ）」を追加しました。オンにした版では、AI 抽出がアウトカムの一覧を 2 件ずつに分けて別々に依頼し、各依頼の担当でないアウトカムと一覧に無いアウトカムの応答は捨てます。正答は上がりますが、アウトカムの多い論文ほど費用が増え、論文に無い値を書く誤りも増えます。既定はオフで、オフの版の抽出は変わりません。プロンプトの版数は 18 のままです（2026-12-15、PR #610）。  
  Added “Ask about outcomes in batches (2 at a time)” to the outcome list in the schema editor. For a schema version with this setting on, AI extraction sends a separate request for each pair of outcomes on the list and discards responses for outcomes outside that request or outside the list. Accuracy improves, but costs rise with the number of outcomes in a paper, and the AI writes more values that the paper does not report. The setting is off by default, and extraction for versions with it off is unchanged. The prompt version stays at 18 (2026-12-15, PR #610).

## v0.37.1（2026-12-09）

### AI の結果に影響する変更 / Changes that affect AI output

- 本文の数値からの計算（v0.37.0 で追加）の既定を OFF にしました。新しく作る項目、AI ドラフト、プリセットの項目では計算しません。計算させたい整数・小数の項目では、表のデザインで「本文の数値から計算してよい」をオンにしてください。v0.37.0 で ON のまま保存した項目は ON のまま残るので、計算させたくない項目はオフにしてください。プロンプトの版数は 18 のままです（2026-12-09、issue #600）。  
  Calculation from reported numbers (added in v0.37.0) is now off by default. New fields, AI-drafted fields and preset fields are not calculated. To allow calculation for an integer or float field, turn on “May be calculated from reported numbers” in the schema editor. Fields saved with the setting on in v0.37.0 stay on; turn it off for fields that should not be calculated. The prompt version stays at 18 (2026-12-09, issue #600).
- 連続アウトカムのプリセットの SD 項目の抽出指示を、計算の許可が ON のときだけ SE / CI から計算してよい、という条件付きの文面に変えました。既定の OFF のままでは、SD が報告されていなければ未報告になります（2026-12-09、issue #600）。  
  The SD field instruction in the continuous-outcome preset now allows calculation from the SE or CI only when calculation is turned on for that field. With the default (off), an unreported SD is marked as not reported (2026-12-09, issue #600).

## v0.37.0（2026-12-08）

### AI の結果に影響する変更 / Changes that affect AI output

- どの文書にも直接記載のない数値を、報告された数値から計算できるようにしました（integer / float の項目別スイッチ、既定 ON）。式と全入力の引用を記録して再検証し、median / IQR / range からの推定は行いません。連続アウトカムの SD 抽出指示を変更し、extract-data プロンプト版数を 17 → 18 に上げました（2026-12-07、issue #592）。  
  Numeric fields may now be calculated from reported numbers when no document states the value directly (per-field switch, on by default for integer/float). The formula and every input with its quote are recorded and re-checked; estimation from median/IQR/range is excluded. The continuous-outcome preset's SD instruction changed, and extract-data prompt version increased from 17 to 18 (2026-12-07, issue #592).
- 空の計算記録を null とみなし、壊れた計算記録でも引用または未報告の情報がある要素は計算記録だけを外して残すようにしました。計算値の照合では粗すぎる丸めを不一致（低信頼）にしました。同じセルに引用付きの直接記載と未報告の行が両方あるときは直接記載を残すようにしました（2026-12-08、issue #592・PR #593）。  
  Empty calculation records are treated as null, and items with a quote or a not-reported flag are retained after discarding invalid calculation records. Overly coarse rounding now counts as a calculation mismatch (low confidence). When a cell has both a quoted stated value and a not-reported item, the stated value is kept (2026-12-08, issue #592, PR #593).
- Claude Sonnet 5.5（`claude-sonnet-5-5`）の単価を足し、費用の概算を表示するようにしました。これまで単価が不明で費用の集計から外れていた Sonnet 5.5 の呼び出しも、費用の合計に入ります（入力 2.00 / 出力 10.00 USD per 1M。キャッシュ読み出しは割り引かずに概算。2026-11-25、PR #570）。  
  Added pricing for Claude Sonnet 5.5 (`claude-sonnet-5-5`) so estimated costs are displayed. Sonnet 5.5 calls, previously left out of cost totals because the price was unknown, are now included (input 2.00 / output 10.00 USD per 1M; cache reads are estimated without a discount; 2026-11-25, PR #570).
- Claude Haiku 5.5（`claude-haiku-5-5`）の単価を足し、モデルの選択肢に出して費用の概算を表示するようにしました。入力 0.10 / 出力 0.50 / キャッシュ読み出し 0.01 USD per 1M、入力が 10 万トークンを超える依頼は全体を 0.50 / 2.50 / 0.05 で数えます。費用の概算に、この長い入力の段を数える仕組みを足しました（2026-11-25、PR #572）。  
  Added Claude Haiku 5.5 (`claude-haiku-5-5`) pricing and model selection with estimated costs. Rates are input 0.10 / output 0.50 / cache read 0.01 USD per 1M; requests exceeding 100,000 input tokens use 0.50 / 2.50 / 0.05 for the whole request. Cost estimation now supports this long-context tier (2026-11-25, PR #572).

### その他の変更 / Other changes

- 表のデザインの計算許可スイッチ、検証画面の計算値・式・入力引用の表示、audit.csv の derivation 列と evidence_quotes.csv の derivation_formula / derivation_input 列を追加しました（2026-12-07、issue #592）。  
  Added the schema editor calculation switch, calculated values with formulas and input quotes in verification, the derivation column in audit.csv, and derivation_formula / derivation_input columns in evidence_quotes.csv (2026-12-07, issue #592).
- パイロットの検証で研究を切り替えたとき、読み込み中の表示をすぐに出すようにしました。これまでは切り替えの直後に前の研究の画面が少しの間残り、その間の操作（リスト表示への切り替えなど）が新しい研究の画面で失われることがありました。読み込み中にさらに別の研究へ切り替えたときも、最後に選んだ研究だけを表示します（2026-12-07、PR #594）。  
  When switching studies in pilot verification, the loading indicator now appears immediately. Previously the previous study's panel stayed on screen briefly after the switch, and actions taken during that time (such as switching to the list layout) could be lost on the new study's panel. If you switch to another study while one is loading, only the study selected last is shown (2026-12-07, PR #594).
- 検証画面（#/verify）で研究を切り替えたときも、読み込み中の表示をすぐに出すようにしました。これまでは前の研究の画面が少しの間残り、その間の操作が新しい研究の画面で失われることがありました。また、読み込み中に別の研究を選び直すと選び直しが無視され、URL と表示がずれていましたが、最後に選んだ研究を表示するようにしました（2026-12-07、PR #595）。  
  On the verification screen (#/verify), the loading indicator now also appears immediately when switching studies. Previously the previous study's panel stayed on screen briefly, and actions taken during that time could be lost on the new study's panel. Selecting another study while one was loading used to be ignored, leaving the URL and the display out of sync; the study selected last is now shown (2026-12-07, PR #595).

## v0.36.2（2026-11-24）

### AI の結果に影響する変更 / Changes that affect AI output

- 表のデザインの AI ドラフトで、研究単位（study）の項目に tab1.csv のキー列名（study_label・registration_id・n_documents）が提案されたら、`_reported` を付けて自動改名します。再ドラフトでは、現行の版に同じレベル・同じ名前の項目がある提案は改名せず（アウトカムの結果の ma.csv のキー列名も同じ）、改名するときは現行の版の項目名とも重ならない名前にします（2026-11-22、issue #553）。
  In AI drafts of the table design, study-level fields proposed with tab1.csv key column names (study_label, registration_id and n_documents) are automatically renamed with `_reported`. On a redraft, a proposal whose name and level match a field in the current version is not renamed (the same applies to ma.csv key column names for outcome result fields), and renamed proposals avoid the names of fields in the current version (2026-11-22, issue #553).

### その他の変更 / Other changes

- 研究単位（study）の新しい項目の名前に tab1.csv のキー列名を使えなくしました。既にその名前の項目がある場合、R セットの tab1.csv / tab1_status.csv では列名が `<名前>_field`（さらに重なれば連番）に変わるため、R コードの列名を読み替えてください。既存の項目は名前を変えずに保存できます（StudyData は項目名で列を持つため、改名すると検証済みの値が新しい列へ移りません）。v0.36.1 の ma.csv のキー列名（issue #549）も同じ扱いに改め、既存のアウトカムの結果の項目があっても表のデザインの確定とパイロットからのアウトカム追加が止まらないようにしました。表のデザインの JSON / CSV の読み込みも、これらの名前でファイル全体を拒否せず、エディタで判定します（2026-11-22、issue #553）。
  New study-level fields can no longer use tab1.csv key column names. For existing fields with these names, R set tab1.csv / tab1_status.csv columns become `<name>_field` (with numbered suffixes for further collisions), so update column references in R code. Existing fields can be saved without renaming (StudyData stores columns by field name, so renaming would not carry verified values to the new column). The ma.csv key column names from v0.36.1 (issue #549) now work the same way, so existing outcome result fields no longer block confirming the table design or adding outcomes from the pilot. Importing a table design from JSON / CSV no longer rejects the whole file for these names; the editor checks them instead (2026-11-22, issue #553).
- 研究単位（study）の項目に `study_label` という名前の既存項目があると、`study_wide.csv` の見出しに `study_label` が 2 回出る問題を修正しました。その項目の列名を `study_label_field`（さらに重なれば連番）に変えます。複数選択の 1/0 列、AI 下書きの `__source` 列、`consult_fields` の値は元の項目名のままです（2026-11-23、issue #561）。
  Fixed `study_label` appearing twice in the `study_wide.csv` header when the table design has an existing study-level field named `study_label`. That field's column is now named `study_label_field` (with numbered suffixes for further collisions). Multi-select 1/0 columns, the `__source` columns of AI drafts and the values in `consult_fields` keep the original field name (2026-11-23, issue #561).
- 合格基準の初期値（正確度 92%、偽陽性の割合 3%）の説明を直しました。これは CESAR のデータ抽出の中止境界（感度 92%、重大エラー割合 3%、いずれも点推定）を、正確度と偽陽性の割合の出発点に流用した値です。CESAR では、この境界は中止を決める最低ラインで、合格の目標ではありません。値は変わりません（2026-11-24、issue #557）。
  Corrected the explanation of the acceptance criteria starting values (accuracy 92% and false-positive proportion 3%). They are adapted from the CESAR project’s stopping (futility) boundaries for data extraction (sensitivity 92% and major error proportion 3%, both point estimates). In CESAR, these boundaries are minimum bars for stopping, not targets for passing. The values are unchanged (2026-11-24, issue #557).

## v0.36.1（2026-11-17）

### その他の変更 / Other changes

- 表のデザインで版を確定した後や、パイロットの検証から一覧へアウトカムを追加した後、同じタブの検証画面・パイロット・裁定・ダッシュボード・エクスポートが確定前の一覧のまま表示される問題を修正しました。確定の後は新しい版で読み直します（2026-11-17、PR #554、issue #547）。
  Fixed the verification, pilot, adjudication, dashboard, and export screens in the same tab still showing the previous outcome list after confirming a schema version or adding an outcome from pilot verification. They now reload with the new version (2026-11-17, PR #554, issue #547).
- アウトカムの一覧を作る移行のカードで、AI が `6mwt_change` のように一覧の id の規則に合わないキーを返していると確定できなかった問題を修正しました。その行に新しい id の入力（既定は `outcome_6mwt_change` のような規則に合う案）を出し、元のキーを別名として残して判定と AI の値を引き継ぎます。入力の誤りはその行の下に出し、入力の直後の 1 回目の押下が効かなかった問題も直しました。パイロットの一覧外の候補の「表のデザインに追加」も同じ扱いにしました（2026-11-17、issue #548）。
  Fixed the outcome list migration card failing to confirm when AI keys such as `6mwt_change` did not match the outcome id rule. Such rows now get a new id input (defaulting to a valid suggestion such as `outcome_6mwt_change`), and the original key is kept as an alias so judgments and AI values carry over. Input errors now appear under the affected row, and the first click right after typing now takes effect. “Add to table design” for pilot candidates outside the list handles such keys the same way (2026-11-17, issue #548).
- アウトカムの結果の項目名に ma.csv のキー列名（outcome_id・timepoint など）を使えなくし、AI ドラフトは `_reported` を付けて自動改名します。既にその名前の項目がある場合、R セットの ma.csv / ma_status.csv では列名が `<名前>_field`（さらに重なれば連番）に変わるため、R コードの列名を読み替えてください。既存スキーマは次に表のデザインを保存するときに改名を求められます（2026-11-17、issue #549）。
  Outcome result fields can no longer use ma.csv key column names (such as outcome_id and timepoint); AI drafts automatically append `_reported`. For existing fields with these names, R set ma.csv / ma_status.csv columns become `<name>_field` (with numbered suffixes for further collisions), so update column references in R code. Existing schemas require renaming these fields the next time the table design is saved (2026-11-17, issue #549).

## v0.36.0（2026-11-17）

### AI の結果に影響する変更 / Changes that affect AI output

- draft-schema が初回の表のデザインでアウトカムの一覧の案も出すようにしました（プロンプト版数 5）。再ドラフトは現行の一覧を引き継ぎます（2026-11-16、issue #539）。
  The initial draft-schema now proposes an outcome list alongside extraction fields (prompt version 5). Redrafts retain the current list (2026-11-16, issue #539).

- 一覧モードの検証・進捗・ダッシュボード・裁定は現行のアウトカム一覧を使い、一覧外のキーを集計から除きます。AI と人の比較と一致度（κ）も一覧に無いキーを数えません。未抽出の一覧項目は確定済みの群ごとの空セルとして進捗に含め、AI の一覧外の候補は欄外に表示します（2026-11-16、issue #539）。
  Verification, progress, dashboards, and adjudication in list mode now use the current outcome list and exclude keys outside it. AI-human comparisons and agreement (κ) also exclude keys outside the list. Listed outcomes without extracted instances contribute empty cells for confirmed arms; AI candidates outside the list appear separately (2026-11-16, issue #539).
  別名のキーを一覧の id に読み替え、重複セルの片方を採用するため、AI と人の比較・一致度の数え方が変わることがあります。
  Alias keys are mapped to list ids and overlapping cells are resolved, which can change AI-human comparison and agreement counts.

- 表のデザインにアウトカムの一覧があるとき、extract-data のプロンプトに一覧を載せ、一覧の id で結果を返すよう指示するようにしました（プロンプト版数 17）。一覧が無いプロジェクトのプロンプトは変わりません（2026-11-16、issue #539）。
  When the schema has an outcome list, the extract-data prompt now includes the list and instructs the model to return results using its ids (prompt version 17). Prompts for projects without an outcome list are unchanged (2026-11-16, issue #539).

### その他の変更 / Other changes

- 別名でまとめたアウトカムで、移行後に取り消した判定が再読み込みで復活する問題、人が編集した引用が引き継がれない問題、パイロットに移行前の検証が残る問題を修正しました（2026-11-16、PR #544 の追補、issue #539）。
  Fixed restored decisions after undo and reload, missing human-edited quotes, and stale pilot verification after outcome alias migration (2026-11-16, follow-up to PR #544, issue #539).

- 既存の論文単位のアウトカムから一覧を作る移行カードを追加しました。同じアウトカムの異なる id は別名としてまとめられます（2026-11-16、issue #539）。
  Added a migration card to create an outcome list from existing paper-level outcomes and merge different ids as aliases (2026-11-16, issue #539).

- 一覧モードのエクスポート（results_long・evidence_quotes・R セット）から一覧に無いキーを除き、追加したアウトカムの空セルを未検証警告に含めます。ma.csv の outcome_label は一覧の表示名でそろえます（2026-11-16、issue #539）。
  Exports in list mode (results_long, evidence_quotes, and R sets) exclude keys outside the list and include empty cells for added outcomes in unverified warnings. ma.csv uses the list display name for outcome_label (2026-11-16, issue #539).

- パイロットの検証から表のデザインのアウトカムの一覧へ追加できるようにしました。追加は新しい版として保存し、同じパイロットの全論文に反映します（2026-11-16、issue #539）。
  Outcomes can now be added to the table design from pilot verification. Each addition creates a new version and applies to every paper in the pilot (2026-11-16, issue #539).

- 表のデザインでアウトカムの一覧を追加・名称変更・並べ替え・外す・戻すことができ、版ごとに保存するようにしました。外すときは判定済みのセル数と論文数を確認できます。JSON の読み書きにも一覧を含めました（2026-11-16、issue #539）。
  Added a versioned outcome list to the schema editor, with naming, reordering, removal, and restoration. Removal shows the numbers of judged cells and papers for confirmation. JSON import and export also carry the list (2026-11-16, issue #539).

## v0.35.0（2026-11-15）

### その他の変更 / Other changes

- ボタンとリンクの読み上げ用の名前に日英の表示文字を含め、見た目を変えずに WCAG 2.5.3 Label in Name の不一致を修正しました（2026-11-14、#535）。
  Accessible names of buttons and links now include their visible Japanese and English labels, fixing WCAG 2.5.3 Label in Name mismatches without changing their appearance (2026-11-14, #535).
- stylelint 18 への更新に伴い、開発に必要な Node.js の要件を `^22.22.2 || ^24.15.0 || >=26` に引き上げました（2026-11-14） #536。
  Raised the Node.js requirement for development to `^22.22.2 || ^24.15.0 || >=26` for the update to stylelint 18 (2026-11-14) #536.
- mermaid 12 への更新後も検証画面のフロー図プレビューを描画できるよう、同梱する dagre レイアウトを明示しました。数式ラベルは従来どおり未対応の理由を表示します（2026-11-14）。
  Explicitly selected the bundled dagre layout so verification flowchart previews render after updating to mermaid 12. Math labels continue to display the unsupported reason (2026-11-14).
- 公開ヘルプのエクスポート節に、audit.csv の `app_version`・`run_app_version` の意味と、空欄・構造的欠損になる場合の説明を日英で追加しました（2026-11-14・#520）。
  Added Japanese and English explanations of the audit.csv `app_version` and `run_app_version` columns, including when they are blank or structurally missing, to the export section of the public help (2026-11-14, #520).
- tiab-review の Config・LLM_Runs・LLM_Executions の読み込み失敗時はエラーで中断し、採用リストと件数を表示しないようにしました。HTTP 400 のタブ欠落だけは、古いシートとの互換のため空として扱います（2026-11-14）。
  Loading now stops with an error and hides the included list and counts if tiab-review's Config, LLM_Runs, or LLM_Executions cannot be read. Only missing tabs (HTTP 400) are treated as empty for compatibility with older sheets (2026-11-14).
- Gemini の API キーを URL のクエリから `x-goog-api-key` ヘッダーへ移し、要求 URL を含むエラーや診断ログにキーが残ることを防ぎました（2026-11-13・PR #497）。
  Gemini API keys are now sent in the `x-goog-api-key` header instead of the URL query, preventing keys from appearing in errors and diagnostic logs that contain request URLs (2026-11-13, PR #497).
- 判定記録（Decisions）の末尾に、アプリの版 `app_version` を追加しました。古いシートは書き込み前にヘッダだけを拡張し、過去の判定行は空欄のまま保持します。抽出版は既存の ExtractionRuns.extension_version を使用し、audit CSV の末尾には判定の版 `app_version` と抽出版 `run_app_version` を追加します（2026-11-13・PR #501）。
  Added `app_version` at the end of Decisions records. Existing decision sheet headers are extended before writing, leaving historical decision rows blank. Extraction runs use the existing ExtractionRuns.extension_version column. Audit CSV now appends the decision version as `app_version` and the extraction version as `run_app_version` (2026-11-13, PR #501).
- pdfjs-dist を 6.5.438 に更新し、悪意ある PDF を開いたときに任意の JavaScript が実行される脆弱性（GHSA-hq66-cqwq-w95j）を修正しました。あわせて本番依存のセキュリティ更新を取り込みました（2026-11-13・PR #511）。  
  Updated pdfjs-dist to 6.5.438 to fix arbitrary JavaScript execution when opening malicious PDFs (GHSA-hq66-cqwq-w95j), and applied security updates to production dependencies (2026-11-13, PR #511).
- 値・判定・集計・エクスポート・Methods に影響した既知の不具合を、影響する版・シートでの確認方法・対処とともに日英で公開し、README・ヘルプから案内しました。リリース手順に該当する修正の追記を加えました（2026-11-13・PR #505）。
  Published known issues affecting values, decisions, aggregates, exports and Methods in Japanese and English, with affected versions, sheet checks and remedies, linked from the READMEs and help. Added issue-list maintenance to the release procedure (2026-11-13, PR #505).
### AI の結果に影響する変更 / Changes that affect AI output

- Gemini 3.6 / 3.7 / 3.8 Flash の費用を日時で切り替えるようにしました。2027-01-01T00:00:00Z 以降は入力 $1.50 / 出力 $7.50（100 万トークンあたり）、それ以前は $0.75 / $3.75 を使います。キャッシュ入力は入力単価 × 0.10 の導出値（$0.075 / $0.15）です。事前見積もりは現在時刻、実績は API 呼び出しの開始時刻を使い、保存済みの費用は変更しません（2026-11-13・PR #500）。
  Costs for Gemini 3.6 / 3.7 / 3.8 Flash now follow the effective date: $1.50 input / $7.50 output per million tokens from 2027-01-01T00:00:00Z, and $0.75 / $3.75 before then. Cached input is derived as input × 0.10 ($0.075 / $0.15). Estimates use the current time and actual costs use the API call start time; stored costs remain unchanged (2026-11-13, PR #500).
- tiab-review の採用リストの読み込みを tiab-review の判定に揃えました。tiab-review のキーが開封されるまでは採用リストと件数を表示せず、tiab-review で重複として除外した文献は取り込まず、全文の候補は最新の判定と採用中の AI 実行の判定だけで決めます。（2026-11-13、PR #510）
  The tiab-review included list now follows tiab-review's own rules: it is not shown until the tiab-review key is opened, references removed as duplicates in tiab-review are not imported, and full-text candidates are decided from the latest decisions and the AI run in use only. (2026-11-13, PR #510)
- リリース時に版タグと CHANGELOG 本文付きの GitHub Release を作成する処理、版と公開日を更新する CITATION.cff、Zenodo 用の著者・資金メタデータ、README と公開ヘルプの引用案内を追加しました。DOI はオーナーによる Zenodo 連携の有効化と初回リリース後に追記します（2026-11-13・PR #506）。  
  Added version tags and GitHub Releases with the matching CHANGELOG section, CITATION.cff with automatic version and release-date updates, Zenodo author and funding metadata, and citation guidance in the READMEs and public help. The DOI will be added after the owner enables Zenodo integration and publishes the first release (2026-11-13, PR #506).

## v0.34.0（2026-11-13）

### AI の結果に影響する変更 / Changes that affect AI output

- DTA の表のデザインで治療群名を書き換える抽出指示を修正しました。複数群をまとめた推定では群名を `; ` で区切り、`escitalopram + bupropion` のような併用群を 1 つの名前として保持します。推定は群ごとに分割しません。利用者のスキーマに設定する文言の変更のため、extract-data プロンプトの版数は変更しません（2026-11-13・PR #482）。  
  Updated the extraction instruction applied when rewriting treatment group names in DTA schema design. Pooled estimates list arm names separated by `; `, keeping a combination arm such as `escitalopram + bupropion` as one name without splitting the estimate by arm. The extract-data prompt version is unchanged because this updates wording in the user's schema (2026-11-13, PR #482).

## v0.33.0（2026-11-11）

### AI の結果に影響する変更 / Changes that affect AI output

- 一括抽出で section ごとに分割するときも、outcome_result の全項目を 1 回の呼び出しにまとめるようにしました。呼び出しごとに同じ結果の entity_key が変わり、確認画面で複数行に分かれることを防ぎます。まとめたバッチが予算を超える場合は、分割せず既存の警告を表示します（2026-11-11・PR #476）。  
  Batch extraction now keeps all outcome_result fields in one call even when splitting by section. This prevents the same result from receiving different entity_keys across calls and appearing on separate rows in verification. If the combined batch exceeds the budget, it stays together and the existing warning is shown (2026-11-11, PR #476).
- extract-data プロンプトを版数 16 に更新しました。抄録と研究自身の結果の要約を抽出元の結果に含め、指標検査・参照基準・測定尺度・評価時期・閾値・対象病態などの設計項目は、結果の章が無くても方法または抄録から抽出するよう明示しました（2026-11-11・PR #477）。  
  Updated the extract-data prompt to version 16. The Abstract and the study's results summaries count as its own results, and design fields such as the index test, reference standard, measurement scale, timing, threshold and target condition are explicitly extracted from Methods or Abstract even without a Results section (2026-11-11, PR #477).

### その他の変更 / Other changes

- 診断精度（DTA）の表のデザインで、治療群ごとの名前・人数の項目に警告を表示し、推定に寄与する治療群・人数のラベルと抽出指示へ書き換えられるようにしました。確定済みの版では新しい版を作る案内を表示します（2026-11-11・PR #478）。
  Schema design now warns about treatment arm name and sample size fields in diagnostic accuracy (DTA) schemas and lets users rewrite their labels and extraction instructions to describe the groups and participants contributing to each estimate. Confirmed versions show guidance to create a new version (2026-11-11, PR #478).
- プレビュー版の疑いがある PDF を取り込み直後と抽出前にファイル名付きで警告し、実行記録にも残すようにしました（2026-11-11・PR #479）。  
  Suspected preview PDFs are now listed by filename after import and before extraction, with warnings retained in the extraction run record (2026-11-11, PR #479).

## v0.32.0（2026-11-11）

### AI の結果に影響する変更 / Changes that affect AI output

- outcome_result の項目が複数の節にまたがるスキーマで、同じ結果が節ごとに別の行に分かれ、確認画面で多くの欄が空に見えていた不具合を修正しました。2 回目以降の呼び出しに、同じ論文ですでに使われた行の名前を渡し、同じ結果では使い回すよう指示します。extract-data プロンプトは版数 15 になりました（2026-11-10・PR #473）。  
  Fixed results being split into separate rows across sections in schemas with outcome_result fields in multiple sections, leaving many cells appearing empty in verification. Later calls receive the row names already used for the same article and are instructed to reuse them for the same result. The extract-data prompt is now version 15 (2026-11-10, PR #473).

## v0.31.0（2026-11-10）

### その他の変更 / Other changes

- 表のデザイン（S5）のスキーマのファイルで、CSV の書き出しと読み込みができるようになりました。Excel などで 1 行 1 項目として編集・並び替えて、別のプロジェクトで使い回せます。読み込んだ項目は、JSON・CSV ともファイルの行の順に並びます（2026-11-09・PR #471）。
  The schema file card in Schema design (S5) can now export and import CSV. Edit and reorder fields one per row in a spreadsheet such as Excel and reuse them in another project. Imported fields, from JSON or CSV, now follow the row order of the file (2026-11-09, PR #471).
- 公開ヘルプとプライバシーポリシーに、データの送信先と保存先（ブラウザ・Google Drive / Sheets・共同研究者・選んだ LLM API・ファイル選択のページ。開発者のサーバーは無い）を各社のロゴ付きで示す 1 枚図を日英で追加しました（2026-11-09）。
  Added a one-page diagram, in Japanese and English with each service's logo, to the public help and privacy policy showing where data is sent and stored (your browser, Google Drive / Sheets, collaborators, the LLM API you chose and the file picker page; there is no developer server) (2026-11-09).
- 古い Chrome（Chrome 140 未満など）で PDF の取り込みが「テキスト抽出に失敗：n.toHex is not a function」で止まる不具合を、PDF.js を古いブラウザ向けの版に替えて直しました。AI の結果には影響しません（2026-11-09）。
  Fixed PDF import stopping with “Text extraction failed: n.toHex is not a function” on older Chrome versions (such as before Chrome 140) by switching PDF.js to its build for older browsers. AI output is not affected (2026-11-09).

## v0.30.0（2026-11-09）

### AI の結果に影響する変更 / Changes that affect AI output

- パイロット・一括抽出に「ページ画像も送る」を追加しました（既定は未選択）。選択時は本文に全ページ画像を添付し、図だけにある人数なども抽出対象にします。extract-data プロンプトは版数 14。本文にも値があれば本文から逐語で引用し、画像だけの値には見える文字を書き起こして引用します。未選択時の送信内容・プロンプトは変わりません（2026-11-09）。
  Added “Also send page images” to pilot and bulk extraction (off by default). When selected, every page is attached alongside the text, allowing extraction of values found only in figures, such as participant counts. The extract-data prompt is version 14: quotes use the supplied text when it contains the value, or an exact transcription of visible image text for image-only values. Payloads and prompts are unchanged when the option is off (2026-11-09).

### その他の変更 / Other changes

- 検証カードに RoB 2・ROBINS-I・QUADAS-3 の SQ の原文・条件と、日本語表示時の参考訳を常時表示し、回答の略号に意味を添えました。保存値と AI の抽出指示は変わりません（2026-11-09）。
  Verification cards now always show the original SQ text and conditions for RoB 2, ROBINS-I and QUADAS-3, with reference translations in Japanese UI and meanings for abbreviated answers. Stored values and AI extraction instructions are unchanged (2026-11-09).

- 合格基準と AI・人の比較を偽陽性・偽陰性・誤分類の割合に改称し、数え方と設定値の方向を表示しました。入力欄は前の版、なければ正確度 92%・偽陽性の割合 3% から始まります。CSV 列名は `wrong_value → misclassification`、`fabrication → false_positive`、`omission → false_negative`、`wrong_value_rate → misclassification_proportion`、`fabrication_rate → false_positive_proportion`、`omission_rate → false_negative_proportion` に変更しました。旧列名を読む R コードは更新が必要です。分類と計算方法は変わりません（2026-11-09）。
  Acceptance criteria and AI vs human comparisons now use false-positive, false-negative and misclassification proportions, with counting definitions and threshold directions. Drafts start with the previous version, or accuracy 92% and false-positive proportion 3%. CSV columns were renamed: `wrong_value → misclassification`, `fabrication → false_positive`, `omission → false_negative`, `wrong_value_rate → misclassification_proportion`, `fabrication_rate → false_positive_proportion`, and `omission_rate → false_negative_proportion`. R code reading the old columns needs updating. Classification and arithmetic are unchanged (2026-11-09).

## v0.29.0（2026-11-09）

### その他の変更 / Other changes
- 上部の「ヘルプ」を、画面の「?」と同じく、ヘルプ・動画・ツアー・AI への相談を選べる吹き出しで開くようにしました（2026-11-09）。  
  The top “Help” link now opens the same popover as the screen’s “?”, with options for help, videos, tours, and AI help (2026-11-09).
- リリースの手順の検査で、Anthropic の推論の強さの既定、ヘルプ相談の固定モデル、temperature も監視するようにしました。前回のリリースから変わったのにこのファイルが更新されていなければ止まります（2026-11-08）。  
  The release check now also watches the default Anthropic reasoning effort, the fixed models used for help consultation and temperature, and stops when one of them has changed since the previous release and this file has not been updated (2026-11-08).
- 担当セットで、割り振り済みの文献も 1 件ずつ別のセットへ移せるようにしました。「分け直す」の確認文に、キャリブレーションの文献も無作為に選び直されることを書きました（2026-11-09、#460）。  
  Assigned studies can now be moved to another review set one at a time. The “Split again” confirmation now explains that calibration studies are also randomly selected again (2026-11-09, #460).

## v0.28.0（2026-11-08）

### その他の変更 / Other changes
- 同意画面の Gemini の無料枠の説明を Gemini API 追加利用規約の原文の範囲にそろえました。同意済みの方にも、次の AI 機能の実行前に 1 回だけ確認を出し直します（2026-11-07、#381）。  
  Aligned the Gemini free tier explanation in the consent notice with the scope of the Gemini API Additional Terms of Service. Users who already agreed will see the notice once again before their next AI feature (2026-11-07, #381).
- AI 抽出の合格基準をパイロット前に決め、版ごとに記録・判定できるようにしました。結果を R セットに出力し、Methods 文案にも基準と結果を追加します（2026-11-07、#382）。  
  Added versioned acceptance criteria for AI extraction before the pilot, with evaluation results in the R set and criteria and results in the Methods text (2026-11-07, #382).
- 文献取り込みで Drive からのコピーに失敗したとき、進捗の表示に Google が返した理由（例 `appNotAuthorizedToFile`）を添え、診断ログ（ApiErrorLog タブ）にも記録するようにしました（2026-11-07、issue #279）。  
  When copying from Drive fails during document import, the progress display now includes the reason returned by Google (e.g. `appNotAuthorizedToFile`), and the failure is also recorded in the diagnostic log (ApiErrorLog tab) (2026-11-07, issue #279).
- 判定時に見ていた AI の値と根拠 ID、引用の AI 再特定のログ・モデル・プロンプト版を記録し、audit.csv に出力します（2026-11-07）。
  Record the AI value and evidence IDs seen at decision time, plus the log, model and prompt version of AI quote relocation, and export them in audit.csv (2026-11-07).
- 裁定値の出所と AI の値を accept した側の採用を Decisions・audit.csv に記録し、2 人とも AI を見ながら検証した研究を一致度カードと summary CSV で示します（2026-11-07）。
  Record the source of consensus values and adopted AI accepts in Decisions and audit.csv, and identify studies where both reviewers viewed AI values in the agreement card and summary CSV (2026-11-07).
- ダッシュボードに AI と人の抽出の比較を追加。一致・誤った値・作り話・欠けを独立比較と最終値の種類別に集計し、集計とセル一覧の CSV を保存できます（2026-11-07、#383）。  
  Added dashboard comparisons of AI and human extraction, separating matches, wrong values, fabrications and omissions by independent reviewers and final-value type, with summary and cell CSV downloads (2026-11-07, #383).
- 公開の変更履歴（このファイル）を作り、利用規約とヘルプから変更の告知先として案内するようにしました。リリースの手順で、既定モデル・プロンプトの版数・推論の強さの既定が前回のリリースから変わったのにこのファイルが更新されていなければ止まるようにしました。  
  Added this public changelog and named it in the terms of service and the help page as the place where changes are announced. The release procedure now stops when the default model, a prompt version or the default reasoning effort has changed since the previous release and this file has not been updated.

- 最初のログインの前に、メールアドレスの用途と自分の Drive・Sheets への保存を告知し、同意を記録するようにしました。ログイン済みの方には、次にプロジェクト選択ページを開いたときに 1 回だけ確認を出します（2026-11-07、#381）。  
  Before the first sign-in, a notice explains how your email address is used and that data is saved in your own Drive and Sheets, and your consent is recorded. Users who are already signed in will see the notice once when they next open the project page (2026-11-07, #381).

- 選択肢の提案で送るパイロットの抽出値を同意画面とプライバシーポリシーに書き、送った全文を他の AI 機能と同じく Drive の記録に残すようにした。同意済みの人にも、次の AI 機能の前に 1 回だけ確認を出し直す（2026-11-08、#381）。  
  Disclosed the pilot extraction values sent when suggesting choices in the consent notice and privacy policy, and save the full payload in Drive logs like other AI features. Users who already agreed will see the notice once again before their next AI feature (2026-11-08, #381).
- 論文への質問の注意に、探索的・補助的な使い方のための機能であることを足した（2026-11-08、#381）。  
  Added a notice that asking a paper is meant for exploratory, supplementary use (2026-11-08, #381).
- RoB の判定の提案が、まだ確かめていない AI の回答から計算されているときに、その旨を表示するようにした（2026-11-08、#381）。  
  Added a note when a RoB judgement suggestion is computed from AI answers that have not yet been verified (2026-11-08, #381).

## v0.23.0（2026-10-26）

### AI の結果に影響する変更 / Changes that affect AI output
- extract-data プロンプトを版数 13 にしました。アウトカムの抽出を、その研究自身の結果に限る規則を足しました（2026-10-26、#417）。  
  extract-data prompt version 13: added a rule that limits outcome extraction to the study's own results (2026-10-26, #417).

## v0.21.0（2026-10-21）

### AI の結果に影響する変更 / Changes that affect AI output
- draft-schema プロンプトを版数 3 にしました。表のデザインの AI ドラフトで、カテゴリ集計の項目を選択肢（enum、unclear 付き）で提案させます（2026-10-21、#402）。  
  draft-schema prompt version 3: the AI schema draft proposes categorical items as enums with an "unclear" option (2026-10-21, #402).
- draft-schema プロンプトを版数 4 にしました。プロトコルとサンプル論文から群間比較と群別の数値データの有無を判断し、どちらも無ければ群（arm）と結果（outcome_result）の項目を作りません（2026-10-21、#412）。  
  draft-schema prompt version 4: the draft decides from the protocol and sample papers whether there are group comparisons and per-arm numeric data, and creates no arm or outcome_result items when there are none (2026-10-21, #412).
- suggest-enum プロンプト（版数 1）を追加しました。自由記述の項目を、AI の提案する選択肢に変えられます（2026-10-21、#406）。  
  Added the suggest-enum prompt (version 1), which proposes allowed values to turn a free-text item into a choice list (2026-10-21, #406).

## v0.20.0（2026-10-21）

### AI の結果に影響する変更 / Changes that affect AI output
- 集計方法: 裁定（S12）で、両者とも空のセルを一致に数えないようにしました。一致度レポートは、2 名とも検証を終えた研究だけを数え、外した件数を示します。パイロットの「未判定の論文」の数え方も直しました（2026-10-21、#391）。  
  Counting: in adjudication (S12), cells left empty by both reviewers are no longer counted as agreement. The agreement report counts only studies that both reviewers have finished verifying and shows how many were left out. The count of unreviewed papers in the pilot was also corrected (2026-10-21, #391).

## v0.18.0（2026-10-16）

### AI の結果に影響する変更 / Changes that affect AI output
- 推論の強さ: Gemini 3 系のモデルへ推論の強さ（thinkingLevel）を送るようにし、Options で未設定のときの既定を low にしました。それまで Gemini には推論の強さを送らず、モデル側の既定で動いていました（2026-10-16、#370）。  
  Reasoning effort: Gemini 3 models are now sent a reasoning effort (thinkingLevel), and the default when Options leaves it unset is low. Before this, no reasoning effort was sent to Gemini and the model's own default applied (2026-10-16, #370).
- 費用の見積もり: 単価表に無いモデルの費用を、OpenRouter から取得した単価で見積もるようにしました（2026-10-16、#371）。  
  Cost estimates: the cost of models missing from the price table is now estimated from prices fetched from OpenRouter (2026-10-16, #371).

## v0.13.0（2026-10-05）

### AI の結果に影響する変更 / Changes that affect AI output
- extract-data プロンプトを版数 11 にしました。outcome_result だけのバッチでも、群のキーを番号にします（2026-10-04、#302）。  
  extract-data prompt version 11: arm keys are numbered even in batches that contain only outcome_result items (2026-10-04, #302).
- extract-data プロンプトを版数 12 にしました。複数選択の項目を選択肢ごとの引用つきで抽出し、すべての引用に節の見出しを持たせます（2026-10-04、#308）。  
  extract-data prompt version 12: multi-select items are extracted with a quote per selected option, and every quote carries its section heading (2026-10-04, #308).
- 集計方法: 一致率と κ のカテゴリに複数選択の正準化を掛け、一致の判定と数え方をそろえました（2026-10-04、#308）。  
  Counting: agreement rates and kappa now normalize multi-select answers, so they count agreement the same way the cell comparison does (2026-10-04, #308).

## v0.12.0（2026-10-04）

### AI の結果に影響する変更 / Changes that affect AI output
- 既定モデル: 工場出荷の既定モデルを `gemini-3.5-flash` から `gemini-3.8-flash` に切り替えました。実データ抽出ベンチマーク（2026-09-21 の run、各 1 反復）で、項目正確度 75.4% 対 72.5%（差は誤差の範囲）、1 論文の費用 0.07 対 0.23 USD、応答時間 32 対 75 秒でした（2026-10-04、#296）。Options で既定モデルを設定済みの利用者には影響しません。  
  Default model: the factory default changed from `gemini-3.5-flash` to `gemini-3.8-flash`. In the real-data extraction benchmark (run of 2026-09-21, one replicate each), item accuracy was 75.4% vs 72.5% (within noise), cost per paper USD 0.07 vs 0.23, and response time 32 vs 75 seconds (2026-10-04, #296). Users who set a default model in Options are not affected.
- 引用の照合: 引用全体の照合に失敗したとき、改行や省略記号で断片に分け、すべての断片が照合できれば複数の引用として保存するようにしました。照合の成否（anchor_status）の集計が変わります。プロンプトと版数は変えていません（2026-10-04、#296）。  
  Quote anchoring: when a whole quote fails to anchor, it is split at line breaks and ellipses, and saved as several quotes if every fragment anchors. This changes anchor_status counts. The prompt and its version were not changed (2026-10-04, #296).

## v0.11.0（2026-09-30）

### AI の結果に影響する変更 / Changes that affect AI output
- extract-data プロンプトを版数 10 にしました。最大引用数（max_quotes）を持つ項目で、複数の引用を返せるようにしました（2026-09-30、#276）。  
  extract-data prompt version 10: items with max_quotes can return several quotes (2026-09-30, #276).
- ask-paper プロンプト（版数 1）を追加しました。論文への質問パネルで、1 研究の本文だけを文脈に、照合済みの引用つきで回答します（2026-09-30、#273）。  
  Added the ask-paper prompt (version 1), used by the question panel to answer from one study's full text with anchored quotes (2026-09-30, #273).
- 費用の見積もり: プロンプトキャッシュのヒット分を費用の概算に反映し、同じ研究のバッチを順に送るようにしました（2026-09-03、#257）。  
  Cost estimates: prompt-cache hits are reflected in the cost estimate, and batches of the same study are sent one after another (2026-09-03, #257).

## v0.7.0（2026-08-03）

### AI の結果に影響する変更 / Changes that affect AI output
- extract-data プロンプトを版数 9 にしました。版数 8 で入れた図表の高精度読み取りモードを撤去しました。実データのベンチマークで正確度の改善がほぼ無く（全体 +0.2 ポイント）、入力トークンが 56%、費用が 14% 増えたためです（2026-07-29、#206）。  
  extract-data prompt version 9: removed the high-accuracy figure and table reading mode added in version 8. In the real-data benchmark it barely improved accuracy (+0.2 points overall) while raising input tokens by 56% and cost by 14% (2026-07-29, #206).
- 推論の強さ: Options で既定の推論の強さを設定できるようにしました。未設定のときは各プロバイダの従来の挙動のままです（2026-08-02、#213）。  
  Reasoning effort: a default reasoning effort can be set in Options. When it is unset, each provider behaves as before (2026-08-02, #213).

## v0.5.0（2026-07-23）

### AI の結果に影響する変更 / Changes that affect AI output
- extract-data プロンプトを版数 8 にしました。図表の高精度読み取りモード（ページ画像の添付）を追加しました（2026-07-22、#178）。v0.7.0 で撤去しています。  
  extract-data prompt version 8: added a high-accuracy figure and table reading mode that attaches page images (2026-07-22, #178). Removed in v0.7.0.

## v0.4.0 まで / Up to v0.4.0（2026-07-21 以前 / before 2026-07-21）

v0.1.0（ストアでの一般公開は 2026-07-12）から v0.3.0 までの各版の境目は記録がそろっていないため、ここでは日付で示します。いずれも v0.4.0（2026-07-21）には入っています。

The boundaries between v0.1.0 (publicly released on the store on 2026-07-12) and v0.3.0 are not fully recorded, so these changes are listed by date. All of them are included in v0.4.0 (2026-07-21).

### AI の結果に影響する変更 / Changes that affect AI output
- extract-data プロンプト版数 1: 最初の版（2026-07-03、#7）。  
  extract-data prompt version 1: first version (2026-07-03, #7).
- 既定モデル: 工場出荷の既定モデルを `gemini-3.5-flash` に決めました。それまでは工場出荷の既定が無く、Options か画面でモデルを指定していました。実データ抽出ベンチマーク（2026-07-06）で項目正確度が最良だったためです（2026-07-06、#9）。  
  Default model: the factory default was set to `gemini-3.5-flash`. Before this there was no factory default, and the model had to be chosen in Options or on screen. It had the best item accuracy in the real-data extraction benchmark of 2026-07-06 (2026-07-06, #9).
- extract-data プロンプト版数 2: 抽出を研究（study）単位にしました（2026-07-09、#23）。  
  extract-data prompt version 2: extraction became per study (2026-07-09, #23).
- extract-data プロンプト版数 3 と 4: スキャン PDF を画像として読む経路（pdf_native）と、座標によるハイライトを追加しました（2026-07-12、#57）。  
  extract-data prompt versions 3 and 4: added the pdf_native path that reads scanned PDFs as images, and coordinate-based highlights (2026-07-12, #57).
- extract-data プロンプト版数 5: プロンプトの並びを変え、論文をまたいで共有できる前半（キャッシュが効く部分）を作りました（2026-07-12、#91）。  
  extract-data prompt version 5: reordered the prompt so that a shared prefix can be cached across papers (2026-07-12, #91).
- extract-data プロンプト版数 6: 群（arm）の取りこぼしを防ぐため、末尾に網羅の指示を足しました（2026-07-13、#104）。  
  extract-data prompt version 6: added a completeness instruction at the end to prevent missed arms (2026-07-13, #104).
- relocate-quote プロンプト版数 1: 照合できなかった引用を AI で探し直す機能を追加しました（2026-07-13、#101）。  
  relocate-quote prompt version 1: added AI re-location of quotes that failed to anchor (2026-07-13, #101).
- draft-schema プロンプト版数 2: スキーマのドラフトをレビューの種類に合わせるようにしました（2026-07-19、#157）。  
  draft-schema prompt version 2: the schema draft adapts to the review type (2026-07-19, #157).
- extract-data プロンプト版数 7 と relocate-quote プロンプト版数 2: 原文の言語を保つ指示を足しました（日本語の論文への対応）（2026-07-20、#160・#162）。  
  extract-data prompt version 7 and relocate-quote prompt version 2: added instructions to keep the source language, for Japanese papers (2026-07-20, #160 and #162).
