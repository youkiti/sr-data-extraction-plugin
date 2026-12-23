---
name: release-build
description: Chrome Web Store 提出用のリリースビルドと zip 作成。`npm run release -- minor` 一発で 前提チェック → version バンプ → 本番ビルド → zip 化・検証 → push まで通す。`-Submit` を付けると審査提出まで進む。「リリースビルド」「ストア用 zip」「提出用パッケージ」「Store 更新」で使用。
---

# リリースビルド（Chrome Web Store 提出用 zip 作成）

Chrome Web Store へ提出・更新する zip を作る手順。**Store は manifest に `key` フィールドがあると拒否する**（2026-07-10 の初回提出で実証）ため、提出時だけ `key` を除去する。拡張 ID の固定は初回アップロード時の `key.pem` 同梱で達成済み。

## まずこれ（通常のリリースはこの 1 行で終わる）

実行前に前回リリース以降の修正を確認する。抽出値・判定・一致度・費用・エクスポート・Methods への影響を対象に、該当する修正があれば KNOWN_ISSUES に追記する。[日本語版](../../../KNOWN_ISSUES.md) と [英語版](../../../KNOWN_ISSUES.en.md) に、症状・影響する最初の版と修正版（推定は明記）・確認するシートのタブと列・対処・関連 PR をそろえて書く。過去行に版の記録がない場合も説明する。この確認は手動で行う。

```bash
npm run release -- minor    # 機能追加を含む ／ patch = 修正のみ ／ major ／ 0.7.3 のような明示指定も可
```

`npm run release -- minor -Submit` なら push 後にアップロード・審査提出まで進む。初期設定は [docs/store/README.md](../../../docs/store/README.md) の「ストア API での提出（CLI）」を参照。`-Submit` を付けない場合は従来どおり zip 作成と push まで。

[`tools/release/release.ps1`](../../../tools/release/release.ps1) が **前提チェック → version バンプ（3 ファイル）+ `docs/project-facts.md` 再生成・`hosted/help.html` 対象バージョン更新・`CHANGELOG.md` の「未リリース」を新しい版の見出しへ切り替え（3 ファイル）→ commit → `npm run build` → `pack.ps1`（key 除去・zip 化・検証）→ origin/master へ push** まで通す。所要 1 分弱。**どこかで NG が出れば非 0 終了する**ので、壊れた提出物も、検証を飛ばした push も発生しない。人間が判断するのは「どのバンプ種別か」と、出来た zip を Store へ出す（手順 3）ことだけ。

- **なぜ PR を経由しないか**: 差分が version 3 ファイルと現在値・ヘルプ対象版・CHANGELOG の文書 3 ファイルで、直前の master が CI green であることをスクリプトが `gh run list` で機械チェックするため。**AGENTS.md 作業原則 1（master で直接作業しない）の明示的な例外**であり、version バンプ commit にのみ適用する。機能変更を混ぜようとしても作業ツリーの汚れチェックで止まる。
- 主なオプション（`npm run release -- patch -NoPush` のように渡す）:
  - `-Submit` — push 後にストアへ審査提出（`-NoPush`・`-IncludeKeyPem` と併用不可。バンプ前の認証・提出可否チェックは `-Force` でも解除不可）
  - `-NoPush` — push せずローカル commit + zip まで
  - `-SkipCiCheck` — gh が無い / 未認証の環境
  - `-Force` — master 以外のブランチ・origin と不一致・CI が green でないときの停止を警告に落とす（作業ツリーの汚れ・ヘルプ確認による停止は解除されない）
  - `-HelpReviewed` — ヘルプ未記載の候補を確認済みとして続行する（候補の取得失敗は解除されない）
  - `-ChangelogReviewed` — 既定モデル・プロンプトの版数・推論の強さの既定（Gemini・Anthropic）・ヘルプ相談の固定モデル・temperature が前回のリリースから変わったのに `CHANGELOG.md` が更新されていない状態を、確認済みとして続行する（値の取得失敗は解除されない。単独では `npm run changelog:check`）
  - `-IncludeKeyPem` — 初回アップロード専用（2026-07-10 に使用済み。通常は不要）
