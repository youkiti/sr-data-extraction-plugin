# 残実装計画書（v0.1.0 公開後の作業指示）

**保守期の作業判断**: 2026-11-13 確定の [保守期の基準](maintenance-policy.md) に従う。新機能の扱い、リリース頻度、プロンプト・既定モデルを変える条件、凍結対象、tiab の修正の横展開手順は同文書を正典とする。

- **作成日**: 2026-07-03（タスク A〜E）/ **更新**: 2026-07-12（v0.1.0 公開後のマイルストーン M1〜M4 を追加）・2026-07-18（#62 実機検証の §7.3 決着 = フォルダ付与不成立 → ファイル単位付与への設計変更〔#138/#139 = PR #140〕と進捗を反映）・2026-07-19（#62 実機通し完了 = 検証 → 裁定 → consensus エクスポートまで全項目 OK。#62 クローズ・#63/#141 の残確認を更新。#142 Picker 許可導線の実機確認完了 → クローズを #68 行へ反映）・2026-07-29（**M1〜M4 表を GitHub issue の実状態と同期**。クローズ済み issue へ ✅ とクローズ日 / 対応 PR を付記し、未消化の作業だけが残るようにした）・2026-07-31（#127 PR5〔reasoning effort の設定化〕マージを反映。残るのは Azure OpenAI 実テナント疎通・Anthropic モデル一覧取得の実機確認・Anthropic 既定値 `low` の妥当性の実データベンチ確認の 3 点のみ）・2026-08-01（**#141 / #127 をクローズ**。実装は全てマージ済みで、残る実機 / 実 API 確認は「実機 / 実 API テストが必要な項目」の表で管理する運用〔実装のマージで issue は閉じる〕に統一）・2026-08-09（#249〔Google API 失敗の診断ログ・`ApiErrorLog` タブ新設〕を実機 / 実 API テスト表へ追加）・2026-08-09（#247〔Sheets 部分書き込みの検知〕の実装完了を反映し、「実機 / 実 API テストが必要な項目」へ行を追加）
- **対象読者**: 本リポジトリで作業する実装者
- **構成**: **前半 = 現行の作業指示**（リリース後マイルストーン M1〜M4。GitHub issue の index）。**後半 = 付録**（MVP 完了までの計画タスク A〜E。全消化済み・履歴として保持）。
- **正典**: 仕様の根拠は必ず [requirements.md](requirements.md)（版は [project-facts.md](project-facts.md) を参照）/ [architecture.md](architecture.md) / [test-strategy.md](test-strategy.md) / [ui-states.md](ui-states.md) に当たること。本書は「何をどの順でやるか」の作業指示であり、仕様は複製しない（各 issue が自己完結の作業指示を持つ）。

## 0. 作業を始める前に（全タスク共通）

1. **ブランチを切る**。`master` で直接作業しない（作業原則 1）。ブランチ名は `feature/<タスク略称>`（例: `feature/ci-2-e2e`）。
2. コミットメッセージ・コード内コメント・ドキュメントは**日本語**（作業原則 2）。
3. jest は**カバレッジ 100% 強制**。実装を足したら同じ PR でテストも書かないと `npm test` が落ちる。
4. 完了報告前の定型フロー: `npm run typecheck` → `npm test` → `npm run test:e2e` → `npm run lint` → `npm run lint:css` → `npm run dev`（作業原則 7・8。CI は安全網であって代替ではない）。
5. UI に触るタスク（タスク C）は、**先に [ui-states.md](ui-states.md) の該当セクションを更新してから**実装する（作業原則 4「spec が先」）。
6. API キー・トークンをログ・チャット・コミットに出さない（作業原則 5）。

### タスク一覧と推奨順序

| 順 | タスク | 内容 | 依存 | 規模感 |
|---|---|---|---|---|
| A | ドキュメント整合の修正 | 古いステータス記述 3 箇所の更新 | なし | ✅ 完了（2026-07-03） |
| B | CI-2 | Playwright E2E を GitHub Actions へ追加 | なし | ✅ 完了（2026-07-03） |
| C | S11 Options 拡充 | 既定モデル設定の追加 | なし | ✅ 完了（2026-07-03） |
| D | 抽出精度ベンチマーク（Q8） | `experiments/` でモデル比較 → 既定モデル確定 | C があると楽 | ✅ 完了（2026-07-06。`gemini-3.5-flash` 確定） |
| E | リリース準備 | README 仕上げ・Store 提出物・Store 公開 | D の結果を反映 | ✅ 完了（2026-07-12。v0.1.0 一般公開） |

**タスク A〜E は全消化済み**（MVP 完了までの計画）。詳細は「付録」を参照。v0.1.0 公開後の現行の作業指示は次章「リリース後マイルストーン（M1〜M4）」。

---

## リリース後マイルストーン（M1〜M4・現行の作業指示）

