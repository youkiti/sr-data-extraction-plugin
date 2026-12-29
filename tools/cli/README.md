# コマンドラインでプロジェクトを準備する

当面は本人用です。拡張の画面を開かずに、新規作成、PDF の追加、状況の確認ができます。
AI 抽出や判定は拡張の画面で行います。

## 準備

リポジトリのルートで、package.json の engines に合う Node.js を使って `npm ci` を実行します。
手元のファイルを検査するだけなら、ここまでで使えます。

Google に接続するには、**拡張と同じ Google Cloud プロジェクト**を開きます。
Google Auth Platform の「クライアント」で OAuth クライアントを作ります。
種類は「デスクトップ アプリ」を選びます。
ファイルへの許可は Google Cloud プロジェクト、利用者、ファイルの組で決まります。
別のプロジェクトで作ると、CLI で作ったものを拡張で開く場合も、その逆も、改めて許可が必要になります。

リポジトリ直下の `.env` に次の 2 行を加え、右辺に発行された値を入れます。
シェルで設定済みの値が優先されます。

```dotenv
CLI_OAUTH_CLIENT_ID=
CLI_OAUTH_CLIENT_SECRET=
```

シークレットや資格情報はコミットせず、チャットや issue にも貼らないでください。
初回はブラウザで Google にログインします。メールアドレスの参照と、許可したファイルへのアクセスの両方を許可します。
ブラウザが起動しないときは、端末に出た認可 URL を同じパソコンのブラウザで開きます。

更新用トークンとクライアント ID、許可範囲、保存日時は `~/.sr-data-extraction-plugin/cli-credentials.json` に保存します。
ファイルの権限は 0600 です。`SRDE_CLI_CREDENTIALS_PATH` で保存先を変えられます。
アカウントを切り替えるときはこのファイルを削除し、次の実行時にログインし直します。
Google 側の許可も取り消す場合は Google アカウントの接続管理を使います。

## 使い方

```sh
node tools/cli/run.mjs --help
node tools/cli/run.mjs create --title "睡眠の研究" --pdf ./papers --protocol plan.docx --schema fields.csv --dry-run
node tools/cli/run.mjs create --title "睡眠の研究" --pdf ./papers --protocol plan.docx --schema fields.csv
node tools/cli/run.mjs import "<ID または URL>" --pdf ./additional
node tools/cli/run.mjs status "<ID または URL>"
node tools/cli/run.mjs status "<ID または URL>" --json
```

`<ID または URL>` には作成結果の `url` または `spreadsheet_id` を指定します。
`npm run cli -- <コマンド>` でも同じことができます。
別のフォルダにいるときは run.mjs のパスを指定します。入力の相対パスは起動した場所から解決します。
JSON だけを受け取るには Node で直接実行するか、`npm run --silent cli -- status "<ID または URL>" --json` を使います。

- `create` は `--title` が必須です。Google ドライブの SR Data Extraction 配下にプロジェクトのフォルダを作り、スプレッドシートと各サブフォルダを用意します。出力の `url` を拡張のプロジェクトを開く欄に貼れます。
- `--protocol` は UTF-8 の Markdown（.md、.markdown）または .docx です。本文を raw_protocols に保存し、版を記録します。`--schema` には画面から書き出した CSV または JSON を指定します。プロトコルが必要です。読み込んだ表のデザインはそのまま確定します。
- `import` は既存のプロジェクトに文献を追加します。`--pdf` が必須です。新規作成時は省略できます。ファイル 1 本かフォルダを指定します。フォルダ直下の PDF を名前順に読みます。同じ内容は飛ばします。原本のコピーは documents に、抽出できた本文は extracted_texts に保存します。PDF ごとに試験と文献を記録します。20 ページを超えても全ページを取り込みます。後で文献一覧の「ページを指定し直す」から変更できます。
- `status` は文献数、プロトコルと表のデザインの版、抽出と判定の件数を読みます。Drive と Sheets には書き込みません。`--json` で機械処理用の JSON を出します。

`import` と `status` には、Google スプレッドシートの「コピーを作成」で複製したシートは指定できません。元のプロジェクトを使う場合は、Meta に記録された ID を指定してください。

## 手元の検査と終了コード

`create` と `import` は、通常実行でも `--dry-run` でも、手元の検査で PDF の全ページの本文を読み出します。本文のない画像だけの PDF も取り込めます。

`create` と `import` に `--dry-run` を付けると、ファイル名、PDF のページ数、プロトコルの文字数、項目数、アウトカム数を確認できます。
.env や資格情報は読みません。Google には接続しません。
ID や URL の形式は検査します。プロジェクトの存在、アクセス権、取り込み済み PDF との重複、保存の成否は分かりません。

| 終了コード | 意味 |
| --- | --- |
| 0 | 成功。全件が重複で飛ばされた場合も含む |
| 1 | 失敗。一部の PDF の失敗も含む |
| 2 | 引数の誤り、または OAuth クライアントの設定不足 |

## 途中で失敗したら

手元の検査で問題があれば、何も作らずに止まります。表示されたファイルを直してください。
個別の PDF のコピーや本文抽出に失敗しても、残りの PDF とプロトコル、表のデザインの処理は続きます。
一括保存などで停止したときは、表示された段階と件数、版を確認します。

`create` を再実行すると別のプロジェクトができます。
表示された URL から画面で続きを行うか、作りかけのフォルダをゴミ箱へ移してからやり直します。
応答が届かなくても Google 側では作成済みのことがあります。ID がない場合は Google ドライブの SR Data Extraction フォルダを確認します。
`import` は再実行前に文献一覧で取り込み済みのファイルを確認します。
シートを開けない場合は ID、アカウント、Google Cloud プロジェクトを確認し、拡張で一度開いて許可してください。