- **失敗時の後始末**: build / pack で落ちた場合、push はまだなので origin は無傷。ローカルのバンプ commit だけが残るので `git reset --hard HEAD~1` で戻せる（version 3 ファイル + 文書 3 ファイルの計 6 ファイルを戻す）。

以下は、この一発コマンドが内部で何を確認しているか（＝手で追うときの手順）と、Store 提出の手順。パッケージング部分は [`tools/release/pack.ps1`](../../../tools/release/pack.ps1) 単体でも `npm run pack:release` として実行できる。

## 前提知識

- `src/manifest.json` の `key` は **dev（未パック読込）用に必須なので削除しない**。除去は提出用ステージングでのみ行う。
- 拡張 ID: `ibpbkgffgkmdmflamhadbcfjgfljjgip`（`key` / `key.pem` から決定的に導出。GCP の **Web アプリケーション型 OAuth クライアント**〔issue #129 で Chrome 拡張機能タイプから移行〕のリダイレクト URI `https://<拡張ID>.chromiumapp.org/` と一致していること）。
- 秘密鍵: `C:\Users\youki\codes\keys\sr-data-extraction-plugin-ext-key.pem`（**リポジトリ外・絶対にコミットや zip 以外へコピーしない**）。
  - **初回アップロードのみ** zip ルートへ `key.pem` として同梱する（Store が同じ拡張 ID を導出するため）。**初回提出は 2026-07-10 に完了済みなので、以後の更新では同梱しない**。
- OAuth クライアント ID は manifest ではなく**コードへ注入**される: 本番ビルドは `.env` の `WEBAUTH_CLIENT_ID` **のみ**を読み、DefinePlugin の `__WEBAUTH_CLIENT_ID__` として service worker の認証ブローカーへ入る（`LOCAL_WEBAUTH_CLIENT_ID` は dev 優先用。webpack.config.js 参照）。本番で未設定なら webpack が**エラーで停止する**ので、壊れた提出物は作れない。
- manifest に `oauth2` セクションは**無いのが正常形**（launchWebAuthFlow 移行後。スコープ `userinfo.email` + `drive.file` は認証ブローカー `src/background/authBroker.ts` の `OAUTH_SCOPES` が要求する）。
- `release/` は gitignore 済み。**過去のビルドは残さない**（`pack:release` が実行のたび `release/*.zip` を全削除してから作り直す。dev zip も対象）。手元の zip は常に最新の提出物 1 つだけになる。
- version は **`src/manifest.json` / `package.json` / `package-lock.json` の 3 箇所**を揃える。`release.ps1` が 3 箇所同時に上げ、`pack:release` が不一致を検出して止める。

## 手順

### 0. 前提チェック

`npm run release` が 1〜4 を自動で行う（NG なら停止）。手で追う場合は以下。

origin 同期確認の直後に `node tools/help/listHelpGaps.mjs --fail-on-gaps` で前回リリース以降のヘルプ未記載の候補を一覧し、候補があれば停止する。ヘルプが十分かは人が判断する。

1. `master` が最新（`origin/master` と一致）で、リリース対象の変更がすべてマージ済みであることを確認する。
2. **version バンプ**: `src/manifest.json` / `package.json` / `package-lock.json` の `version` を**3 箇所とも**上げる（Store は既存と同じ version の再アップロードを拒否する。初回 = 0.1.0）。lock は手で書かず `npm version <new> --no-git-tag-version` で追随させる。続けて `node tools/facts/generateProjectFacts.mjs --stamp-help` で `docs/project-facts.md` を再生成し、`hosted/help.html` の対象バージョンを更新する（`npm run release` は自動実行）。
3. `.env` に `WEBAUTH_CLIENT_ID` が設定されていることを確認する（値は出力しない。キー名の存在確認のみ）:
   ```bash
   grep -c '^WEBAUTH_CLIENT_ID=.' .env   # 1 なら OK
   ```