- **位置づけ**: v0.1.0 一般公開（2026-07-12）後の残作業。以降は GitHub issue を作業単位とし、本章がその index。各 issue が自己完結の作業指示（背景・方針・受け入れ条件）を持つため、本書に仕様は複製しない。§0 の共通ルール（ブランチ・日本語・カバレッジ 100%・定型フロー・spec 先行）はそのまま適用する。
- **設計判断の経緯**: [status-and-roadmap-20260711.md](status-and-roadmap-20260711.md)（レビュー済み）。仕様の正典は [requirements.md](requirements.md)（版は [project-facts.md](project-facts.md) を参照）。
- **消化状況（2026-08-01 時点）**: **M1〜M4 の issue はすべてクローズ済み**（最後の [#141](https://github.com/youkiti/sr-data-extraction-plugin/issues/141) / [#127](https://github.com/youkiti/sr-data-extraction-plugin/issues/127) は 2026-08-01 にクローズ）。ただし**実装完了 ≠ 検証完了**で、クローズ済み issue でも実機 / 実 API 確認が残っているものがある（後述「実機 / 実 API テストが必要な項目」が正典。未消化の行が「やること」）。

### M1 リリース品質（公開後の運用担保）

| issue | 内容 |
|---|---|
| [#62](https://github.com/youkiti/sr-data-extraction-plugin/issues/62) | 独立二重レビューの 2 アカウント実機通し確認（**✅ 完了・クローズ済み（2026-07-19）**。§7.3 はファイル単位付与〔#138/#139 = PR #140〕で決着し、検証〔with_ai / independent〕→ arm マッピング → 裁定 → consensus エクスポートの通しまで全項目問題なし。記録は [manual-testing.md](manual-testing.md) §5-6） |
| [#63](https://github.com/youkiti/sr-data-extraction-plugin/issues/63) | 独立二重レビュー v1 簡略化の解消（裁定ハイライト・offlineQueue・arm 並べ替え・3 人以上）（**✅ 完了・クローズ済み（2026-07-13）**。PR #85 = 裁定 Evidence ハイライト + オフラインキュー / PR #114 = arm 並べ替えマッピング + 3 人以上のペア選択。**残り = 実機のみ**: 3 アカウント目でのペア選択〔下表 #63 行〕） |
| [#64](https://github.com/youkiti/sr-data-extraction-plugin/issues/64) | StudyData/ResultsData upsert の楽観ロック（複数人運用の後勝ち上書き防止）（**✅ 完了・クローズ済み（2026-07-12。PR #79）**） |
| [#69](https://github.com/youkiti/sr-data-extraction-plugin/issues/69) | ai 行転記 appendRows のチャンク制御（40k 行一発 append の非対称性。負荷試験で発見）（**✅ 完了・クローズ済み（2026-07-12。PR #71）**。**残り = 実 API での再現確認**〔下表 #69 行〕） |
| [#141](https://github.com/youkiti/sr-data-extraction-plugin/issues/141) | ファイル単位付与の残課題（**✅ 完了・クローズ済み（2026-08-01）**。課題 1・2・4 は 2026-07-19 に実装済み: 付与済み ID セット永続化 + 差分付与 + スキップ導線 = PR #150 / hosted ページ整理 + `page_version` ハンドシェイク + files モードの file_ids を ready 応答経由へ = PR #149・picker.html 2026-07-19a を gh-pages デプロイ済み。**残り = 実機のみ**: 差分付与の収束・スキップ・件数上限観察とバンドルファイル方式の要否判断〔下表 #141 行〕。件数上限が問題になれば別 issue で対応） |

### M2 方法論の質

| issue | 内容 |
|---|---|
| [#65](https://github.com/youkiti/sr-data-extraction-plugin/issues/65) | 決定論的な数値整合性チェック（非 LLM の第 3 独立検証）（**✅ 完了・クローズ済み（2026-07-12。PR #73 → PR #79）**） |
| [#66](https://github.com/youkiti/sr-data-extraction-plugin/issues/66) | レビュアー間一致度（Cohen's κ・一致率・不一致一覧）（**✅ 完了・クローズ済み（2026-07-12。PR #79）**） |
| [#67](https://github.com/youkiti/sr-data-extraction-plugin/issues/67) | Methods 文案カードの S10 実装（PRISMA 2020 item 9）（**✅ 完了・クローズ済み（2026-07-12。PR #79）**） |
| [#61](https://github.com/youkiti/sr-data-extraction-plugin/issues/61) | RoB2 / ROBINS-I の signaling question 対応 + QUADAS-2 / QUIPS（出力トークン制約で複数回コール検討）（**✅ 完了・クローズ済み（2026-07-12）**。PR #86 = RoB 2 / PR #98 = ROBINS-I〔#87〕/ PR #99 = QUADAS-3・QUIPS〔#88〕。QUADAS-3 の estimate 単位評価は後続の [#109](https://github.com/youkiti/sr-data-extraction-plugin/issues/109) で 2026-07-20 に完了。実 API での出力トークン制約の観察も **✅ 完了（2026-08-02。結論 = 制約には当たらず複数回コールへの分割は不要）**〔下表 #61 行〕） |

### M3 上流・下流接続

| issue | 内容 |
|---|---|
| [#60](https://github.com/youkiti/sr-data-extraction-plugin/issues/60) | R 解析向け CSV エクスポート契約（tab1 / ma / rob + data_dictionary。**v1 は analysis_role 抜き** = tab1 に全変数・R で join）（**✅ 完了・クローズ済み（2026-07-12。PR-A = builder 群 / PR #84 = S10 UI 配線）**） |
| [#68](https://github.com/youkiti/sr-data-extraction-plugin/issues/68) | tiab-review 採用リスト読み込み → study 自動生成（study_label / DOI / PMID。旧 §4 提案6 を同時充足）（**✅ 完了・クローズ済み（2026-07-13。PR #114 → PR #115）**。Picker 許可フォールバックは [#142](https://github.com/youkiti/sr-data-extraction-plugin/issues/142) = PR #145 で追加し実機確認済み。**残り = 実機**: Sheet 直読み〜 DOI / PMID 突き合わせ〔下表 #68 行〕） |

### M4 差別化・国際化（登録情報との突き合わせは保守期の例外）

| 項目 | 位置づけ / 状態 |
|---|---|
| [#496](https://github.com/youkiti/sr-data-extraction-plugin/issues/496) 登録情報との突き合わせ（selective reporting・RoB2 D5 支援） | **設計レビュー済み（2026-11-13）・実装は #514〜#519（起票済み）**。[保守期の基準](maintenance-policy.md)で認めた新機能の例外。[設計案](design-registry-matching.md)に本人の決定（2026-11-14）と未決事項を記載。[#514](https://github.com/youkiti/sr-data-extraction-plugin/issues/514) = 項目対応・画面・保存仕様、[#515](https://github.com/youkiti/sr-data-extraction-plugin/issues/515) = 取得と紐づけ、[#516](https://github.com/youkiti/sr-data-extraction-plugin/issues/516) = S8 比較カード、[#517](https://github.com/youkiti/sr-data-extraction-plugin/issues/517) = RoB 2 D5、[#518](https://github.com/youkiti/sr-data-extraction-plugin/issues/518) = 公開の説明と通し確認、[#519](https://github.com/youkiti/sr-data-extraction-plugin/issues/519) = 書面許諾後の WHO ICTRP と jRCT 自動取得。初回は CT.gov 自動取得と WHO ICTRP / jRCT 登録 PDF 比較を #518 の確認後に一つのリリースにまとめ、#519 は後続とする。規模大（status-and-roadmap §4 提案4） |
| [#127](https://github.com/youkiti/sr-data-extraction-plugin/issues/127) 各種 API への対応 | **✅ 完了・クローズ済み（2026-08-01。実装は PR5 まで完了）**。LLM プロバイダの拡充（[kouchou-ai-serverless](https://github.com/tokoroten/kouchou-ai-serverless) を参考）。**PR1（AnthropicProvider 本体）/ PR2（Options の接続方式として配線 = PR #209）/ PR3（Azure OpenAI。新規 provider クラスは作らず `OpenAICompatibleProvider` を認証方式だけ切り替えて流用）/ PR4（モデル一覧の自動取得。Anthropic / OpenRouter / OpenAI 互換 API のみ対応。Gemini / Azure OpenAI は対象外）/ PR5（reasoning effort の設定化。Options `#default-reasoning-effort` + `ChatOptions.reasoningEffort`。未設定は各 provider の従来挙動を維持し、Anthropic ネイティブ = `output_config.effort` / OpenRouter・OpenAI 互換〔Azure OpenAI 含む〕= `reasoning_effort` へ写す。Gemini は未対応のまま据え置き）は全てマージ済み**、Anthropic の実 API 疎通も確認済み〔下表 #127 行〕。**残り（実装は無く実機 / 実 API 確認のみ）**: ① Azure OpenAI の実テナントでの疎通が未確認のまま残る（本 PR3 はテナントを持たないため実施できず。docs/requirements.md §10 Q11 の③）② PR4 の「モデル一覧を取得」（Anthropic `GET /v1/models`）が拡張オリジンからの `Origin` ヘッダー付きリクエストで同じブラウザアクセスヘッダ制約を受けるかの実機確認〔下表 #127 PR4 行〕③ PR5 の Anthropic 既定 effort `low` の妥当性の実データベンチ〔下表 #127 PR5 行〕。実機 / 実 API 確認で問題が出た場合は別 issue で対応 |
| UI 英語化・表示言語切替 | **✅ 完了・クローズ済み（[#93](https://github.com/youkiti/sr-data-extraction-plugin/issues/93)。2026-07-13。PR #122）**。i18n 基盤 + 段階的な画面移行 |
| 日本語論文対応（プロンプト多言語化） | **✅ 完了・クローズ済み（[#95](https://github.com/youkiti/sr-data-extraction-plugin/issues/95)。2026-07-20）**。層 1 = アンカリング正規化 + 和文 E2E 実弾（PR #143）、層 2 = extract-data プロンプト v7 の原文言語保持（PR #160）+ relocate-quote プロンプト版数 2（[#161](https://github.com/youkiti/sr-data-extraction-plugin/issues/161)）。**残り = 実機 / 実 API**〔下表 #95 層 1・層 2 行〕 |
| relocate-quote skill（アンカリング失敗 quote の LLM 再特定） | **✅ 完了・クローズ済み（[#94](https://github.com/youkiti/sr-data-extraction-plugin/issues/94)。2026-07-12）**。`LLMApiLog.purpose` の enum を実配線 |

### 実機 / 実 API テストが必要な項目（見落とし防止）

M1〜M4 のうち、**ローカルの jest / Playwright だけでは完了確認できない**もの。実装完了 ≠ 検証完了なので、各 issue の受け入れ条件とは別にここで一覧化する。**issue がクローズ済みでもこの表の行は残る**（実装のマージで issue は閉じるが、実機 / 実 API の確認はまとめて別枠で消化する運用）。未消化の行が「やること」の正典。

| 対象 | 種別 | 何を確認するか |
|---|---|---|
| CLI での作成・PDF の追加・状況の確認（[#664](https://github.com/youkiti/sr-data-extraction-plugin/issues/664)、PR #667） | 実機（Windows の PC とインストールした拡張）・実 Drive / Sheets。LLM の実 API は不要 | **未実施**: 拡張と同じ Google Cloud プロジェクトに作った「デスクトップ アプリ」のクライアントで、①`create` で PDF・プロトコル・表のデザイン入りのプロジェクトを作り、Picker の案内なしに拡張で開けること、②その PDF が表示され、表のデザインが確定済みで出ること、③画面で作ったプロジェクトを `status` で読め、`import` で PDF を足せること、④Windows でブラウザが開いてログインが終わり、2 回目は開かないこと。手順は [tools/cli/README.md](../tools/cli/README.md) |
| 途中で開いて相談する操作（PR #669） | 実機・実 Sheets。LLM の実 API は不要 | **✅ 確認済み（2026-12-31。[manual-testing.md §15](manual-testing.md)）**: 試験用のプロジェクトで 1 件を途中で開き、`Decisions` の記録・裁定の画面・件数を確認する。2 人目は架空。実在の 2 アカウントでの確認は未実施 |
| 文献取り込みのページ指定 | 実機・実 Drive | **✅ 確認済み（2026-12-29。[manual-testing.md §14](manual-testing.md)）**: Drive から 21 ページ以上の PDF を選び、対象ページを指定して取り込む。検証画面で指定したページだけが順に表示され、根拠のハイライトが本文に合うことを確認する |
| 取り込み済み文書のページの指定し直し | 実機・実 Drive | **✅ 確認済み（2026-12-29。[manual-testing.md §14](manual-testing.md)）**: 取り込み済みで抽出も済んだ PDF を「ページを指定し直す」で作り直す。新しい文書が同じグループに出て、元の文書が「除外済み」に移ること、再抽出の後に検証画面で残したページだけが順に表示され、根拠のハイライトが本文に合うことを確認する |
| 欠測の 2 項目（draft-schema プロンプト版数 6） | 実 API（実 LLM） | **①〜④は 2026-12-24 に gemini-3.8-flash で確認済み**（①6 回とも 2 項目が 1 組、②DTA 3 回・scoping 3 回とも入らない、③ほかの提案は 37〜39 項目で、版数 5 は 36〜37 項目、④論文 6 本。最初の指示文では 3 本中 2 本で分類を誤り、1 本で引用がつなぎ合わせになったため指示文を直し、同じ 3 本と別の 3 本で原文と食い違う分類は無かった。DTA は論文 1 本、イベント数の結果は未確認）。**⑤のうち Gemini 以外は未実施**。確認の内容: ①介入比較のプロトコル + サンプル論文の初回ドラフトで `include_missing_data_fields = true` が返り、2 項目が 1 組だけアウトカムの項目の最後に入ること（AI が別の名前で同じ趣旨の項目を重ねて提案しないこと）②DTA・scoping で 2 項目が入らないこと ③ほかの提案項目が版数 5 から劣化していないこと ④2 項目を含む表の抽出で、同じ行の解析の対応が引用つきで返り、感度分析の対応・ITT の語からの推測・引き算の人数が入らず、この 2 項目だけの行ができないこと ⑤構造化出力が Gemini・Anthropic・OpenAI 互換で通ること |
| #628（整合性チェックの役割。SchemaFields の末尾列 `consistency_role`） | 実機（拡張の実インストール）+ 実 Sheets（既存プロジェクト）。LLM の実 API は不要 | **未実施**: `consistency_role` 列を持たない既存プロジェクトのシートで、独自の項目名の数値項目に役割（群 1 / 群 2 を含む）を付けて版を確定し、SchemaFields のヘッダ末尾に列が足されること、再読み込みで役割が戻ること、判定画面で警告と適用の状況が出ること、役割だけを変えた版を確定したとき、前の版で抽出済みの研究の判定画面とダッシュボードの警告に再抽出なしで反映されることを確かめる。役割に対応する前の版（ストア版）で同じシートを開いて読めること。jest はシート API のモックで、列の無い旧ヘッダの読み出しとヘッダの拡張（20 列・21 列）まで確認済み |
| #592（計算値・プロンプト版数 18 のベンチマーク） | 実 API（実 LLM） | **未実施・実装後の別作業**: 評価 A・評価 C・不眠 SR ベンチマークで版数 17 と 18 を比較する。直接報告値の優先、計算値と全入力の引用、median / IQR / range から推定しないこと、項目正確度・引用照合・費用と応答時間を確認する。experiments/ のベンチマーク用プロンプト・schema builder の追従は後続作業とし、既存のコンパイルとテスト通過を維持する |
| #592（計算値の構造化応答） | 実 API（Gemini・Anthropic・OpenAI 互換） | **未実施・実装後に確認**: derivation を含む構造化出力が各方式で往復し、formula と全入力（id・label・value・quote・page・section・document_index）が欠落せず、非計算要素の derivation は null になること。box_2d の有無との組み合わせも確認する。既存の JSON モード fallback の object 包み応答対応は後続作業 |
| #592（実論文の計算値表示） | 実機・実 API（実 PDF・テスト用プロジェクト） | **未実施・実装後に確認**: 実論文から得た計算セルを S8 と S6 の埋め込み検証の一覧・フォーカスで開き、計算値バッジ・代入式と再計算結果・全入力の引用と出所へのジャンプを確認する。不一致・評価不能・照合失敗・破損の警告と accept の確認、スキャン入力のページ表示、QuoteSets 編集を出さないこと、独立入力で計算情報を隠すことを確認する。S12 の表示変更は後続作業 |
| Gemini API キーのヘッダー送信 | 実機・実 Gemini API | **未実施**: 実 Gemini キーで論文 1 本の抽出が完了すること。拡張から `x-goog-api-key` ヘッダーで認証でき、要求 URL にキーが含まれないことを確認する（キー自体は記録しない）。 |
| #490 | 実 API（既存の実 Sheets） | **未実施**: Decisions に `app_version` が無い既存プロジェクトで判定（裁定・undo を含む）を行い、Decisions のヘッダが 16 列へ伸び、新しい行に manifest の版（接頭辞なし）が入ること。過去の判定行は空欄のまま保持されること。抽出版は既存の ExtractionRuns.extension_version を使い、audit CSV の末尾に判定の版 `app_version` と抽出版 `run_app_version` が出ること。再読込・R セットの出力も成功すること。jest のモックでは実シートへの列追加を確認できない |
| #539（アウトカムの一覧の接続） | 実機・実 API（一覧モードのテスト用プロジェクト） | **(1)〜(5) 確認済み・(6) 一部（2026-11-17、v0.36.0 の dev ビルド。内訳は [manual-testing.md](manual-testing.md) §10）。不具合 3 件を起票: [#547](https://github.com/youkiti/sr-data-extraction-plugin/issues/547)（一覧から外した版を確定しても同じタブの検証画面に残る）・[#548](https://github.com/youkiti/sr-data-extraction-plugin/issues/548)（既存のキーが id の規則に合わないと移行できない）・[#549](https://github.com/youkiti/sr-data-extraction-plugin/issues/549)（項目名 outcome_id / timepoint が ma.csv の列と重なる）**。残り: (6) を #548 の修正後に、数字で始まるキーを含むプロジェクトで確かめ直す。(5) の OpenAI 互換は OpenRouter のエンドポイントで代用した（専用のキーが無い）。拡張の画面からのドラフトは Gemini だけで、ほかの 3 経路は本番の draft-schema とプロバイダを直接呼んで確かめた。(3) の裁定と owner 以外の表示は、テスト用シートに架空の 2 人目の判定を足し、作成者を一時的に替えて確かめた（実在の 2 アカウントでは未実施）。(4) の rob はスキーマに RoB の項目が無く、空の確認にとどまる。当初の確認項目: S5 で一覧を確定したプロジェクトで (1) 実 API の抽出（extract-data 版数 17）が一覧の outcome_id で entity_key を返し、一覧外のアウトカムは欄外の「一覧外の候補」に出ること (2) パイロットの検証で一覧に足したアウトカムが、同じパイロットの別の論文にすぐ空セルとして出て、版が 1 つ増えること (3) S8 と裁定で一覧に無いキーが出ず、owner には一覧を直す導線、それ以外には相談の案内が出ること (4) R セットの ma.csv の outcome_label が一覧の表示名になり、外したアウトカムが results_long / evidence_quotes / ma / rob に出ないこと（audit.csv には残る） (5) AI のドラフト（draft-schema 版数 5）が Gemini・Anthropic・OpenRouter・OpenAI 互換で一覧の案つきで返ること (6) 既存のアウトカムのキーがあるテスト用プロジェクトで移行のカードから別名でまとめて確定すると、検証・エクスポートで 1 つのアウトカムとして出ること |
| アウトカムの小分けの自動化（`outcomes_per_request = auto`） | 実機・実 Sheets・実 API（一覧モードのテスト用プロジェクト） | **✅ 確認済み（2026-12-22、Selenium の専用プロファイル・`gemini-3.8-flash`・架空の論文 4 本。内訳は [manual-testing.md](manual-testing.md) §12）**: 確かめた内容は、S5 でオンにした版の確定で `outcomes_per_request` に `auto` が入り、読み直しても「オン（欄の数に応じて自動）」と出ること。欄の見込みが 44 以上の表の S7 で、概算の依頼数どおりに抽出が終わり、群の番号が依頼の間でそろうこと（PR #610 の確認に使ったプロジェクトは結果の項目が 7 つなので、一覧 3 件では 42 欄で分かれない。4 件以上にして確かめる）。設定がオフの版の S6 / S7 で勧めの文が出ること（`tools/selenium/chunkedOutcomesCheck.mjs` の schema の場面を `auto` に直してある） |
| アウトカムを小分けで聞く設定（PR #610） | 実機・実 API（一覧モードのテスト用プロジェクト） | **✅ 確認済み（2026-12-15、Selenium の専用プロファイル・`gemini-3.8-flash`。内訳は [manual-testing.md](manual-testing.md) §11）**: S5 でオンにした版の確定で `SchemaVersions` に `outcomes_per_request` の列が足されて 2 が入り、S7 の概算に増えた依頼の件数が出て、3 本の一括抽出が 9 依頼・失敗なしで終わり、一覧外の id の行は 0 件、アウトカムの行の群の番号は群レベルのキーとそろった。群構成を確定した後の検証画面のアウトカムタブも、報告されたアウトカムの各群にだけ AI の値が入ることを確かめた。3 つのアウトカムを報告する論文でも 2 つの依頼の結果が 1 研究分にまとまった。ただし各依頼が担当外のアウトカムも返し、出力と費用が無駄になる（manual-testing.md §11 #6。依頼文の修正は別の PR）。論文単位モードで設定が選べないことは E2E で確認済みで、実機では見ていない |
| pdfjs-dist 6.5.438 への更新 | 実機（インストールした拡張）。実 API は不要 | **未実施**: MV3 の CSP 下で、和文・欧文の PDF の描画、quote ハイライトと文字選択の位置（回転・ズームを含む）、スキャン PDF（CCITTFax / JBIG2 / JPEG2000）の描画とページ画像への取り込みを目視で確認する。同梱の CMap・標準フォント・wasm・ICC が `chrome-extension://` から読み込まれ、ページが白紙にならないことも確認する。 |
| mammoth 1.13.0・1.13.1 への更新 | 実機（インストールした拡張）。実 API は不要 | **✅ 確認済み（2026-12-23、1.13.1 の dev ビルド。内訳は [manual-testing.md](manual-testing.md) §13）**: 確かめた内容は、Word（.docx）のプロトコルを取り込み、本文・見出し・表が 1.12.0 のときと同じように取り出されることと、`chrome-extension://` の遅延 chunk（`chunks/mammoth.js`）が CSP 下で読み込まれることを確かめる。 |
| 登録情報との突き合わせ（[#496](https://github.com/youkiti/sr-data-extraction-plugin/issues/496)） | 実機・実登録先 API | **未実施（設計レビュー済み・実装は #514〜#519、実装後に確認）**: [#514](https://github.com/youkiti/sr-data-extraction-plugin/issues/514) で項目対応・画面・保存仕様を確定し、[#515](https://github.com/youkiti/sr-data-extraction-plugin/issues/515)〜[#517](https://github.com/youkiti/sr-data-extraction-plugin/issues/517) の取得・比較・D5 支援を [#518](https://github.com/youkiti/sr-data-extraction-plugin/issues/518) で通し確認する（比較カードは [#516](https://github.com/youkiti/sr-data-extraction-plugin/issues/516)）。初回は CT.gov の拡張からの疎通、任意権限の拒否・取消、登録番号だけの送信、WHO ICTRP / jRCT の登録 PDF 比較、項目・日付精度・登録版と出所付き候補値の照合、再取得時の旧原本保持、Drive / Sheets 保存と判定時の根拠復元を確認する。日英の公開説明と実際の送信先も照合する。[#519](https://github.com/youkiti/sr-data-extraction-plugin/issues/519) の自動取得は登録先ごとの書面許諾後に別途確認し、初回の条件に含めない。詳細は [設計案](design-registry-matching.md)の実機確認計画を参照。 |
| tiab-review 採用リストの判定 | 実機・実 API（実 tiab-review シート） | **未実施**: キー未開封のとき、S1 引き継ぎ・S3 採用リストカード・S3 引き継ぎパネルの 3 画面が採用リストと件数を出さないこと。開封後の採用件数が、tiab-review の全文タブの結果画面（判定者を全員にした状態）の include 件数と一致すること。実シートの設定と判定を使うため、jest / E2E の stub だけでは完了確認できない。 |
| #492（版タグ・GitHub Release・引用情報） | 実 API（GitHub・Zenodo、オーナー操作） | **✅ 完了（2026-11-24）**: オーナーが Zenodo で GitHub 連携を有効にし、v0.36.2 のタグと GitHub Release から Zenodo が版 DOI 10.5281/zenodo.24488767（全版共通の concept DOI 10.5281/zenodo.24488766）を発行した。README（日英）・公開ヘルプ（日英）・CITATION.cff に concept DOI を載せた。**残り**: GitHub の「Cite this repository」に DOI・著者・版が表示されることの目視 |
| ページ画像も送る（extract-data v14） | 実機・実 LLM API | **未実施**: 人数がフロー図にしか載っていない論文で S6 / S7 の「ページ画像も送る」を選び、全ページ画像と本文が送られること、抽出値・画像の可視文字からの引用・ページ番号を確かめる。本文に値がある場合は本文からの逐語引用が維持され、画像だけの引用が照合失敗になっても既存の failed 表示で確認できることを確かめる。 |
| 自由記述から選択肢への AI 提案 | 実機・実 LLM API | **未実施**: 既定モデルで研究デザイン・データ収集方法など数項目の候補の品質（分類の粒度・小文字スネークケース・unclear / other）と応答時間を確認する。候補を編集して反映し、新しい版として保存できることも確認する。 |
| AI へ送る前の同意画面（issue #381） | 実機（インストールした拡張） | **①②④ 確認済み・③⑤ 一部（2026-10-21、Selenium の専用プロファイルで `tools/selenium/issue381Check.mjs consent`。同意の記録を消し、1 論文の一括抽出で確認）**: 未同意で実行すると同意画面が出る／Esc と「キャンセル」のどちらでも LLM への要求は 0 件で、同意も記録しない／同意すると `{version: 1}` を記録して実行し、応答は 200／Options の「同意を取り消す」で記録が消え、次の実行でまた出る。③は記録ができたことまでで、同意済みの 2 回目の実行（課金が増える）はしていない。⑤はダイアログの `role="dialog"`・名前・説明文とフォーカスがダイアログ内にあることを DOM で確かめたまでで、スクリーンリーダーでの読み上げは未実施。以下は当初の確認項目: ①新しいプロファイル（同意の記録なし）で、最初の AI 機能（AI ドラフト・パイロット抽出・一括抽出・失敗分の再実行・引用の AI 再特定・論文への質問のいずれか）の直前に同意画面が 1 回だけ出ること ②「キャンセル」・Esc では LLM API へ何も送られないこと（DevTools の Network で確認）③「同意して続行」の後は同じプロファイルで二度と出ないこと ④Options の「同意を取り消す」で次回また出ること ⑤スクリーンリーダー（VoiceOver / NVDA）でダイアログ名と本文が読まれ、フォーカスがダイアログ内に留まること |
| 抽出に推論の強さを渡す（issue #381・PR #388） | 実 API | **✅ 確認済み（2026-10-21、同じ確認の中で）**: Options の推論の強さを medium にして一括抽出を実行し、Gemini（gemini-3.5-flash）への要求の `generationConfig.thinkingConfig.thinkingLevel` が `medium` で、応答が 200。Anthropic の `output_config.effort` と OpenRouter / OpenAI 互換の `reasoning_effort` は未確認 |
| `tabs` 権限を外した後のタブの開閉（issue #381・PR #389） | 実機（インストールした拡張） | **✅ ほぼ確認済み（2026-10-21、`tools/selenium/issue381Check.mjs perm tabs`）**: manifest に `tabs` が無い／Picker のタブが `chrome.tabs.create` で開き、手で閉じると取り込みは始まらずキャンセル扱いになる／popup から app へ同じタブで移る。アイコンのクリックは Selenium から押せないため未確認（同じ `chrome.tabs.create` を使う Picker のタブは開いている）。Picker でファイルを選んだ後にタブが閉じることは、Picker の取り込みが 403 になる既知の問題（#279）のため未確認 |
| サインインの前の告知と同意（issue #381・PR #445）と AI の同意の版 2（PR #443） | 実機（インストールした拡張） | **✅ 確認済み（2026-11-07、Selenium の専用プロファイルで master f6649e6 の dev ビルド。スクリプトは未コミットの `tools/selenium/issue381SigninCheck.mjs`）**: ①ログアウト後の未ログインの表示に告知と「同意して Google でログイン」が出て、押すと認可より先に `signInDataConsent` が版 1 で記録され、本物の Google の認可を経てログイン済みの表示に戻り、小窓は出ない ②記録の無いログイン済みのプロファイル（旧版からの更新と同じ状態）で小窓が出て、その間プロジェクト欄は出ず、Esc では閉じず、「同意して続行」で版 1 が記録され、開き直すと出ない ③AI の同意を版 1 で記録すると設定ページで「まだ同意していません」と扱われ、説明を開くと新しい Gemini の無料枠の文が出て、キャンセルでは記録が変わらず、同意すると版 2 で記録される。③は実行前のゲートと同じ判定（`isCurrentAiDataConsent`）を単独の設定ページで見た。プロファイルで開いていたプロジェクトのシートに入れずロールの確認で止まったため、AI 機能の入口からの確認はしていない（入口からの出し直しは E2E `app-ai-consent.spec.ts` で確認済み） |
| 選択肢の提案の全文の記録と同意の版 3（issue #381・PR #453） | 実機（インストールした拡張） | **①② 確認済み・③ 未実施（2026-11-08、Selenium の専用プロファイルで master 3aac386 の dev ビルド、プロジェクト「実機確認 20261107-2151」。スクリプトは未コミットの `tools/selenium/check453.mjs`）**: ①表のデザインの新しい版の編集表で「選択肢の提案」を 1 回実行すると、実際の Gemini API から候補が返り、LLMApiLog に purpose = suggest_enum・prompt_version = 1 の行が 1 行増え、その prompt_ref と response_ref がプロジェクトの logs/llm の JSON（prompt は messages の全文を含む）を指す。提案と編集は取り消し、表のデザインは変えていない ②AI の同意を版 2 で記録すると、提案の前に同意画面が出直し、送る内容に「パイロットの抽出値（最大 30 件）」の項目があり、同意すると版 3 で記録される ③RoB の判定セルで未確認の AI の SQ 回答から提案が出ているときの注意は、このプロジェクトに RoB の項目が無いため未実施（単体テストでは確認済み） |
| 判定のときに見ていた AI の値と引用の記録（issue #384・PR #444）と裁定の出所の記録（issue #385・PR #448） | 実シート（Selenium ハーネスで作った確認用プロジェクト） | **①②④ と旧行の読み込みは実施済み（2026-11-07、プロジェクト「実機確認 20261107-2151」）**: #444 より前のビルドでプロジェクトを作り、デモ論文 2 本を抽出し、1 本目の 54 セルを判定した（Decisions 11 列・Evidence 21 列）。master（6ddf103 以降）のビルドに替えて、①2 本目の 58 セルを判定すると Decisions が 15 列へ伸び、新しい行に `seen_evidence_ids`・`seen_ai_value` が入った。架空の 2 人目（owner の行を写し、1 項目だけ値を変えた）を足して裁定し、一致セルの一括採用 57 行が `bulk_match` / `A,B`、「A を採用」1 行が `A` / `A` になった。一致度カードに「2 人とも AI の値を見ながら検証」の注意が出た。②照合に失敗した Evidence 行を 1 件足して「AI で再特定」を押すと、Evidence が 24 列へ伸び、新しい行に LLMApiLog の log_id・応答のモデル版・プロンプト版 2 が入った（log_id は LLMApiLog の `relocate_quote` の行と一致）。④audit.csv は 37 列で、古い判定 54 行は新しい列が空のまま読め、新しい判定 116 行は記録された ID の Evidence が全件そのまま添付された。**③（旧版の拡張で伸びたシートを開く）は実機では未実施**: 旧版の読み込みは先頭 11 列（Evidence は自分の知る列まで）しか照合しないことをコードで確かめた |
| 操作ツアー（issue #332） | 実機（オーナー・レビュアーのアカウント） | **未実施**: ①オーナーの初回の Home に案内の帯が出て、操作の邪魔にならないこと ②実際の文献取り込み・プロトコルの保存・表のデザインの確定で手順が進むこと ③レビュアーのアカウントでは一覧にも帯にも「はじめての流れ」が出ないこと ④途中でタブを閉じて開き直すと続きから再開すること ⑤「パイロットと一括抽出」「検証の進めかた」「二重レビューと裁定」「エクスポート」が実際のデータで最後まで進むこと ⑥AI の結果を見るレビュアーは利用条件を満たすと「検証の進めかた」だけが一覧に出ること（独立レビュアーには表示されない） ⑦引用削除・担当セット分割の `blockTarget` 手順では、実際の画面でもマウスクリック・フォーカス後の Enter で対象の処理が起きないことを確認する |
| #322 | 実機・実 API（実 Sheets） | **✅ 完了（2026-10-07。表示と離脱前の待ちは動く。2.2 秒間隔では待ちが溜まらず、取りこぼしは再現しなかった。記録は [manual-testing.md](manual-testing.md)「2026-10-06 に気づいた点」の 5）**: `tools/selenium/issue307Check.mjs` の `verify-all` で判定を 2.2 秒間隔で連続して押し、「保存中（n 件）」の件数が増えていくこと（待ちが溜まること）と、全件がシートに入ってから表示が消えることを確認する |
| ストア API による提出 | 実 API（Chrome Web Store） | upload / publish は実 API でしか確認できないため、v0.12.0 の提出で初回確認する。fetchStatus とトークン更新は 2026-10-04 に実 API で確認済み |
| mammoth / pdfjs の遅延チャンク | 実機（拡張の実インストール） | **未実施**: docx プロトコル取り込みと PDF 表示を行い、拡張の CSP 下で `chrome-extension://` URL から `chunks/mammoth.js` / `chunks/pdfjs.js` を取得して動作することを確認する（jest のモック・HTTP 配信の E2E では拡張オリジンの挙動を確認できない） |
| #267 | 実機・実 API（実プロジェクト） | **✅ 完了（2026-09-30。オーナーが実施・issue クローズ）**: S9 の同期間の費用合計が Google AI Studio の請求額から大きく乖離しないか確認する（jest では実請求を確認できず、価格表と思考トークン倍率は推定）。予算設定後の Meta を旧版拡張で開くとヘッダエラーになること（owner 了承済み）、新版では開けることも確認する。 |
| #62 | **実機（実 Google アカウント 2 つ）** | **✅ 完了（2026-07-19）**: §7.3 の設計成立条件は「共有フォルダの Picker 選択では配下ファイルが読めない」= 不成立が確定（2026-07-18）→ ファイル単位付与（issue #139・PR #140。hosted picker `view=files` + `setFileIds` 全選択）へ設計変更して決着。招待 → Drive 自動共有 → シート許可 → ファイルアクセス付与 → `#/verify` 読出し（2026-07-18）に続き、検証（with_ai / independent）→ arm マッピング → 裁定 → consensus エクスポートの通しも全項目問題なし（2026-07-19。記録は [manual-testing.md](manual-testing.md) §5-6-1・§5-6-2） |
| #63 | 実機（2 アカウント） | 裁定フローの通し・arm 並べ替えマッピング（note `arm_mapping:{...}` の永続化 → 再入場復元）は **2026-07-19 の #62 通し（§5-6-2）で確認済み**。**残り**: 3 名以上のペア選択（§5-6-3。3 アカウント目が必要）と v1 簡略化解消の実装残（裁定ハイライト・offlineQueue 等） |
| #141 | 実機（多数文献プロジェクト） | 実装済み分（PR #150 差分付与・スキップ導線 / PR #149 file_ids の ready 応答経由 + ページハンドシェイク。2026-07-19）の実機確認: ①差分付与の収束（2 回に分けた選択 → 不足件数表示 → 残りだけ再提示）②スキップ導線（Drive 側で削除したファイルがあるプロジェクトでゲートが開き、検証画面で該当文書だけ個別エラー）③別端末での自己修復プローブ ④新ページ（picker.html 2026-07-19a デプロイ済み）での files モード付与 ⑤`setFileIds` の件数上限（数百 ID で Picker の一覧表示が欠けないか）。⑤の観察後にチャンク分割 / バンドルファイル方式の要否を判断 |
| #68 | 実機（実 tiab-review Sheet + 実データ） | tiab の Sheet 直読み・include 抽出・取り込み PDF との DOI / PMID 突き合わせ（URL 形式 DOI・OA 直リンク fulltext_url・`fulltext_ai_active_round` 実値・fulltext スクリーニング途中のシートを含める）。**Picker 許可導線（issue #142）は ✅ 実機確認済み（2026-07-19）**: 初回 403/404 → 「Google で許可する」→ Picker 付与 → プレビュー自動リトライ成功を実 tiab-review シートで確認し、#142 はクローズ済み（実装は PR #145）。残りは Sheet 直読み〜突き合わせの上記項目 |
| tiab-review 引き継ぎ（S1「tiab-review から引き継いで作成」+ S3 引き継ぎパネル。※Q2） | 実機（実 tiab-review Sheet + 実 Drive） | **✅ 完了（2026-07-19。実装 = PR #158）**: ①S1 の全シート選択 Picker（`view=spreadsheet`・`file_id` なし）での tiab シート選択 = drive.file 付与 → References / Decisions 直読み ②プロジェクト自動作成 → `#/documents` 直接遷移 → 引き継ぎパネル表示 ③include の `fulltext_url` 由来 ID での files モード Picker（全選択）→ 一括取り込み → 反映プレビュー自動表示 → 確定、の通しを実機確認し問題なし。据え置きの見た目課題（機能影響なし・必要になったら対応）: 全シート選択時も hosted picker のタイトルが「プロジェクトのスプレッドシートを選択」のまま（ページ側の文言分岐は未実装・要デプロイ） |
| #102 | 実 API（実 Drive・`drive.file` スコープ） | 重複取り込み判定が使う `md5Checksum` が実スコープで取得できるか（`files.list` / `files.get?fields=md5Checksum`。stub では担保不能）。同じ PDF を再選択 / 再ドロップ → 進捗行に「スキップ（理由）」が出ること |
| #69 | 実 API（実 Sheets・数万行） | 一括 append で 429 / リクエストサイズ超過が実際に出るか（ローカルはコード確認 + チャンク実装まで。**バグ発見自体は 2026-07-12 のローカル負荷試験で完了**、実 API 再現は未） |
| #61 | 実 API（実 LLM） | **✅ 完了（2026-08-02。結論 = 出力トークン制約には当たらない。1 study 複数回コールへの分割は不要）**: 本番のプロンプト / `extractDataResponseSchema` / `planRun` / `GeminiProvider` をそのまま import した Node プローブ（`experiments/extraction-benchmark-real/src/robTokenProbe.ts`。gitignore 配下）で、実 gold ベンチの実 RCT 2 本 × 6 ケース = 14 コールを gemini-3.5-flash（prompt v9）で実行。**14/14 が `finishReason=STOP`**・format_error / rejected ゼロ。実測出力トークン: RoB2 SQ 単体 3,937〜4,364（24 項目 → 34 要素）/ ROBINS-I SQ 単体 4,389（36 → 50）/ QUADAS-3 単体 3,974〜4,561（37 → 51）/ QUIPS 単体 2,141（14 → 24）。**分割せず 92 項目を 1 コールに押し込む最悪ケースでも 16,427 トークンで打ち切りなし** = 既定上限は少なくとも 16.5k 超で、section 分割後の RoB バッチ（≤ 4.6k）には 3 倍以上の余裕がある。**限界**: ①ROBINS-I / QUADAS-3 / QUIPS は手持ちの実 PDF が RCT のみのため適用対象外の研究デザインに対する実測（プロンプトが「RCT なら全 not_reported」と指示するため値・quote が短くなる方向。ただし RoB2 実測の 116 トークン/要素を ROBINS-I の 50 要素に当てても ~5,800 トークンで余裕は大きい）②Gemini のみ（`executeRun` は `maxOutputTokens` を渡さず provider 既定に委ねるため、OpenRouter / OpenAI 互換 / Anthropic は未検証。とくに Anthropic は `DEFAULT_MAX_TOKENS = 16,000`〔`src/lib/llm/AnthropicProvider.ts`〕が効くので 1 コール最悪ケース級は打ち切られうる — 現行の section 分割が効く限り実害なし）。**副次的発見（#61 の判断は変えないが記録）**: `planRun` の出力トークン概算が RoB 系で ~2.2 倍過小（`ENTITY_INSTANCE_ESTIMATE.rob_domain = 1` だが judgement / support 行は 1 項目でドメイン数ぶんの要素を吐く）。また抽出 68 項目（概算 9,225・実測 11,031〜13,563）が `maxOutputTokensPerCall = 8,000` 超過の警告を出すが実際は完走しており、予算が保守的すぎる |
| #80 | 実 API（実 Sheets・既存プロジェクト） | `ExtractionRuns` が旧 14 列ヘッダの既存プロジェクトで抽出を実行し、`ensureRunFieldIdsColumn` がヘッダを `field_ids` 込みの 15 列へ自動拡張すること（E2E はモックが最初からフルヘッダを返すため PUT 経路は unit テストのみ）。あわせてサブセット抽出 → S8 で「対象外 field は過去 run の値が残る」合成表示の目視確認。**✅ 実機確認済み（2026-07-13）** |
| #95 層 1 | 実機（拡張の実インストール） | 同梱 CMap（`dist/cmaps/`）が MV3 実機で `chrome-extension://` URL 経由でロードされること = 和文 PDF（fixture の J-STAGE 論文）の取り込みで `text_status = ok` になり、S8 でハイライトが出ること（jest は `getDocument` をモック、E2E の合成 PDF は CMap を要求しないため実機のみで確認可能） |
| #95 層 2 | 実 API（実 LLM） | 和文論文 1〜2 本での抽出 smoke（quote が原文（日本語）のまま返り、exact / normalized でアンカリングされること）+ 英語論文の非劣化確認（`experiments/extraction-benchmark-real` でプロンプト v6 → v7 の比較。issue #95 層 2 のベンチゲート = マージ前に統合担当がローカル実施し、結果を PR に記録する） |
| #106 | 実 API（v0.1.0 で作成した 15 列プロジェクト） | 抽出実行で `ExtractionRuns` ヘッダが `warnings` 込みの 16 列へ自動拡張され（`ensureRunOptionalColumns`。#80 と同じく E2E モックはフルヘッダを返すため 15→16 列の PUT 経路は unit テストのみ）、既存 run 行の読み出し（S8/S9 の合成表示・S6 履歴）が壊れないこと。v0.1.0 一般公開後の全実ユーザープロジェクトが次回 run でこの移行を踏む |
| draft-schema プロンプト版数 2（レビュータイプ適応） | 実 API（実 LLM） | scoping / DTA / 予後の実プロトコル + サンプル論文でドラフトを実行し、①scoping で arm / outcome_result 項目を出さないこと ②DTA で index test ごとの TP/FP/FN/TN・閾値項目が outcome_result（arm なし）で出ること ③予後で因子 × アウトカムの効果推定値 + CI が outcome_result で出ること ④介入比較プロトコルの提案品質が版数 1 から劣化していないこと（jest はプロンプト文言の固定のみで、実モデルの提案挙動は担保できない） |
| #128〜#131（OAuth スコープ移行） | 実機（実 Google アカウント 2 つ + 実 Drive 共有） | **✅ 完了・#128 クローズ済み（2026-07-19）**: v0.2.0 をストア公開（release-build スキル。zip 検証 + gh-pages picker.html 2026-07-19a 版確認込み）→ 新同意画面が `userinfo.email` + `drive.file` の 2 権限のみになることを実機確認 → **GCP 同意画面から `spreadsheets` を削除**し、削除後も認証・動作に問題なしを実機確認（100 人上限・未検証警告の対象外に到達）。判定基準の浸透待ち（目安 2 週間）と共同研究者確認は **v0.1.0 の既存ユーザー不在のため省略**と判断。Picker 誘導系（共有シート URL → 誘導 → Picker 付与 → 再接続、既存コラボレータ再入場）は #62 / #142 の実機通し（2026-07-18〜19、[manual-testing.md](manual-testing.md) §5-6）で確認済み。旧一覧 ①〜⑪ の個別消化記録は #128 本文とコメント参照 |
| #127 PR1 / PR2（Anthropic 対応） | 実 API（実 Anthropic キー）＝**主要な不確実性は解消済み（2026-07-30）** | **✅ 済み（Node からの実 API 疎通。ハーネスは `debug/anthropic-real-check.ts`・`debug/anthropic-cors-probe.ts`。debug/ は gitignore）**: ①当時の Options 接続テストと同一ペイロード（`CONNECTION_TEST_SCHEMA` + `maxOutputTokens: 64`）が出荷 3 モデル（claude-opus-5 / claude-sonnet-5 / claude-haiku-4-5）すべてで `{"ok":true}` を返す = `max_tokens` の thinking headroom と haiku の effort deny list が実 API で妥当 ②**構造化出力のルート `type:'array'` は受理される**（`EXTRACT_DATA_RESPONSE_SCHEMA` / `DRAFT_SCHEMA_RESPONSE_SCHEMA` の実物で確認。`toAnthropicSchema` の `anyOf` 変換込み）→ 「公式が明示的に禁じていないため未決」だった §8-1 の懸念は解消 ③誤キーが `LlmProviderError(status=401)` へ写る ④**CORS は要 opt-in ヘッダと判明 → 修正済み**: `Origin` 付きリクエストは `anthropic-dangerous-direct-browser-access` が無いと 401（プリフライトも 400）、`true` を送ると 200 + `ACAO: *`。Chrome は拡張ページからの POST に Origin を付けるため必須で、host_permissions による CORS 免除では回避できない。**残り = 実機での形式確認のみ**（拡張の Options で「接続テスト」を押して成功トーストが出ること + S6 で 1 本パイロット抽出。Node では Origin が付かないため実機だけが最終確認になる） |
| #127 PR3（Azure OpenAI 対応） | 実 API（実 Azure テナント） | **未実施（テナントを持たないため本 PR では確認不可）**: ①実際のデプロイメント名 + `?api-version=...` クエリ文字列付き URL での疎通（`OpenAICompatibleProvider` を `authMode: 'azure_api_key'` で流用した実装が実 Azure レスポンス形式と噛み合うか）。②`api-key` ヘッダーでの認証が通ること。③拡張オリジン（`chrome-extension://`）からの `Origin` ヘッダー付きリクエストの挙動確認 — Anthropic 対応（#127 PR1/PR2）で `Origin` ヘッダーの有無だけで本文検査前に拒否される実例（`anthropic-dangerous-direct-browser-access` 要求）が見つかったため、Azure 側にも同種の未知の要件が無いか確認すること（事前にコードへ対策を先回りしない — 実機確認してから必要なら対応する） |
| LLM 接続の統合（Options「保存して接続を確認」・ローカル LLM） | 実機（拡張の実インストール）+ 実在のローカル LLM | **一部実施（2026-10-16）**: worktree のビルドを Playwright の Chromium に拡張として読み込み、実 Anthropic キーで「保存して接続を確認」の成功（モデル 14 件を取得）・存在しないモデル名（⑤のモデル文言）・不正キー（④の HTTP 401 文言）・Anthropic + 直接入力 `gemini-3.8-flash` の保存前停止を確認。ローカル LLM は localhost の擬似 OpenAI 互換サーバーで、Ollama プリセット・一覧取得・呼び出し・Authorization ヘッダー無し・外部 URL の拒否・再読み込み後の復元を確認（確認用のコピーだけ manifest の `host_permissions` に localhost を足した）。**未実施**: 本物の Ollama / LM Studio での疎通と、製品ビルドで `chrome.permissions.request` の確認画面を利用者が許可する流れ |
| #127 PR4（モデル一覧の自動取得） | 実機（拡張の実インストール）+ 実 API（実 Anthropic キー） | **実施済み（2026-10-16）**: 拡張オリジンからの `GET https://api.anthropic.com/v1/models` が成功（上の「LLM 接続の統合」行の確認で、Options の「保存して接続を確認」④がモデル 14 件を取得）。以下は当初の記録: `GET https://api.anthropic.com/v1/models` は `POST /v1/messages` と全く同じ Origin ヘッダの制約（#127 PR1/PR2 で確認済みの `anthropic-dangerous-direct-browser-access` 要求）を受けるはずだが、これは jest（fetch はモック）では検証できない実 API 依存の前提。拡張の Options で Anthropic を選び「モデル一覧を取得」を押して成功トーストが出ることを実機で確認すること。OpenRouter（認証不要の公開エンドポイント）・OpenAI 互換 API（保存済み URL からの `/models` 導出）は一般的な REST 呼び出しのためリスクは相対的に低いが、実在のローカル / セルフホスト OpenAI 互換サーバでの疎通確認もあわせて行えるとよい |
| Gemini Flash の 2027 年単価切り替え | 公式料金ページ（要ネットワーク到達） | **未実施**: 切り替え直前に Gemini 3.6 / 3.7 / 3.8 Flash の入力 $1.50 / 出力 $7.50 per 1M と適用日を公式料金表で再確認する。実装の境界は 2027-01-01T00:00:00Z。キャッシュ入力 $0.15 は入力単価 × 0.10 の導出値であり、あわせて確認する。 |
| 単価表の未確認モデル（`pricing.ts`） | 実 API または公式料金ページ（**要ネットワーク到達**） | 2026-08-31 の一斉再確認で **Anthropic 3 モデルのみ公式ページに到達でき**、`claude-sonnet-5` を $3/$15 → $2/$10 へ修正した（導入価格が標準価格として恒久化されたため）。**未確認のまま残っているもの**: ①`gemini-2.5-pro` の単価（$1.25 / $10.00）②`gemini-2.0-flash` の単価（$0.10 / $0.40）と**モデル自体が提供終了になっている可能性** （OpenRouter 2 モデルは 2026-09-30 に OpenRouter models API で確認して更新済み: `deepseek/deepseek-v4-flash` $0.14 / $0.28、`qwen/qwen3-235b-a22b-2507` $0.0875 / $0.35。あわせて OpenRouter は応答の `usage.cost`〔OpenRouter 自身が計算した実費〕を単価表より優先して記録するようにしたため、実行後の費用は単価表の値に依存しない。issue #267）。**推測で書き換えないこと** |
| キャッシュヒット計測（`cachedTokensIn`） | 実 API（実 LLM・各 provider） | プロンプトキャッシュのヒット分をコスト計算から割り引く実装を入れた（`ChatResponse.cachedTokensIn` → `LLMApiLog.cached_tokens_in` / `estimateCostUsd`）が、**各 provider が実際にキャッシュ関連フィールドを返すかは実 API でしか確認できない**（jest は fetch をモック）。確認すること: ①Gemini が `usageMetadata.cachedContentTokenCount` を返し、`promptTokenCount` がその内数になっていること（tiab-review-plugin の実測では内数だったが本拡張のプロンプト形状では未確認）②Gemini の implicit caching の**実効閾値**（公式は「モデルにより 2,048〜4,096」だが tiab の実測では `gemini-3.1-flash-lite` で約 6,400 だった。公式ドキュメントへ到達できず裏が取れていない）③section 分割された run で実際にヒットが出ること（CLAUDE.md の「≈79% ヒット」の再現）④OpenRouter で `usage: { include: true }` を送ったときに `prompt_tokens_details.cached_tokens` が返ること ⑤Anthropic は `cache_control` を送っていないため常に 0 になること |
| 同一 study バッチの逐次化 | 実 API（実 LLM・`maxConcurrency ≥ 2`） | ワーカーへ配る単位をバッチ → study へ変えた（`groupBatchesByStudy`）。**キャッシュヒット率が実際に改善するかは実 API でしか測れない**: カスタム tier で同時実行数を 2 以上にし、section 分割される規模のスキーマで抽出を回して `LLMApiLog.cached_tokens_in` を変更前後で比較すること。あわせて跨 study のスループット（study/分）が落ちていないことも `experiments/throughput/aggregate.mjs` で確認する |
| #127 PR5（reasoning effort の設定化。Anthropic の既定値 `low` の妥当性） | 実 API（実データ抽出ベンチマーク） | **未実施**: `AnthropicProvider` の `DEFAULT_EFFORT = 'low'`（未設定時に送り続ける値）は、thinking が `max_tokens` を食い潰さないための**防御的な選択**であり、精度計測に基づく選定ではない（`AnthropicProvider.ts` の `DEFAULT_EFFORT` コメント参照）。PR5 で reasoning effort が利用者に設定可能になったことで、`low` を既定のまま据え置くか、`medium`/`high` の方が抽出精度で優れるかは未検証。`experiments/extraction-benchmark-real/` の実データ gold で Anthropic モデル（claude-opus-5 / claude-sonnet-5）を対象に `low`/`medium`/`high` を比較し、既定値を見直すべきか判断すること（本 PR ではベンチマークを実行しない） |
| #109（QUADAS-3 flow 図 mermaid の遅延チャンク） | 実機（拡張の実インストール）＝**リスクはほぼ解消・残りは形式確認** | **CSP リスクは検証済み（2026-07-20）**: 主要リスク = MV3 デフォルト CSP（`script-src 'self'; object-src 'self'` = eval / `new Function` 禁止）下で mermaid が描画できるか、だった。①静的解析: mermaid バンドル全体で eval 系は d3-dsv の `objectConverter`（CSV パース）1 箇所のみで、flowchart 描画経路では呼ばれない。②実弾検証: dist を **MV3 と同一の CSP ヘッダを注入した配信**で実 Chromium に載せ、mermaid の E2E 2 本（遅延チャンクロード → SVG 描画 / 構文エラーのフォールバック）が pass。同 CSP 下で実ページスクリプトの `new Function` が `EvalError` でブロックされること（= CSP が実効）も確認済み。**残り = 形式確認のみ**: 実際の `chrome-extension://` オリジン + 実インストールで、実データの `quadas3_flow_diagram` セルの「図をプレビュー」を開き SVG 描画 + DevTools Network で `chunks/mermaid.js` 取得を目視（webpack publicPath の `chrome-extension://` 解決は PR5 で `__webpack_require__.p` を静的確認済み）。#128 の release-build 実機確認とまとめて実施可能。**留意**: mermaid 13 は `@mermaid-js/mermaid-base` と `@mermaid-js/diagram-flowchart` を同梱し、フロー図だけを登録する。未登録の図種には未対応の理由を表示する |
| #375（S1「最近のスプレッドシート」の絞り込み） | 実 API（実 Drive・`drive.file` スコープ） | **✅ 完了（2026-10-17）**: Selenium の実機プロファイルで PR #376 のビルドを読ませて確認した。実 Drive の最近のシート 10 件（うち tiab-review のシート 2 件）とローカル履歴 5 件に対し、一覧は 14 件から 12 件になり、tiab-review の 2 件だけが消えた。拡張のトークンで各シートのタブ名を直接引いた正解と、6 回とも順序まで一致した。表示までの時間は、判定の記憶を消した初回が 1.1〜1.2 秒、2 回目以降が 0.7 秒前後（1 回だけ 2.0 秒）で、files.list 自体が約 1 秒かかるため、検査による上乗せは初回だけの約 0.4 秒だった |
| #245（S1「最近のスプレッドシート」プルダウン） | 実 API（実 Drive・`drive.file` スコープ） | **未実施**: ①`files.list?q=mimeType='...spreadsheet'&orderBy=recency` が `drive.file` スコープで実際に返す集合（想定 = この拡張が作成したシート + Picker で許可したシートのみ）②**他人から共有された（Picker 許可済みの）スプレッドシートが候補に出ること**（本 issue の主目的。jest / E2E はどちらも `files.list` をモックするため実 API でしか確認できない）③候補に混ざる非プロジェクトシート（tiab-review のシート等）を選んだときに、遅延検証で既存の検証エラー文言が出ること |
| #247（Sheets 部分書き込みの検知） | 実 API（実 Sheets・大量行の append） | **未実施**: ① Evidence のような大量行（数十〜数百行）の `appendRows` で実 API が返す `updates.updatedRows` が実際に送信行数と一致すること（本 PR の検証ロジックは `updates.updatedRows` を最優先で信頼する設計のため、実 API がこのフィールドを常に正しく返すことが前提）。② `appendRows` へレスポンス検証（`SheetsPartialAppendError`）を追加したことで、既存の抽出フロー（S6/S7 のパイロット・一括抽出、Evidence の N study ごとのバッチフラッシュ）が壊れていないこと（誤検知で正常な run が `save_failed` に落ちないか）を実機で確認する |
| #214（GitHub Pages の公開ページ + ストア掲載への反映） | **運用作業（gh-pages デプロイ + ストアダッシュボード）** | **✅ 完了（2026-08-03）**: ①gh-pages ルートへデプロイ済み（`51da892` 初回 → `625aa61` 言語切替 i18n → `8880e91` 操作解説動画の埋め込み）。4 ページの表示・相互リンク・スクリーンショット表示・言語切替（切替ボタン / `?lang=en` / ページ遷移後の保持）を PC 幅・スマホ幅で確認 + `picker.html` の従来動作も確認 ②ストアダッシュボードでプライバシーポリシー URL を `https://youkiti.github.io/sr-data-extraction-plugin/privacy-policy.html` へ差し替え、「ウェブサイト」欄へ `https://youkiti.github.io/sr-data-extraction-plugin/` を設定 ③拡張内の 3 導線（app ヘッダ「ヘルプ」/ popup フッタ / Options 末尾）から実 URL が新規タブで開くことを実機確認。以下は当初の作業内容（記録として残す）: ①`hosted/` の 4 ページ（index / help / privacy-policy / terms-of-service）+ `style.css` + `lang.js` + `screenshots/` を `gh-pages` ルートへデプロイし（手順は [hosted/README.md](../hosted/README.md) の「公開ページ」節）、各 URL の表示・相互リンク・スクリーンショット表示・**言語切替**（切替ボタン / `?lang=en` / ページ遷移後の保持）を **PC 幅とスマホ幅**で確認 + `picker.html` が従来どおり動くこと ②ストアダッシュボードで**プライバシーポリシー URL** を `.../privacy-policy.html` へ差し替え、「ウェブサイト」欄へルート URL を設定し、審査への影響（再審査の要否・所要日数）を確認 ③拡張内の 3 導線（app ヘッダ「ヘルプ」/ popup フッタ / Options 末尾）からデプロイ後の実 URL が新規タブで開くこと（E2E は href の一致までしか担保しない） |
| #249（Google API 失敗の診断ログ。`ApiErrorLog` タブ新設） | **実機（実 API）確認が必要** | **未実施**: ①既存プロジェクト（`ApiErrorLog` タブ無し）で最初の失敗記録時にタブが自動作成されること（`Reviewers` 導入時と同じ後方互換パターンだが、jest は fetch モックのため実 Sheets での `addSheetTab` → `writeHeaderRow` → `append` の実挙動は未確認）②実際の失敗（例: 権限の無いファイル ID で Drive `alt=media` を叩いて 404、または一時的にネットワークを切って `pdf_load` を失敗させる）が `ApiErrorLog` へ `context` / `api` / `http_status` 付きで記録され、復旧後にローカルキューがフラッシュされること |
| #263（担当セット・`ReviewSets` タブ新設） | **実機（複数の Google アカウント）確認が必要**・LLM の実 API は不要 | **✅ 完了（2026-09-30。オーナーが実施・issue クローズ）**: owner + reviewer 3 名程度（3 アカウント以上）で ①担当外の study が reviewer の `#/verify` 一覧・Home に出ないこと ②reviewer の Picker 許可の対象が担当 study + calibration の文書に絞られること（adjudicator は全件）③3 人目が担当外の study に判定を付けても、裁定のペアが担当どおりになり担当外の判定が警告付きで除外されること・κ に入ること ④calibration の全ペア一致度 ⑤既存プロジェクト（`Studies` に `review_set` 列が無い・`ReviewSets` タブが無い）で挙動が変わらず、初回の分割で列とタブが自動で作られること ⑥reviewer アカウントで Sheets の `ReviewSets` を直接書き換えた行が無視され owner に警告が出ること |
| #266（判定メモ・再パイロットの既定選択） | 実 API（LLM） | 改訂案の作成は #277 へ持ち越し（実 API で非パイロット論文の正確度低下を確認済み） |
| #264（論文への質問パネル・`ask-paper` skill） | **実 API（LLM）確認が必要** | **✅ 完了（2026-09-30。オーナーが実施・issue クローズ）**: ①実 API で引用の照合率（fuzzy 以上の割合）を数本の論文・数問で測る ②日本語論文で、引用が翻訳されず原文のまま返り照合できるか ③スキャン PDF（`no_text_layer`。本文テキストが無い / 少ない文書）での挙動 — 本文が無い文書は文脈に入らないため、回答が「見つからない」になるか・誤った引用を返さないか ④1 質問あたりの実測の費用・トークン数（`LLMApiLog.purpose = ask_paper`）と、同じ study への 2 問目で Gemini の暗黙キャッシュが効くか（`cached_tokens_in`）⑤`LLMApiLog` の該当行で `prompt_ref` / `response_ref` / `prompt_summary` が空であり、Drive の `logs/llm/` に質問・回答のファイルができないこと |
| #275（1 項目から複数箇所の quote を抽出する。プロンプト版数 10） | **実 API（実 LLM）+ 実 Sheets（既存プロジェクト）** | **①〜③ 実施済み（2026-09-30。記録 = 非公開ベンチ `PLAN-20260930-issue275.md` の「実行後の追記」）**: ①質的研究 3 本（gemini-3.5-flash）で、2 本はテーマ別の引用 3 件・12 件が全件 exact で照合（いずれも本文中の参加者の発言。単語だけの引用 0 件）。ブロック引用を含む 1 本は応答の JSON が 3 回中 2 回崩れ、パーサが「未報告」として素通ししていたため、崩れた要素を形式不正として破棄し run を partial_failure にするよう直した（崩れなかった回は引用 11 件・failed 0）②非劣化: 版数 10 の項目正確度 72.4%（版数 9 は 68.9%。事前基準 66.9% 以上）。本文の出力トークンは 6〜16% 増 ③版数 9 で作ったプロジェクト（SchemaFields 15 列 / Evidence 18 列）で、版数 10 のビルドで ON の版を確定・パイロットすると `max_quotes` / `quote_theme` / `quote_seq` が自動で追加され、S8 の引用一覧と引用ごとのハイライトジャンプが動いた（Selenium + 実 Google アカウント）。**残り**: ④問い合わせ者への回答（コード作業ではないため issue は 2026-09-30 にクローズ）。テーマの粒度（大分類か小分類か）は文脈で変わるため、ヘルプの例に粒度の指定を足した |
| #294（引用全体の照合失敗時の断片照合） | **実機（実 PDF）。実 API は不要** | **Playwright で確認済み（2026-10-04）**: 実 PDF（fixture の PMC10715657）を E2E ハーネスの検証画面で開き、本番の断片照合で作った Evidence 行（同じページの改行つなぎ・省略記号つなぎ・ページまたぎ・短い断片を隣とつないだもの・別ページの fuzzy 一致）の全 10 断片が、引用一覧の「ハイライトへ」からそれぞれ正しい表のセル / 見出しにハイライトされることを目視で確認。分割しない引用は従来どおり「AI で再特定」が出る。**未実施**: 拡張として読み込んだ Chrome + 実 Drive での通し（抽出実行 → 検証） |
| #307（enum 項目の複数選択 + 節の見出し・引用の編集・PDF からの追加・裁定での最終の根拠。プロンプト版数 12） | **実 API（実 LLM）+ 実 Sheets（既存プロジェクト）+ 2 アカウント** | **実 API は実施済み（2026-10-04。記録 = 非公開ベンチ `PLAN-20261004-issue307.md`）**: 不眠 SR 10 本の項目正確度 76.6%（版数 9 は 75.5%。非劣化）、質的研究 3 本で複数選択 9 セルの全要素が許容値内・引用 18 件すべて照合成功。**実機（1 アカウント）は実施済み（2026-10-05。記録 = [docs/manual-testing.md](manual-testing.md) §9 の #1〜#6）**: 既存プロジェクトで `SchemaFields` 16 → 19 列・`Evidence` 20 → 21 列・`QuoteSets` タブの作成、S8 の付け外しチップ、引用の削除と復元、実 PDF で文を選んでの追加、`study_wide` の 1/0 列と `evidence_quotes` の 17 列を確認。**裁定の画面とテキスト層は実施済み（2026-10-06。記録 = manual-testing.md §9 の #7a・#8）**: 架空の 2 人目の行をシートへ書き込み、順序を逆にした群の対応づけ・両者の引用の並び・採用した引用の `is_final = TRUE` を確認。回転つきのページ（90°・270°）・2 段組・表の中の文字・125〜200% でテキスト層とハイライトの位置が合い、スキャン PDF では文を選べないことを確認。**未実施**: 実在の 2 アカウント（with_ai と independent）での裁定 — 2 人目のアカウントが共有されたシートと PDF を読めること、independent の人が足した引用が裁定まで相手に見えないこと（manual-testing.md §9 #7b）。**気づいた点**: AI の引用が 0 件のセルに人が引用を足すと「あとから抽出された AI の引用があります」と出る／裁定画面で引用の一覧が狭い列に入る — どちらも同じ PR で修正し、実機で確認済み（同 §9「2026-10-06 に気づいた点」）。判定を続けて押してすぐ閉じると最後の数件が入らない件は issue #322 |
| #282（pdfjs の JavaScript 版デコーダを同梱から除外） | 実機（拡張の実インストール） | **未実施**: 実インストールした拡張でスキャン PDF（CCITTFax / JBIG2 / JPEG2000 の画像を持つもの）を開き、ページが白紙にならないこと。E2E は manifest と同じ CSP を掛けた配信で描画を確認済み（`tests/e2e/pdf-ccitt.spec.ts`。CSP から `'wasm-unsafe-eval'` を外すと白紙になることも確認）。`chrome-extension://` オリジンでの確認は実機のみ。 |
| #315（S5 の相談用ドキュメント・Google ドキュメント作成） | **実機・実 API（実 Drive + 実 Google ドキュメント）。LLM の実 API は不要** | **未実施**: jest は `uploadTextFile` のモックで、HTML 本文の組み立てと「`text/html` で送り、メタデータの `mimeType` に `application/vnd.google-apps.document` を指定する」ことまでしか確認できない。実プロジェクトで S5 確定済み画面から作成し、①Drive の変換で Google ドキュメントになり、プロジェクトのフォルダに `スキーマ v{版} 相談用 {YYYY-MM-DD}` で入ること（`drive.file` スコープのままで作成できること）②見出し（h1〜h4）・表（枠線・列幅・長い引用の折り返し）・太字・「★」の印・箇条書きが変換後も読めること ③パイロットのある版（項目一覧の判定内訳・論文ごとの AI 例）とパイロットのない版（その旨の 1 行のみ）④複数選択・複数引用の項目と RoB 等の事前設定の読みやすさ ⑤同じ版で 2 回作ると別ファイルになること ⑥リンクが新しいタブで開くこと ⑦判定メモ・独立二重レビューの入力が本文に出ないこと、を目視する。変換で崩れる箇所があれば HTML のスタイル（表の属性・見出しレベル）を調整する |
| #293（outcome_result だけのバッチで群のキーを番号にする。プロンプト版数 11） | 実 API（実 LLM・実データ抽出ベンチマーク） | **実施済み（2026-10-04）**: 非公開ベンチの「outcome_result の 4 項目だけ・10 本・1 論文 1 コール」（#287 の条件 F）を、版数 11・`gemini-3.8-flash`・各 1 反復で実行。成功した 9 本すべてで群のキーが `arm:1` / `arm:2` になり、検証で破棄された要素は 0 件。gold 報告済み 236 行に対する値の発見率（群が一致するもの）は 66.9% で、群を無視した発見率（66.9%）と一致した（修正前の測定は版数 10・`gemini-3.5-flash` で、10 本とも群が名前、群一致の発見率 0.0%・群を無視 72.9%。モデルが違うので、発見率の大小は前後比較にならない）。McCurry2016 は 2 試行とも出力トークン上限（MAX_TOKENS）で失敗し、26 行が run 失敗として分母に入っている。費用 1.02 USD。68 項目の本体ベンチは outcome_result の項目を含まず、送るプロンプトが版数 10 と同じなので回していない。**未確認**: `gemini-3.5-flash` での版数 11、section 分割された実プロジェクトでの通し |

**ローカルで完了確認できる（実機不要）**: #64 楽観ロック（2 コンテキストは jest で再現）・#65 数値整合性・#66 κ・#67 Methods カード（unit + E2E、#67 は軽い smoke 程度）・#60 CSV 契約（golden fixture + R 読み戻し確認。R は手作業だが拡張の実機は不要）。

> なお MVP（S1〜S10）の実機通しは [manual-testing.md](manual-testing.md) にシナリオ化済み。上記のうち #62 / #63 は同ドキュメントに二重レビュー版シナリオとして追記するのが素直。

### 不採用（記録）

| 項目 | 理由 |
|---|---|
| RevMan 直結 | R + AI の後工程へ委譲（#60 の CSV 契約で代替） |
| カスタムモデル一覧管理 UI・任意ヘッダー・独自認証 | OpenAI 互換 + ローカル LLM（localhost）+ 直接入力で実需カバー（requirements.md S11。版は [project-facts.md](project-facts.md) を参照） |
| pdf_native の born-digital 画像入力トグル | 入力方式は自動判定で確定・比較は experiments に委譲（requirements Q3） |
| 検証所要時間のアプリ内計測 / 同項目横断ビュー / R 雛形生成 / プロジェクトバックアップ / PMC OA XML / 表画像認識 | status-and-roadmap §4 提案3・7・9・11 / §3.3 で不要判断（Drive 履歴・pdf_native 等で代替） |
| 図表の高精度読み取りモード（issue #176） | 実 gold ベンチ（不眠 SR 10 論文・gemini-3.5-flash）で表由来項目正確度 +0.1pp・全体 +0.2pp と効果が誤差範囲、入力トークン +56%・コスト +14%。事前基準に従い実装（PR #178）ごと撤去。記録 = issue #176 コメント（2026-07-29）と非公開ベンチ REPORT-20260729 |
| 項目定義の「探し方 / 規則」列と AI による下書き（issue #285） | 実 gold ベンチ（不眠 SR の評価用 7 論文・gemini-3.5-flash・各群 1 回）で、項目正確度は なし 68.1% / AI の下書きを無修正で採用 66.4% / AI が調整用 3 論文の結果を見て手直し 57.4%（1 論文が出力トークン上限で失敗。その 1 論文を除く 6 論文では 3 群とも 67〜68%）。事前基準（+2pp 以上）を満たさず、下書きそのままでは照合成功率が 95.1% → 90.0% に下がり、入力トークンは +13〜16%。列とプロンプトの変更（PR #289）はマージせずに閉じた。記録 = issue #285 コメント（2026-10-04）と非公開ベンチ PLAN-20261004-issue285 |
| 整合性チェックの警告が付いた値を LLM に直させる機能（自動の修正・修正案の提示） | 警告を消すこと自体が目的になり、論文に無い値を書き込むおそれがある。太陽電池の論文からの抽出を調べた研究（[arXiv 2612.29853](https://arxiv.org/abs/2612.29853v1)、査読前）では、規則に反した記録を LLM に直させると、GPT で 298 件中 272 件（91.3%）、Qwen で 150 件中 128 件（85.3%）に、規則は満たすが原文と違う値が入った。規則に反した記録の 71.6% は、原文にある矛盾を正しく写したものだった。分野と規則が違うので、割合は本拡張には当てはめない。警告は表示だけにとどめ、値は人が PDF を見て決める（2026-12-25 本人決定） |

---

## 付録: MVP 完了までの計画（タスク A〜E・全消化済み）

> 以下は v0.1.0 公開（2026-07-12）までの計画。タスク A〜E はすべて消化済み。履歴として保持する。

## タスク A: ドキュメント整合の修正

### 目的

実装が進んだのにドキュメント上のステータス記述が「実装未着手」のまま残っており、新規参加者が混乱する。3 箇所を実態に合わせる。

### 変更対象と修正内容

1. **[requirements.md](requirements.md) 冒頭（4 行目付近）** — `**ステータス**: 要件定義フェーズ（実装未着手）` を「S1〜S10 実装済み・実機通し確認完了（2026-07-03）。残タスクは docs/remaining-work-plan.md」の趣旨に更新。Q8 の注記（閾値はベンチマーク設計時に最終確定）は残す。
2. **[README.md](../README.md) 冒頭（5 行目付近）** — `> **開発ステータス**: スケルトン段階（要件定義完了・画面実装はこれから）` を「MVP 機能実装済み（S1〜S10）・リリース準備中」の趣旨に更新。
3. **[CLAUDE.md](../CLAUDE.md) の Picker 注記** — 「**GitHub Pages（gh-pages ブランチ）へデプロイ済みだが実機での Picker 動作確認は未実施**」という記述は、2026-07-03 の通し確認（§1 Picker OK）と矛盾する古い記述。実機確認済みに書き換える。[hosted/README.md](../hosted/README.md) にも同様の注記があれば同時に更新する。

### 完了条件

- [ ] 上記 3（+1）箇所が更新され、他に「実装未着手」「これから」系の古い記述が grep（`実装未着手|画面実装はこれから|動作確認は未実施`）で出てこない
- [ ] コード変更なしのため CI-1 が通ればよい

---

## タスク B: CI-2（Playwright E2E を CI へ追加）

### 目的

[test-strategy.md](test-strategy.md) §4 で「CI-2: フェーズ 2〜3（E2E spec が安定してから）」と決めた段階導入の後半。ルート別 E2E spec は全画面分（`tests/e2e/` の 11 本）揃い、実機確認も終わったので着手条件を満たしている。

### 背景知識

- E2E は `npm run test:e2e`（= `playwright test`）で動く。[playwright.config.ts](../playwright.config.ts) の `webServer` が **`npm run dev` で dist/ をビルドしてから** `tools/playwright-server.js` で `http://localhost:4400` に静的配信する。つまり CI 側で別途ビルド手順は不要。
- 実 PDF fixture（pilot / verify spec が使う）はリポジトリにコミットされておらず、[tests/fixtures/pdf/fetch-pdfs.ps1](../tests/fixtures/pdf/fetch-pdfs.ps1) で PMC からダウンロードする。ubuntu ランナーには pwsh が同梱されているので ps1 がそのまま動く（test-strategy.md §4 の想定どおり）。
- `.env` は不要（dev ビルドは `OAUTH_CLIENT_ID` 空で通る。CI-1 が現に `npm run dev` を .env なしで回している）。

### 実装手順

1. [.github/workflows/ci.yml](../.github/workflows/ci.yml) に `e2e` ジョブを追加する。既存 `check` ジョブとは独立に並列実行させる（`needs:` は付けない。lint 失敗と E2E 失敗は別々に見えたほうがデバッグしやすい）:

   ```yaml
   e2e:
     runs-on: ubuntu-latest
     steps:
       - uses: actions/checkout@v4
       - uses: actions/setup-node@v4
         with:
           node-version: 22
           cache: npm
       - name: 依存関係のインストール
         run: npm ci
       - name: Playwright ブラウザの取得
         run: npx playwright install --with-deps chromium
       - name: PDF fixture の取得
         run: pwsh -NoProfile -File tests/fixtures/pdf/fetch-pdfs.ps1
       - name: Playwright E2E
         run: npm run test:e2e
   ```

2. ファイル冒頭のコメント（「Playwright E2E は CI-2 で追加する」）を「CI-2 導入済み」に更新する。
3. PR を出して Actions 上で green になることを確認する。**flaky（再実行で通る失敗）が出たら握りつぶさず、spec 側の待ち条件を直すか報告する**（作業原則 3・6）。

### 落とし穴

- fetch-pdfs.ps1 は外部（PMC）へのダウンロードなので、まれに落ちる。落ちた場合は再実行でよいが、恒常的に落ちるなら URL 切れを疑い README（[tests/fixtures/pdf/README.md](../tests/fixtures/pdf/README.md)）の選定基準に従って対処を報告する。
- `--with-deps` を忘れると ubuntu で chromium の共有ライブラリ不足で落ちる。

### 完了条件

- [ ] push / PR で `check` と `e2e` の両ジョブが green
- [ ] [test-strategy.md](test-strategy.md) §4 の表に「CI-2 導入済み（日付）」を追記（ドキュメント同期・作業原則 4）

---

## タスク C: S11 Options 拡充 — 既定モデル設定

### 目的

requirements.md §4.1 の S11 は「API キー、モデル管理、表示言語」だが、現状の Options（[src/options/bootstrap.ts](../src/options/bootstrap.ts)）は **Gemini API キー保存のみ**。このタスクでは「既定モデルの設定」を追加する。

**スコープ外（P1。手を付けない）**: OpenRouter カスタムモデル管理（requirements.md §7 で P1 と明記）・表示言語切替（UI 英語化自体が P1 のため、切替 UI も P1 と同時）。

### 現状の仕様（読んでから始める）

- S5 スキーマ画面のモデル入力は**自由入力テキスト**（[schemaView.ts](../src/app/views/schemaView.ts) の placeholder `例: gemini-2.5-flash`）で、store の初期値は空文字（[store.ts](../src/app/store.ts) の `schema.model`）。
- S6 パイロット・S7 一括抽出は S5 で使ったモデルを引き継ぐ（extractService の「S6→S5 のモデル引き継ぎ」）。つまり**S5 の初期値に既定モデルを注入すれば下流全部に効く**。
- 単価表は [src/lib/llm/pricing.ts](../src/lib/llm/pricing.ts) の `MODEL_PRICING`（キーがモデル ID）。
- 秘密情報の保存パターンは [src/lib/storage/secretsStore.ts](../src/lib/storage/secretsStore.ts)（`chrome.storage.local` + trim + 空文字拒否）。モデル名は秘密情報ではないので **secretsStore には足さず、新規ファイルにする**。

### 実装手順

1. **spec 先行**: [ui-states.md](ui-states.md) §2（Options）に「既定モデル」の状態行を追記する（未設定 / 保存済み / 保存中 / 保存失敗。API キーと同じトンマナ）。
2. `src/lib/storage/settingsStore.ts` を新規作成:
   - 保存キー `settings.defaultModel`（`secrets.geminiApiKey` の命名に倣う）
   - `loadDefaultModel(): Promise<string | null>` / `saveDefaultModel(model: string): Promise<void>`（trim、空文字は `removeLocal` = 「未設定に戻す」扱いにする。API キーと違い空での解除を許す）
   - JSDoc コメントは日本語
3. **Options UI**（[options.html](../src/options/options.html) / [options.css](../src/options/options.css) / [bootstrap.ts](../src/options/bootstrap.ts)）:
   - 「既定モデル」テキスト入力 + `<datalist>`（候補 = `Object.keys(MODEL_PRICING)`）+ 保存ボタン
   - 起動時に保存値を input へ表示（API キーと違いマスク不要）
   - 保存時のステータス表示は既存の `options__status` を流用
   - 補足文: 「S5 スキーマ画面の初期値になります。単価表にないモデルはコスト概算が表示されません」
4. **S5 への注入**: schemaService（[src/app/services/schemaService.ts](../src/app/services/schemaService.ts)）のスキーマ素材読込時に、`schema.model` が空文字なら `loadDefaultModel()` の値で埋める。**ユーザーが画面で入力済みの値は上書きしない**（空のときだけ）。
5. **テスト**:
   - unit: settingsStore（保存 / trim / 空文字で解除 / 読み出し）、bootstrap（datalist 描画・保存フロー・失敗表示）、schemaService（空のときだけ注入されること）
   - カバレッジ 100% を維持
   - E2E: Options ページの spec は現状存在しないため新設は必須ではないが、`npm run test:e2e` 全体は必ず回す（作業原則 8）。余力があれば `options-smoke.spec.ts` を popup-smoke に倣って追加
6. **ドキュメント同期**: CLAUDE.md の「options〔API キー保存は実装済み〕」を更新。requirements.md の S11 行はそのまま（OpenRouter / 表示言語が P1 であることは §7 に記載済み）。

### 完了条件

- [ ] Options で既定モデルを保存 → S5 を新規に開くとモデル欄に反映される（実機で確認し、確認結果を報告に含める）
- [ ] 既定モデル未設定時の挙動が現状と同一（回帰なし）
- [ ] ui-states.md §2 と実装が一致
- [ ] 定型フロー（§0-4）全通過

---

## タスク D: 抽出精度ベンチマーク（Q8）→ 既定モデル確定

### 目的

requirements.md §8「既定 LLM モデルは抽出精度ベンチマークで確定してから固定する」（未決定事項 Q8）。現状 `experiments/` には anchor-spike しかなく、モデルベンチマークは未着手。これが**リリース（タスク E）前の最後の技術的ブロッカー**。

### 参照実装

tiab-review の `experiments/` 運用を踏襲する（tiab-review-plugin/AGENTS.md 参照。構成: `data/`（入力）+ `runner.ts`（tsx で実行）+ `results/`（JSON 出力）+ `logs/`）。原則:

- **採用基準を実行前に文書化する**（事前登録。結果を見てから基準を動かさない）
- **固定バージョンのモデル ID** を使う（`gemini-2.5-pro` のようなエイリアスではなく、日付付きスナップショットがあればそれ）
- API キーは `.env`（`experiments/` 直下、gitignore 済みであることを確認）

### 実装手順

1. `experiments/extraction-benchmark/` を新設し、`README.md` に**先に**以下を書いてユーザー承認を取る（ここがチェックポイント。承認前に API を叩かない）:
   - 比較対象モデル（候補: `MODEL_PRICING` にある Gemini 系。OpenRouter 系は P1 なので対象外でよい）
   - 評価指標（requirements.md §8 の案をそのまま採用: 項目レベル正確度 / not_reported 判定の感度・特異度 / quote アンカリング成功率）
   - 採用基準（例: 正確度最優先、同等ならコスト。「同等」の閾値もここで数値化する — Q8 で唯一残っている決め事）
   - データセット: 最小構成は fixture の実 RCT 2 本（[tests/fixtures/pdf/](../tests/fixtures/pdf/)。CC BY・アウトカム表あり・1 段組 + 2 段組）+ 手作業で作るゴールドスタンダード（各論文 × 代表スキーマ 15〜20 項目を人手で抽出した正解表 JSON）。本数を増やす場合は同 README の選定基準（PMC OA・CC BY）に従う
2. ランナーを実装する。**src/ の本番コードを最大限再利用する**こと（プロンプトの二重管理を避ける）:
   - プロンプト構築・応答パース: [src/features/extraction/skills/extractData.ts](../src/features/extraction/skills/extractData.ts)
   - 応答検証: `validateAiOutput`
   - アンカリング: anchoring 中核（anchor-spike が Node で pdfjs-dist を動かした実績があるので、その構成（tsx + @napi-rs/canvas 不要のテキスト層抽出）を流用する）
   - LLM 呼び出し: [src/lib/llm/](../src/lib/llm/) の `GeminiProvider` + `withRetry`
   - 実行は `npx tsx experiments/extraction-benchmark/runner.ts`（anchor-spike と同様に experiments 側に独立 package.json / tsconfig を置く）
3. `results/` に モデル × 論文 × 項目の生データ JSON と集計を保存し、`REPORT.md` に結果・採用モデル・判断根拠をまとめる（anchor-spike/REPORT.md のトンマナ）。
4. **確定の反映**（別コミット）:
   - [pricing.ts](../src/lib/llm/pricing.ts) の単価表を採用モデルの固定 ID で最新化
   - タスク C の既定モデルの「工場出荷値」（settingsStore 未設定時に schemaView placeholder へ出すモデル名）を採用モデルに更新
   - requirements.md の Q8 を「解決済み（日付・採用モデル・根拠は experiments/extraction-benchmark/REPORT.md）」に更新
   - CLAUDE.md の「既定 LLM モデルは…確定してから固定（Q8）」の注記を解決済みに更新

### 注意

- ベンチマークは実 API 課金が発生する。**実行前にコスト概算（モデル数 × 論文数 × トークン概算）を README に書き、ユーザー承認を得る**。
- ゴールドスタンダード作成（手作業）はユーザー（ドメインエキスパート）の作業になる可能性が高い。正解表の JSON スキーマだけ先に決めて依頼する形でよい。
- `experiments/` は jest のカバレッジ対象外（test-strategy.md §2「抽出精度はテストスイートの対象外」）。本体の `npm test` を巻き込まないこと。

### 完了条件

- [ ] README（事前登録）にユーザー承認が付いている
- [ ] REPORT.md に全モデルの指標と採用判断が記録されている
- [ ] 既定モデルが本体コード・ドキュメントに反映され、Q8 が解決済みになっている

---

## タスク E: リリース準備（Chrome ウェブストア公開）

> ✅ **完了（2026-07-12）**: Chrome ウェブストアで **v0.1.0 を一般公開**（[掲載ページ](https://chromewebstore.google.com/detail/sr-data-extraction-plugin/ibpbkgffgkmdmflamhadbcfjgfljjgip)）。当初は限定公開（unlisted）でのテスター配布を計画していたが（下記 2026-07-06 決定）、最終的に一般公開＝検索可能で掲載した。以下の本文は計画時の記録として残す。提出・審査の実施記録は [docs/store/README.md](store/README.md) の「提出前チェック」を参照。

### 目的

requirements.md §6（非機能要件）と §7（リリース計画 MVP 行）の「配る」部分。

**配布方式（2026-07-06 決定）**: zip の GitHub Releases 配布は行わず、アルファ配布から **Chrome Web Store の限定公開（unlisted）** を使う。参照実装 sr-query-builder は zip アルファ配布運用だが、この点は踏襲しない。理由:

- 拡張 ID が Store 版と一本化され、OAuth クライアント設定を 2 系統面倒見なくて済む
- テスターに「解凍 → デベロッパーモード → パッケージ化されていない拡張を読み込む」という開発者向け手順を踏ませない（デベロッパーモード拡張は起動時警告も出続ける）
- バグ修正が Store の自動更新で行き渡る（zip は再ダウンロード依頼が必要）

トレードオフは初回審査の待ち時間のみ。審査待ちの間にテストが必要な場合は、開発者向け手順（README の開発セットアップ節）どおり `dist/` を直接読み込めばよい。

### チェックリスト

1. **README 仕上げ**: データフロー図・funding 表記（KAKENHI 25K13585）・開発ステータス（タスク A）は済んでいる。残り: スクリーンショット（S3 / S8 / S9 あたり）、ユーザー向けセットアップ手順（開発者向けと分離。**Store のリンクからインストール → API キー設定 → OAuth 同意**の流れで書く。限定公開の間はリンクを知っている人だけがインストールできる旨を注記）。
2. **本番ビルド確認**: `npm run build` が通り、`dist/` を chrome://extensions で読み込んで S1→S10 が動くこと（manual-testing.md のシナリオを smoke として流用）。
3. **manifest 最終確認**: version・description（日本語）・permissions が requirements.md §2.1〜2.2 の説明（OAuth スコープは `userinfo.email` + `drive.file` のみ。2026-07-18 の issue #128〜#131 で `spreadsheets` を廃止）と一致すること。余計な permission が残っていたら報告。
4. **Chrome Web Store 提出物**（`docs/store/` を新設してまとめる）:
   - プライバシーポリシー（README のデータフロー節を独立ページ化。「外部サーバーなし・PDF の外部送信は LLM API のみ」）
   - permissions の使用理由説明文（審査フォーム用。日本語 + 英語。`host_permissions` の `openrouter.ai` / Gemini API も含める）
   - ストア用アイコン・スクリーンショット
5. **限定公開で提出 → テスター配布**: 審査通過後、限定公開リンクをテスターへ配布し、クリーンな Chrome プロファイルで通しが動くことを確認する。
   - ※ 公開（検索可能化）への切替の可否・タイミングはユーザー判断。このタスクは限定公開での配布確認まで。

### 完了条件

- [ ] Store 提出物一式が `docs/store/`（新設）にまとまっている
- [ ] Chrome Web Store に限定公開で掲載され、クリーンな Chrome プロファイルでインストール → プロジェクト作成 → 抽出 → エクスポートまで通る

---

## スコープ外（P1 以降。このマイルストーンでは着手しない）

> ⚠️ これは A〜E マイルストーン（〜v0.1.0）時点のスコープ外。多くは v0.11 / v0.12 で再分類済み（二重独立抽出・RoB テンプレートは実装済み、tiab 引き継ぎは #68、OpenRouter カスタムモデルはクローズ）。**現行の分類は上章「リリース後マイルストーン（M1〜M4）」を参照**。

| 項目 | 根拠 |
|---|---|
| relocate-quote skill（アンカリング失敗 quote の LLM 再特定） | [architecture.md](architecture.md) の src 構成案に「P1」と明記。`LLMApiLog.purpose` enum に `relocate_quote` が予約済みなので、着手時は enum 追加不要 |
| 二重独立抽出 + 不一致解決画面（Q4） | requirements.md §7 P1 |
| tiab-review プロジェクト引き継ぎ（Q2） | 同上 |
| OpenRouter カスタムモデル | 同上（providerFactory は現状 OpenRouter 指定で P1 エラーを投げる設計のまま維持） |
| RoB テンプレートスキーマ / UI 英語化・表示言語切替 | 同上 |

P1 に着手する際は本書を更新するのではなく、新しい計画書を起こすこと。
