# 操作解説動画 制作パイプライン

SR Data Extraction Plugin の操作解説動画（YouTube 公開用）を、Playwright による自動収録 +
VOICEVOX による自動音声合成 + ffmpeg による自動合成で作るためのパイプライン。
姉妹リポジトリ [tiab-review-plugin/video](https://github.com/youkiti/tiab-review-plugin/tree/main/video)
からの移植（同一著者・MIT ライセンス）で、本拡張固有の適応点は
[REQUIREMENTS.md §5](./REQUIREMENTS.md#5-tiab-review-pluginvideo-からの適応点pr1) を参照。

> **現状**: 実チャプター 01〜14（約 16 分）とデモビルド層（`dist-demo/`）まで実装済み。
> 初版は v0.6.0 時点の画面で収録し、YouTube へ公開済み（https://youtu.be/huPK6wk-YZk ）。
>
> **動画を作り直す前に、必ず下の「制作の勘所（DO / DON'T）」の節を読むこと。**
> 初版で実際に踏んだ失敗（日本語が中華フォントで描画される・撮り直したつもりが撮れていない・
> webm が壊れたまま合成される 等）と、その確認コマンドをまとめてある。どれも気づかないまま
> 最後まで進んでしまう種類の失敗で、16 分ぶんの撮り直しに直結する。

## ディレクトリ構成

```
video/
├── REQUIREMENTS.md    要件定義書
├── README.md          本書
├── scenes/            Playwright シーンスクリプト（video/scripts/record.mjs が読み込む）
│   ├── examples/       スモーク / デモ確認用シーン（シーン番号 00。record.mjs の一括収録対象外）
│   └── lib/            共通ヘルパー（gestures.mjs / pacing.mjs / cursor.mjs / zoom.mjs）
├── narration/          ナレーション原稿（日本語、チャプターごとに1ファイル）
├── subtitles/          英語字幕ソース（narration と対になるチャプターごとに1ファイル）
├── assets/             タイトルカード・エンドカード・サムネイルテンプレート等の静的素材
├── scripts/            パイプライン本体（Node.js ESM, .mjs）
│   ├── config.mjs       共通設定（パス・解像度・VOICEVOX/ffmpeg 接続先・収録対象拡張ディレクトリの解決 等）
│   ├── record.mjs       収録（シーン → video/build/scenes/<NN-slug>/）
│   ├── tts.mjs           音声合成（原稿 → video/build/audio/<NN-slug>/）
│   ├── assemble.mjs      合成（build/ 一式 → 最終動画・チャプター・字幕・説明文・サムネイル）
│   ├── setup.sh          環境セットアップ（冪等）
│   └── lib/              パーサ・ffmpeg ラッパー等の共通ユーティリティ
├── tools/              ffmpeg / VOICEVOX の実体（git 管理外。setup.sh が展開）
└── build/              生成物（git 管理外。.gitignore 済み）
```

## 前提環境

- Node.js `^22.22.2 || ^24.15.0 || >=26`（`package.json` の `engines` 参照）
- Linux + [xvfb](https://www.x.org/releases/X11R7.6/doc/man/man1/Xvfb.1.xhtml)（拡張機能を読み込んだ Chromium
  をヘッド付きで動かして収録するため。収録コマンドは常に `xvfb-run` 経由で実行する）
- Python3 + [py7zr](https://pypi.org/project/py7zr/)（`pip install py7zr`）
  （VOICEVOX エンジンの配布形式が 7z のため、`video/scripts/setup.sh` の展開に使用）
- 日本語フォント（Noto Sans JP 等）。無いと fontconfig が中国語フォントにフォールバックし、
  収録した動画の日本語が中華フォントで描画されてしまう。`npm run video:setup` が導入まで面倒を見る
- ネットワーク到達性（初回セットアップ時のみ。Playwright の Chromium、ffmpeg、VOICEVOX
  エンジン、日本語フォントをダウンロードする）
- 収録対象の拡張機能ビルド（通常は `npm run build:demo` の `dist-demo/`。後述の
  「収録対象ディレクトリ」参照）

## 使い方（基本の4ステップ）

```bash
# 0. 環境セットアップ（セッションごとに必要。冪等なので再実行しても安全）
npm run video:setup

# 1. デモ論文 PDF の生成 + 収録用デモビルド
npm run video:fixtures
npm run build:demo

# 2. シーン収録（Playwright + xvfb）
xvfb-run -a -s "-screen 0 1920x1080x24" npm run video:record

# 3. ナレーション音声合成（VOICEVOX エンジンが起動していること）
npm run video:tts

# 4. 最終合成（動画結合・チャプター・字幕・説明文・サムネイル生成）
npm run video:assemble
```

生成物は `video/build/` 配下にまとまる（後述）。

**注意**: `npm run video:record` （引数無し）は `video/scenes/` 直下の `*.mjs`（実チャプター 01〜14）
だけを対象にし、`scenes/examples/` 配下は対象外にする設計のため、スモークシーンは含まれない。
スモークシーンを収録するには次のように明示的にファイル名を指定する。

```bash
xvfb-run -a -s "-screen 0 1920x1080x24" node video/scripts/record.mjs 00-smoke
```

`--headless` を付けると、ブラウザーの画面を表示せずに収録できます。
「途中で開いて相談する」の無音シーンは一括収録の対象外です。デモビルドを用意して個別に収録します。

```bash
node video/scripts/record.mjs 00-open-early --headless
```

### 収録対象の拡張ディレクトリ（`EXT_DIST_DIR`）

`scripts/config.mjs` の `resolveExtensionDir()` が、以下の優先順位で収録対象ディレクトリを
解決する（tiab-review-plugin の `dist-demo/` 固定からの適応点。詳細は
[REQUIREMENTS.md §5-1](./REQUIREMENTS.md)）。

1. 環境変数 `EXT_DIST_DIR`（明示指定。存在しなければエラー）
2. `<repo>/dist-demo`（`npm run build:demo` の出力。存在すればこちらが優先される。通常はこれを使う）
3. `<repo>/dist`（`npm run dev` / `npm run build` の出力）

いずれも見つからない場合は `npm run build:demo` / `npm run dev` の実行を促すエラーで落ちる。

### ffmpeg / ffprobe の実行ファイル指定

`video/scripts/setup.sh` が `video/tools/` 配下に展開した場合、`config.mjs` は
**環境変数 → PATH 上のコマンド** の順でしか自動解決しないため、`video/tools/` に置いた
バイナリを使うときは明示的に環境変数を指定する（`setup.sh` 実行時にも案内が表示される）。

```bash
export FFMPEG_PATH="$(pwd)/video/tools/ffmpeg-master-latest-linux64-gpl/bin/ffmpeg"
export FFPROBE_PATH="$(pwd)/video/tools/ffmpeg-master-latest-linux64-gpl/bin/ffprobe"
```

### Playwright の Chromium 実行ファイル指定

既定では `/opt/pw-browsers/chromium` があればそれを使い、無ければ Playwright 標準の解決
（開発機で `npx playwright install chromium` 実行後に使われるパス）にフォールバックする。
別の場所を明示したい場合は `PLAYWRIGHT_CHROMIUM_PATH` を設定する。

### VOICEVOX エンジンの接続先

既定は `http://127.0.0.1:50021`、話者は四国めたん（ノーマル・話者ID 2）。変更する場合は
`VOICEVOX_URL` / `VOICEVOX_SPEAKER` を環境変数で指定する。

## 制作の勘所（DO / DON'T）

初版（v0.6.0 / 全 14 章）を作る過程で実際に踏んだ失敗と、その対処。**次に動画を作り直す人は
まずここを読むこと。** どれも「気づかないまま最後まで進んでしまう」種類の失敗で、
16 分ぶんの撮り直し（30〜40 分）に直結する。

### 収録を始める前

- **DO: 日本語フォントが入っているか確認する。** 収録用コンテナに日本語フォントが無いと、
  Chromium は中国語フォント（WenQuanYi Zen Hei = 文泉驛正黑）で日本語を描画する。字形が
  中国語になるだけでレイアウトは崩れないため、**完成後に見返すまで気づかない**。初版では
  全 14 章を撮り終えてから発覚し、丸ごと撮り直した。`npm run video:setup` が Noto Sans JP を
  導入するが、念のため自分の目で確かめる。

  ```bash
  fc-match -s "sans-serif:lang=ja" | head -1   # Noto Sans JP が返れば OK
  ```

  なお `src/styles/tokens.css` の指定（Hiragino → Noto Sans JP → Yu Gothic UI → sans-serif）は
  正しく、実機の macOS / Windows 利用者には起きない。**収録環境固有の問題なので `src/` は直さない。**

- **DO: 原稿 → TTS → 収録の順を守る。** `scenes/lib/pacing.mjs` の `loadCueDurations()` は
  `video/build/audio/<key>/index.json`（`tts.mjs` の出力）を読んで各 cue の実尺を得ている。
  音声を作る前に収録すると、シーン側が待つべき秒数を知らないままナレーションと画面がずれる。

- **DO: 原稿を書く前に実際の画面を見る。** デモビルドを起動してスクリーンショットを撮り、
  何が表示されるかを確認してから書く。セレクタも実 DOM から取る。

### 原稿の書き方

- **DON'T: 画面に映らないものを「これが〜です」と説明しない。** デモビルドは OAuth 画面を
  出せないので、ログイン手順は「拡張アイコンをクリックすると、**この**プロジェクト選択画面が
  新しいタブで開きます。初回はここで『Google でログイン』を押し…」のように、**映っている画面を
  起点に**説明する。映っていない画面を指して断定すると視聴者が混乱する。

- **DON'T: 章の内容を重複させない。** 初版では第 2 章（準備）と第 13 章（設定）がどちらも
  設定画面の話になりかけた。02 は「初回セットアップとして API キーを入れる」、13 は
  「接続方式・レート制限・表示言語といった設定画面そのものの機能」と役割を分けた。
  新しい章を書く前に、隣接する章の原稿を読むこと。

- **DO: 略語の読みを VOICEVOX に確認させる。** 実測では SR → エスアール、BYOK → ビーワイオーケー、
  API → エーピーアイ と正しく読まれたので書き下しは不要だったが、不安な語は確認する。

  ```bash
  curl -sS -X POST "http://127.0.0.1:50021/audio_query?speaker=2&text=$(python3 -c "
  import urllib.parse; print(urllib.parse.quote('確認したい文'))")" \
    | python3 -c "import json,sys; q=json.load(sys.stdin); print(''.join(m['text'] for ap in q['accent_phrases'] for m in ap['moras']))"
  ```

### デモデータの設計（`src/demo/`）

- **DON'T: 実在の論文に架空の抽出値を紐づけない。** 初版では実在論文（CC BY）のタイトルと DOI を
  出しつつ本文と抽出値は創作、という状態を一度作ってしまった。公開動画で実在の著者に架空データが
  紐づくのは不可であり、実 PDF が手に入った環境では quote が本文と一致せずハイライトも壊れる。
  **完全に架空の論文を自作**し、本文と quote を同じ正典（`src/demo/paperData.mjs`）から
  生成することで「両者がずれ得る構造」自体を無くしてある。

- **DO: 章ごとに study の役割を分ける。** 1 つの study で何もかも見せようとすると衝突する。
  実例: ダッシュボードの進捗は**ログイン中ユーザー自身の判定行のみ**を数える
  （`features/verification/dashboard.ts`）一方、κ の自動ペア確定は human 系 annotator が
  **ちょうど 2 名**のときだけ成立する（`features/adjudication/pairResolution.ts`）。
  同じ study に owner の判定を足すと κ が自動表示されなくなる。現在は
  study 1 = 裁定と κ / study 2 = 群構成ゲートとライブ抽出 / study 3 = ダッシュボードと
  エクスポート警告、と分けてある。

- **DO: 見せたい機能が「成功する」ことを確認する。** 初版では quote 再配置の実演が
  「AI でも見つかりませんでした」で終わっていた。デモの LLM モックが `relocate-quote` skill の
  プロンプトに未対応だったため。**機能が失敗する絵をチュートリアルに載せない。**
  新しい機能を章に入れるときは、`src/demo/llmFixtures.ts` がその skill に対応しているか先に見る。

### シーンスクリプト

- **DO: 幅の狭い画面は `applyPageZoom` で拡大する。** `popup/popup.html` は 320px 固定幅なので、
  1920x1080 では画面の約 85% が空白になり文字が読めない。`scenes/lib/zoom.mjs` を使う
  （`video/scenes/03-project.mjs` が実例）。

- **DON'T: 拡大に `transform: scale` を使わない。** `zoom` はレイアウトに影響するプロパティなので
  `locator.boundingBox()` が拡大後の座標を返し、`gestures.mjs` のホバー計算がそのまま動く。
  `transform: scale` だと座標がずれる。

- **注意: 可視カーソルは `<html>` 直下にマウントしてある**（`scenes/lib/cursor.mjs`）。`body` に
  `zoom` を掛けると、`position: fixed` のカーソルの `translate` 量まで倍率がかかって描画位置が
  ずれるため（実測 clientX 約 950 → 描画 約 1730 = ちょうど 1.8 倍）。マウント先を変えないこと。

- **DO: マウス移動を伴う操作を各 cue に入れる。** ホバーが無いと視聴者はどこを見ればよいか
  分からない。`gestures.mjs` の `hoverSlow` / `hoverSequence` / `smoothWheel` を使う。

### 収録・合成

- **DO: 「撮り直した」を必ずファイルのタイムスタンプで確認する。** 初版では再収録したつもりが
  実際には走っておらず、古い映像のまま合成して「直った」と誤認する事故が起きた。総尺が
  ミリ秒まで一致していたら再収録されていない疑いが濃い。

  ```bash
  ls -la --time-style=+%H:%M:%S video/build/scenes/*/segment-0.webm
  ```

- **DO: 合成の前に全 webm の健全性を検査する。** 収録プロセスが途中で止まると webm が
  finalize されず、ファイルサイズはあるのに `ffprobe` が再生時間を返さない状態になる
  （`assemble.mjs` がそのシーンで失敗する）。該当章だけ撮り直せばよい。

  ```bash
  for d in video/build/scenes/*/; do
    dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$d/segment-0.webm")
    [ "$dur" = "N/A" ] || [ -z "$dur" ] && echo "❌ 壊れている: $d"
  done
  ```

- **DO: 一過性の収録エラーはリトライする。** `Target.createTarget: Failed to open a new tab`
  （Chromium 起動直後）や、一時プロファイル削除の `ENOTEMPTY` が稀に出る。`record.mjs` は
  シーン単位で自動リトライし、後片付けの失敗では異常終了しないようにしてあるが、それでも
  落ちた場合は該当章だけ再実行すれば通る。

- **注意: シーン番号 `00` は `scenes/examples/` 予約。** `assemble.mjs` が `00-` 始まりを最終動画から
  自動除外する（除外時はログに出る）。`video/build/` は git 管理外で毎回消えるとは限らないため、
  過去のスモーク収録が残っていても本編に混入しない。

- **DO: 1 章だけ直したいときは該当章だけ収録し直す。** `assemble.mjs` は毎回 `video/build/` 全体から
  作り直すので、`record.mjs 09` → `assemble.mjs` で済む。原稿を変えた章は `tts.mjs 09-verify` も回す
  （本文ハッシュが一致する cue は自動でスキップされる）。

### 完成後

- **DO: 章ごとにフレームを切り出して目視確認する。** 「収録が成功した」と「その章の説明対象が
  実際に映っている」は別物。`timeline.json` に各 cue の絶対時刻が入っているので、確認したい
  cue の時刻でフレームを抜く。

  ```bash
  ffmpeg -ss 722 -i video/build/final.mp4 -frames:v 1 /tmp/check.png
  ```

- **注意: 完成品は 16 分で約 50 MB。** 30 MB 制限のある経路で受け渡すときは、再エンコードせず
  （`-c copy`）チャプター境界で分割する。画質を落とすと 1080p の文字が読めなくなる。

  ```bash
  ffmpeg -i final.mp4 -t 531 -c copy part1.mp4
  ffmpeg -ss 531 -i final.mp4 -c copy part2.mp4
  # 結合: printf "file 'part1.mp4'\nfile 'part2.mp4'\n" > parts.txt
  #       ffmpeg -f concat -safe 0 -i parts.txt -c copy final.mp4
  ```

## シーンを1本だけ再収録する

機能追加時などにチャプター1本だけを更新したい場合、対象シーンの `video/scenes/NN-slug.mjs`
（と、必要なら `video/narration/NN-slug.md` / `video/subtitles/NN-slug.md`）だけを編集し、
以下のように収録対象を絞って再実行する。

```bash
xvfb-run -a -s "-screen 0 1920x1080x24" \
  node video/scripts/record.mjs 05-protocol

npm run video:tts -- 05-protocol         # 原稿を変更した場合のみ（未変更のcueは自動でスキップされる）
npm run video:assemble                   # 常に build/ 全体から再生成する
```

引数はシーンファイルのフルネーム（`05-protocol`）でも、番号部分（`05`）だけでも一致する。
引数を省略すると `video/scenes/` 直下（`examples/` は除く）・`video/narration/` 配下の
全ファイルが対象になる。

`tts.mjs` は原稿本文と話者IDのハッシュを `video/build/audio/<key>/index.json` に保存しており、
変更の無い cue は再生成をスキップする。`assemble.mjs` は毎回 `video/build/` 全体から作り直す
（各シーン mp4・最終 mp4・チャプター・字幕・説明文・サムネイルをすべて再生成する）。

## 可視マウスカーソル（tiab-review-plugin/video には無い新機能）

`scenes/lib/cursor.mjs` が、収録対象の全ページに擬似カーソル DOM 要素（矢印）を注入し、
`mousemove` に追従・クリック時にリップルアニメーションを表示する。`record.mjs` が
`browserContext` 生成直後に自動で組み込むため、シーンスクリプト側での追加配線は不要。
詳細（拡張ページの CSP に引っかからない理由等）は `cursor.mjs` 冒頭のコメントを参照。

## ナレーション原稿・字幕・シーンスクリプトの対応関係（CONTRACT）

1チャプター = 1シーンスクリプト（`video/scenes/NN-slug.mjs`）+ 1ナレーション原稿
（`video/narration/NN-slug.md`）+ 1英語字幕ソース（`video/subtitles/NN-slug.md`）が基本単位。
`NN` はチャプター番号（2桁ゼロ埋め）、`slug` はシーン名。

### ナレーション原稿の形式（`video/narration/NN-slug.md`）

```markdown
---
scene: "NN"
slug: slug-name
title: チャプタータイトル      # chapters.txt・description.txt に使われる
target_seconds: 90            # 目安秒数（パイプラインは参照のみ、強制はしない）
---

## cue 01
<!-- action: 画面操作の補足メモ（TTSには渡らない。HTMLコメントは自動で除去される） -->
実際にTTSで読み上げる本文。複数行に分けて書いても、合成時は半角スペースで
1つの発話として結合される。

## cue 02
...
```

### 英語字幕ソースの形式（`video/subtitles/NN-slug.md`）

ナレーション原稿と同じ `## cue NN` 形式。`title` 等の frontmatter は無くてもよい。
cue 番号（`n`）はナレーション原稿・シーンスクリプトの `ctx.cue(n)` と対応させる。

### シーンスクリプトの CONTRACT（`video/scenes/NN-slug.mjs`）

CONTRACT の全文と ctx API の詳細は `video/scripts/record.mjs` の先頭コメントに記載している
（実装時はそちらを一次情報として参照すること）。要点:

- `export default { id, slug, title, narration?, storageSeed?, async run(ctx) {...} }`
- `narration`（省略可）: 使用するナレーション原稿・字幕ソースのキー。省略時は `${id}-${slug}`。
  ナレーション無し（映像のみ）のシーンにしたい場合は `narration: null` を指定する。
- `storageSeed`（省略可）: 収録前に `chrome.storage.local` へ流し込む初期状態。ログイン画面を
  スキップしたい場合等に使う（デモビルド層が追加される後続 PR で本格的に使う想定。
  PR1 のスモークシーンはプロジェクト未選択状態のまま撮るため未使用）。
- `run(ctx)` の中で `ctx.openExtensionPage('app/app.html#/home')` のように拡張内ページを開き
  （本リポジトリ固有の適応点。tiab-review-plugin の `pageQuery` 方式は使わない）、
  `ctx.cue(n)` を呼んだタイミングが、そのナレーション cue の発声開始時刻の目安として
  記録される。`ctx.newSegment(page)` を呼ぶと、以後の `ctx.page`/`ctx.cue()`/`ctx.openExtensionPage()`
  は新しいタブを基準に切り替わる。

サンプル: [`video/scenes/examples/00-smoke.mjs`](./scenes/examples/00-smoke.mjs)（スモークテスト用。
専用の原稿 `narration/00-smoke.md` / `subtitles/00-smoke.md` で収録→TTS→合成の一連のパイプラインを
音声付きで最後まで通す）。`video/scenes/` 直下ではなく `examples/` サブディレクトリに置いているのは、
`record.mjs` のシーン列挙が拡張子 `.mjs` のファイルのみを対象とし、サブディレクトリを無視するため
（`npm run video:record` を引数無しで実行してもスモークテストは収録対象に含まれない）。
実際のチャプター01〜14のシーンは後続 PR で `video/scenes/NN-slug.mjs` として追加される
（このファイルを土台にしてよい）。

**シーン番号 `00` は examples/（スモークテスト等）専用の予約番号**であり、実チャプターには使わない
（実チャプターは 01〜14。REQUIREMENTS.md §3 参照）。`assemble.mjs` は `video/build/scenes/` 配下の
`00-` 始まりのシーンキーを最終動画の対象から自動的に除外する（`video/build/` は git 管理外で
毎回消えるとは限らないため、過去のスモーク収録が残っていても `final.mp4` に紛れ込まない）。

## タイミング精度についての注意

- `ctx.cue(n)` が記録するのは「その瞬間の壁時計時刻」を、アクティブなセグメント（ページ）が
  作られた瞬間からの相対秒数に変換した値。sub秒（1秒未満）オーダーの誤差が生じうる。
- `assemble.mjs` は各キューの音声を「その cue の想定発声時刻」と「直前の cue 音声終了 +
  最短間隔（`MIN_CUE_GAP_SEC` = 0.3秒）」の遅い方に配置するため、多少のタイミングのズレは
  自然に吸収される（早口で操作してもナレーションが重ならない）。
- ナレーション音声の合計がシーン映像より長くなった場合は、映像の最終フレームを複製して
  引き伸ばす（`tpad`）。逆に映像がナレーションより長い場合は、映像の自然な尺がそのまま使われる。

## 操作ツアーの解説動画（`npm run video:tours`）

撮影時の画面は 1600x900 とし、検証画面とナビが横に収まるようにする。各手順の画像は 1.5 秒待ってから撮り、PDF の描画と対象を画面内へ入れるスクロールが終わる時間を取る。

操作ツアー 1 本につき、短い解説動画を 1 本作る。映像は `tools/guide-tour-check/run.mjs` が手順ごとに残す画像、原稿は `src/lib/i18n/ja.app.ts` / `en.app.ts` のツアーのカード文言を使う。手書きのシーン・原稿から作る長編とは別の経路で、画面や文言を変えたら再生成で追従する。

```bash
npm run build:demo
npm run video:tours
npm run video:tours -- verify-basics
npm run video:tours -- --skip-capture verify-basics
npm run video:tours -- --silent verify-basics
npm run video:tours -- --lang en --silent verify-basics
```

- 既定は `getting-started`・`pilot-and-extract`・`verify-basics`・`dual-review`・`export-data` の 5 本。複数 ID も指定できる。
- 撮影にはデモビルドと通し検証用のブラウザ、画面作成には Playwright の Chromium、動画生成には ffmpeg が必要。Chromium の指定には `PLAYWRIGHT_CHROMIUM_PATH`、ffmpeg の指定には `FFMPEG_PATH` を使える。
- 日本語の読み上げには起動済みの **VOICEVOX** が必要。接続先・話者は `VOICEVOX_URL` / `VOICEVOX_SPEAKER` で設定する。接続できなければ失敗し、無音版には切り替えない。同じ文言・話者の音声はハッシュ付き WAV として保存し、再利用する。
- `--silent` は確認用で、公開する動画には使わない。日本語は毎秒 6 文字、英語は毎秒 15 文字、最短 3 秒で画面を表示し、無音の音声トラックを付ける。英語は日本語エンジンでは読ませないため、`--lang en` には `--silent` が必須。
- 題の画面のあと、画像の連番順に手順ごとの最初の 1 枚を使う。辞書にない補助画像・失敗画像は除き、画像のない手順は警告する。画面は 1920×1080 で、上に画像、下にツアー名・原文・手順番号を置く。読み上げ版の表示時間は音声長 + 前 0.5 秒・後 0.9 秒（フレーム境界に切り上げ）。
- 英字・記号は `video/scripts/tour-videos.mjs` の `READINGS` で音声だけ読み替え、字幕と画面は原文を保つ。**ツアーの文言に新しい英字・記号が入ったら `READINGS` に足すこと**。長い語から適用する。
- 撮影画像は `video/build/tours/<ID>/capture-ja/`・`capture-en/` に退避する。`--skip-capture` は指定言語の退避済み画像を優先する。退避前の既存画像は、日本語のみ `.tmp/guide-tour-check/` から利用できる（言語記録がなければ日本語として扱うため、日本語の画像であることを確認する）。英語は一度このコマンドで撮影してから再利用する。`check:tours` を別途再実行した後など、新しい画像に更新する際は `--skip-capture` を外す。
- 完成品は `video/build/tours/<ID>.mp4`・`<ID>.srt`・`<ID>-chapters.txt`。英語は `-en`、無音版は `-silent` を ID の後ろに付ける（例: `verify-basics-en-silent.mp4`）。字幕は各画面の開始から終了まで、章は `0:00 題` の形式。途中の PNG・MP4・WAV は `video/build/tours/<ID>/` に残す。
- 読み上げつきでは、`<ID>-chapters.txt` の末尾に空行を挟んで `ナレーション: VOICEVOX:<話者名>` が自動で入る。VOICEVOX の話者の利用条件でクレジットの記載が必要なため、**説明欄にはこのファイルの中身をそのまま貼ること**。話者名はエンジンの話者情報から取得するので、`VOICEVOX_SPEAKER` を変えた場合は名前も自動で変わる。話者情報を取得できない・一致する話者がいない場合は動画生成前に停止する。`--silent` ではクレジットを付けない。
- `check:tours` が落ちる変更は動画の撮り直しも要る合図。各段階のログでツアー・手順・コマンド・失敗出力を確認できる。**YouTube への公開は人の操作**で行う。

## 生成物一覧（`video/build/`, git 管理外）

| パス | 内容 |
| --- | --- |
| `scenes/<NN-slug>/segment-K.webm` | 収録した生の映像セグメント（`record.mjs`） |
| `scenes/<NN-slug>/meta.json` | セグメント・キュー時刻等のメタデータ（`record.mjs`） |
| `audio/<NN-slug>/cue-NN.wav` | 合成したナレーション音声（`tts.mjs`） |
| `audio/<NN-slug>/index.json` | cue ごとの音声メタ・再合成スキップ用ハッシュ（`tts.mjs`） |
| `scenes/<NN-slug>.mp4` | シーン単体の完成動画（映像+ナレーション、`assemble.mjs`） |
| `final.mp4` | 全シーンを結合した最終動画（`assemble.mjs`） |
| `chapters.txt` | YouTube 説明欄に貼るチャプタータイムスタンプ |
| `timeline.json` | シーンごとの尺・cue 配置時刻の記録 |
| `subtitles-en.srt` | 英語字幕（YouTube の字幕トラックとしてアップロード） |
| `description.txt` | YouTube 説明欄用テキスト（チャプター・リンク・クレジット込み） |
| `thumbnail.png` | サムネイル（`video/assets/thumbnail.html` を撮影） |

これらはすべて `video/build/` から再生成可能なため git 管理しない
（`.gitignore` の `video/build/` / `video/tools/` を参照）。

## tiab-review-plugin/video からの適応点

移植時の設計判断・変更点は [REQUIREMENTS.md §5](./REQUIREMENTS.md) にまとめている。要点:

1. 収録対象ディレクトリの解決（`resolveExtensionDir()`）
2. 拡張のページ構成の違い（`ctx.openExtensionPage()`）
3. 可視マウスカーソルの追加（`scenes/lib/cursor.mjs`。tiab には無い新機能）
4. ffmpeg / VOICEVOX の取得元は同一（`setup.sh` は冪等）
5. 説明文・カード類のリンク・配色を本拡張向けに差し替え
6. スモークシーンはデモビルド前提にせず、素の `dist/`（プロジェクト未選択状態）で撮れる内容にした