4. 直前の master の CI が green であること（`gh run list --branch master --limit 5`）。ローカルで確かめるなら `npm run typecheck` / `npm test` / `npm run lint` / `npm run lint:css`。
5. **これだけは自動化されていない**: `hosted/picker.html` に変更が入ったリリースなら、gh-pages のデプロイ版が最新であることを確認する（新拡張は nonce echo を必須検証するため、古いページのままだと Picker 付与が失敗する。手順: hosted/README.md）。公開ページは `npm run deploy:pages` でデプロイできる。拡張リリース前に実行し、反映を確認する:
   ```bash
   curl -s https://youkiti.github.io/sr-data-extraction-plugin/picker.html | grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}[a-z]?'
   # 出力されたバージョンコメントが src 側 hosted/picker.html の最新コメントと一致すること
   ```

### 1. 本番ビルド

```bash
npm run build
```

既知の警告: PDF.js / mermaid / wasm のバンドルサイズ performance 警告のみ。それ以外の WARNING / ERROR が出たら停止して報告（`release.ps1` は `ERROR` で停止し、サイズ超過以外の `WARNING` を警告表示する）。

### 2. パッケージング + 検証

```bash
npm run pack:release
```

`release/sr-data-extraction-plugin-<version>.zip` が出来る。スクリプトが順に実行するのは:

1. **dist の事前検証** — 本番ビルドか（`name` に `(dev)` が無い）/ version が 3 ファイルで一致 / `oauth2` セクション不在 / `__WEBAUTH_CLIENT_ID__` のプレースホルダ残存なし・実 client_id 注入済み / 全 .js・.mjs の構文検査
2. **`release/*.zip` を全削除** — 過去ビルドは残さない
3. **ステージング + `key` 除去** — manifest は生テキストから `key` 行だけを削る（`ConvertTo-Json` 再シリアライズによる配列・順序の破損を避けるため）
4. **zip 化**
5. **zip を展開し直して検証** — `manifest.json` がルートにある / `key` フィールド無し / **key 以外が dist と完全一致**（破損検知）/ `key.pem` 未同梱 / 同梱物（`_locales` `app` `background` `cmaps` `icons` `options` `popup` `styles` `pdf.worker.min.mjs` `wasm` `standard_fonts` `iccs`）/ zip 内も client_id 注入済み / 展開した全 .js・.mjs の構文検査

**1 つでも NG なら非 0 終了する**。全行 `OK` で終わったら手順 3 へ。NG が出たら落とし穴の表を見る。

- 1 の事前検証で止まった場合は `release/` に一切手を付けていないので、既存 zip は失われない。
- 4 以降（zip 検証）で止まった場合は作りかけの zip が `release/` に残る。**その zip は提出しない**。原因を直して再実行すれば作り直される。

初回アップロードのときだけ `key.pem` を同梱する（Store に同じ拡張 ID を導出させるため。**初回提出は 2026-07-10 に完了済みなので通常は不要**）:

```bash
pwsh -NoProfile -File tools/release/pack.ps1 -IncludeKeyPem
```

### 3. 提出

- 公開ページのデプロイは `npm run deploy:pages` で行う。先に `npm run deploy:pages -- --dry-run` で差分を確認できる。

- 提出後・ストア反映後に掲載ページを確認し、`docs/store/store-status.json` を手で更新して `npm run facts` を実行する。公開版は実際に反映された版を記録する。

- `npm run store:submit -- --dry-run` で確認してから、`npm run store:submit` で作成済み zip をアップロード → 審査へ提出する。`npm run store:status` で公開版と審査状況を確認できる。
- 手動提出する場合は https://chrome.google.com/webstore/devconsole でアイテムを開き、新しい zip をアップロード → 審査へ提出する。
- 掲載メタ情報・権限の使用理由・単一用途の原稿は [docs/store/README.md](../../../docs/store/README.md) と [docs/store/permissions-justification.md](../../../docs/store/permissions-justification.md) が正典。
- 「リモートコードを使用していますか」→ **いいえ**（全 script はローカルバンドル。Picker の Google JS は youkiti.github.io 側 = 拡張パッケージ外で実行）。
- 提出後、掲載ページの拡張 ID が `ibpbkgffgkmdmflamhadbcfjgfljjgip` と一致することを確認する。

## 落とし穴（過去の実績）

| 症状 | 原因と対処 |
|---|---|
| JS 構文検査で構文エラーが出て停止 | 圧縮後のコードが壊れていて起動しない。壊れた dist・zip は提出しない。直前に上がった webpack・圧縮まわりの版を疑い、前の版に戻して作り直す |
| リフレッシュトークン失効（`invalid_grant`） | OAuth 同意画面が「テスト中」だと 7 日で失効する（2026-10-05 に「本番環境」へ切り替え済み。7 日を超えて使えるかは未確認）。`docs/store/README.md` の初期設定手順 5 で再承認し、`.env` の `CWS_REFRESH_TOKEN` を入れ直す。「本番環境」でも 6 か月の未使用やパスワード変更で失効する |
| 審査中の提出があって止まる | `PENDING_REVIEW` / `STAGED` は提出不可。`npm run store:status` で確認し、既存の提出の審査・公開を待つ |
| 「結果不明」で終わった | サーバー側で成立している可能性がある。再実行の前に `npm run store:status` で確認する。自動では再実行しない |
| 「マニフェストでは key フィールドを使用できません」 | manifest から `key` を除去し忘れ。`npm run release` / `npm run pack:release` を通していれば起きない（zip 検証が止める） |
| `dist が dev ビルドです` で停止 | 直前に `npm run dev` / `npm run watch` を回して dist が dev のまま。`npm run build` からやり直す |
| ビルドが `WEBAUTH_CLIENT_ID が未設定です` で停止 | `.env` の `WEBAUTH_CLIENT_ID` 未設定（`LOCAL_WEBAUTH_CLIENT_ID` だけでは production に入らない）。手順 0-3 を確認して 1 をやり直す。※旧 `OAUTH_CLIENT_ID`（getAuthToken 時代）は issue #129 で廃止済みで、いくら設定しても読まれない |
| `package.json の version が manifest と一致しません` で停止 | 3 箇所のバンプ漏れ。手順 0-2 |
| `作業ツリーが汚れています` で停止 | 未コミットの変更がある（前回の失敗で version 編集が残っている場合は `git checkout -- src/manifest.json package.json package-lock.json docs/project-facts.md hosted/help.html CHANGELOG.md`）。機能変更を release コマンドで master へ持ち込ませないための停止なので、`-Force` でも解除されない |
| `ヘルプ未記載の候補があります` で停止 | 一覧を見て `hosted/help.html` を直す。追記不要と確かめたら `-HelpReviewed`。別の PR で修正済みでも元の候補は残るため、確認後に同オプションを使う。`-Force` では解除されない |
| `AI の値が変わったのに CHANGELOG.md が更新されていません` で停止 | 表示された値の変更を `CHANGELOG.md` の「未リリース / Unreleased」の「AI の結果に影響する変更」に書いて PR でマージしてから再実行する。追記不要と確かめたら `-ChangelogReviewed`。`-Force` では解除されない。「監視の表」を求めるエラーは、プロンプトの版数や temperature の定数を足した・既定値の書き方を変えたときに出るので、`tools/changelog/checkAiChanges.mjs` の `watchedValues` を直す |
| `master の CI がまだ実行中です` / `失敗しています` で停止 | CI の完了を待つ。急ぐなら `-Force`（自己責任）、gh が使えない環境なら `-SkipCiCheck` |
| `manifest の version 行を一意に特定できません` で停止 | `src/manifest.json` の整形が変わった（トップレベルのインデントは半角 2 個が前提）。`tools/release/release.ps1` の `$versionLinePattern` を追随させる |
| `manifest の key 行を一意に特定できません` で停止 | dist/manifest.json の整形が変わった（webpack の `transformManifest` は `JSON.stringify(manifest, null, 2)` 前提でトップレベルのインデントは半角 2 個）。webpack.config.js の変更を確認し、必要なら `tools/release/pack.ps1` の `$keyLinePattern` を追随させる |
| 同じ version でアップロード拒否 | version バンプ忘れ。手順 0-2 |
| 拡張 ID が変わった | 初回アップロードで `key.pem` を同梱し忘れた場合に起こる（初回は完了済みのため通常は起こらない）。GCP の OAuth クライアント設定と突き合わせて報告 |
