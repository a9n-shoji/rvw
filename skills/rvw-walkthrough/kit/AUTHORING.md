# rvw「比喩ステップ」ウォークスルー 作成ガイド（Claude向け）

目的: コードの振る舞い（権限、状態遷移、パイプライン等）を、**少ない要素の絵と動きによる比喩**で説明するHTMLウォークスルーを、rvwの静的artifact制約の中で、毎回同じ品質・同じ趣味で作る。趣味の基準は Claude Motion（短く、静かで、1回に1つだけ動く説明アニメ）。**足し算より引き算**。

## このディレクトリ

```
kit.py            汎用helper（kf/track/op/swap/handoff/page/play_all …）。物語ごとに編集しない
check.py          密度ルール（§2b）の機械チェック。作ったら必ず通す
template/         そのまま動く3ステップの雛形（build.py, refs.example.json）。ここからコピーして始める
example/conveyor/ お手本（5ステップ、ベルトコンベアと検品ゲート） build.py + refs.json。密度ルールの実例
publish.sh        登録/更新（どのcwdからでも動く）
```

始め方: 物語は **このスキルディレクトリの外**に置く（中に書くと `__pycache__` がインストール先と npm パッケージに混ざる）。`template/` を外へコピーし、`PYTHONPATH=<この kit ディレクトリ> python3 -B build.py > mystory.html` のあと `python3 -B <kit>/check.py mystory.html`。
物語ファイル（build.py）の差し替え対象は **TOKENS / ART（SVG()とCSSの初期状態）/ TIMELINES / TEXT の4つ**。`kit.py` は触らない。足りない動きだけ物語側に関数を足す。ゼロから書かない。**お手本（example/conveyor）より要素が増えそうなら、増やす前に削る。**

## 0. 守る制約（rvw 0.17 のvalidatorで実測）

- script / video / canvas / iframe / link / foreignObject は禁止。イベント属性も不可。動きは **CSS @keyframes / transition** だけ。
- ステップ切替は **radio + label[for] + `:checked`**（`#sN:checked ~ .stage …`）。`<a href="#x">` は親が奪うので `:target` は使えない。
- SVG属性 `stroke-dasharray / stroke-linecap / stroke-linejoin / stroke-dashoffset / letter-spacing` は**属性としては拒否**される（hast側の属性名と許可リストの大文字小文字が合っていないとみられる）。**CSSで書く**。`style=""` と class は使える。
- 使える主なSVG要素: g, rect, circle, ellipse, path, line, polygon, polyline, text, tspan, defs, linearGradient, radialGradient, stop, clipPath, mask, marker, symbol, use。`filter` 要素・`pattern` は無し（CSSの `filter: drop-shadow()` は通る）。
- CSS: `@keyframes @media @supports @layer @property @starting-style @font-face` 可。`url()` は `#fragment` のみ。
- 登録される本文は 256KiB 以内（`MAX_WALKTHROUGH_BODY_BYTES`）。`--html` の取り込みは、fence を足す前の HTML ファイルがそれより 64 bytes 小さいこと（`MAX_WALKTHROUGH_BODY_BYTES - 64`）を要求する。雛形は約 16 KB、お手本 conveyor は約 47 KB。`rvw-ref:` 参照は publish 時に実コードの行範囲を検証される（sourceOid のコミットに存在する行だけ）。
- 画像は使わず全部SVG/CSSで描くと、アセット管理（5MiB/ファイル、20MiB合計）が要らない。
- 再生ボタン（もう一度）は作れない（スクリプト無し）。同じstepを再クリックしても再生し直さない。戻る→進むで再生する。
- `vh` 単位は使わない（iframeが内容に合わせて伸びるため循環する）。`animation-timeline: scroll()/view()` も当てにしない。
- **`<` `>` `&` はテキスト中でエスケープ**（SVGの `<text>` も本文も HTML として解析される）。例: `Promise<void>` を書くと `html-preview L389: <void> は使用できません。` で publish が失敗する。`&lt;` `&gt;` `&amp;` と書く。
- ステップ数は自由。`N` を変えるだけで、ナビ/進捗バー/パネル/字幕の `:checked` セレクタは kit が生成する（§1-3）。

## 1. 手順（この順に）

1. **どの clone の、どの commit か（先にここを確定する）**。rvw に登録済みの PR（`rvw open <PR-URL>` 済み）に対して、次の1コマンドで両方が出る:
   ```
   rvw walkthrough list <PR-URL> --json      # pullRequest.localRepositoryPath と pullRequest.headOid を読む
   ```
   - **clone** = `pullRequest.localRepositoryPath`。rvw が publish 時に sourceOid の存在と `rvw-ref:` の行範囲を検証するのはこの clone だけ（`rvw-service.ts` の `assertCommitAvailable` は `pullRequest.localRepositoryPath` を見る）。`rvw open` を最後に実行した clone、または `rvw pr attach` で指した clone。自分の作業用 clone（例: main を checkout しただけの別 clone）ではない。PR の head commit がそこに無ければ、その clone で `rvw open <PR-URL>` をやり直す（rvw が `refs/rvw/pr/<N>/commits/oid-<head>` に保持する）。
   - **sourceOid** = `pullRequest.headOid`（40桁）。rvw が「最新head」として保存している commit。ここ以外でも、その clone に存在する commit なら通るが、閲覧側は最新headへ行範囲を対応づけるので、特別な理由が無ければ headOid を使う。未コミットの変更は説明しない。
   - 行番号の確認は**その clone で**: `git -C <localRepositoryPath> show <headOid>:<path> | cat -n`。ほかの clone や worktree の行番号を使わない（PR がマージ済みでも、head は main と別commitのことがある）。
2. `refs.json` を書く（`template/refs.example.json` をコピー）。`pullRequest`（URL）, `sourceOid`（上記）, `title`, `references[]`（`id/label/path/startLine/endLine/description`）。`title` は publish 後に viewer の一覧で探す名前なので、他の Walkthrough と被らない文字列にする。
3. **比喩の対応表を先に書く**（コードの何が絵の何か）。例: リクエスト=箱、検査条件=ゲートのランプ、throw=赤いビンへの落下、保存=台帳の行。**1つの比喩に絞る**。比喩が崩れる所は、パネルの `.note` に「比喩の限界」として書く（ごまかさない）。**ゲートの検査と、検査の外の後段（保存後の振り分けなど）は、絵の上でも別の領域に分ける**（破線の枠＋ラベル）。
4. **ビートに割る**（§1b）。各ビート=1ステップ=1 radio。
5. `build.py` の TOKENS / ART / TIMELINES / TEXT を書く（§2〜§5）。
6. `PYTHONPATH=<kit> python3 -B build.py > x.html`。
7. **`python3 -B <kit>/check.py x.html` を通す**（§2b）。error が出たら絵を直す（基準をゆるめない）。check.py は助言用の linter であり、rvw が強制する validator ではない。
8. 生成した HTML を `file://` で開き、ラジオ（`label.l<N>`）を押して目で確認する（§7。viewer の親側の挙動、コメントやアンカーはここでは確認できない）。
9. `<kit>/publish.sh x.html refs.json`（物語ディレクトリで `./publish.sh` とはしない。どの cwd からでも、kit の `publish.sh` をパスで呼ぶ。`RVW="node /path/to/rvw/dist/cli.mjs"` のように CLI の呼び方は環境変数で指定。更新は第3引数に `rvw://walkthrough/<id>`。`pullRequest` キーは update 時に publish.sh が自動で外す: CLI は update でこのキーを拒否する）。

### 1b. ビート数

固定の上限は置かない（rvw 自身の Walkthrough 指針が「ステップ数を型にはめない」としている。`skills/rvw-walkthrough/references/walkthrough-authoring.md`）。既定の型は3〜5つ: ①到着 ②検査 ③失敗側 ④成功側 ⑤検査の外の後段（読み手）。

- 時間が進む話（当番交代、世代、再試行）や、止める場面が2種類ある話は 6〜7 に増やしてよい。
- 予算で決める: 本文 256 KiB（`MAX_WALKTHROUGH_BODY_BYTES`）。お手本（5ステップ・通し再生付き）は約 47 KB、雛形（3ステップ）は約 17 KB。**8ステップ・160 KB 以内**を目安にする。
- 増やすほど効くコスト: ①各ステップは前の終了状態に依存できず、毎回「初期状態から」全部書く（§4）②コメント付きの本文を更新すると HTML アンカーのコメントは Outdated になる（§6）③非表示ステップのコメント位置の癖（§6）。
- 各ステップは 3.5–10 秒・最後に静止区間（パネルを読む時間）。

## 2. TOKENS

- **パレットは 紙/インク/グレーの無彩色 + 色相は最大2つ**。お手本は 琥珀=許可・主役（allowChanges）、赤=失敗（throw）だけ。**色に意味を1つだけ持たせ**、同じ意味は同じ色。人間/Agent のような2者は色でなく塗り/抜き（輪郭）や形で分ける。
- 文字: 字幕は **画面下のローワーサード**（`band(C)`＋`sub()`、STEP N＋一文、1ステップ1文、28px/800）。コードは等幅。`band(C)` を SVG に1回置く。
- イージングは名前付きプリセットだけ（kit.py の `E`）: `out`（登場・字幕）/ `spring`（ラベルのポップ、箱の着地）/ `inout`（移動の発進と停止）/ `accel`（落下）/ `lin`（一定速度）。バウンスは着地だけ。
- 時間: 1つの動き 0.5–1.2 秒、箱の移動 1–1.5 秒、検査のビート（ランプが点く）は箱が止まってから 0.3 秒後。

## 2b. 密度ルール（check.py が見る。Motion の作例を測って決めた）

| ルール       | 基準                                                                                                                                                    | check.py                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| カメラ       | **固定フレーム。パン・ズーム・寄せ引きをしない**（`camera()` を使わない）。全体を1画面に収める。ステップ末尾の見切れが起きない                          | error                        |
| 色           | **無彩色 + 色相2つまで**。グラデーション・影・filter・立体なし（フラットな塗りと細い輪郭線）                                                            | error                        |
| 動くもの     | **1つの瞬間に動く主役は1つ**（箱）。同時に許すのは、直前に点く**ランプ1つ**まで。動くものを増やす代わりに、時間をずらして順に見せる                     | warn: 1ステップの対象数 6 超 |
| 絵の中の文字 | **最小 14px（viewBox 1040幅）。ラベルは減らす（小さくしない）**。説明の文章は字幕とパネルへ。目安: 1ステップの絵に出るラベルは10個前後、全体で300字以内 | error: 14px 未満             |
| 要素数       | 箱・ゲート・ベルト・ビン程度。装飾（人物・背景の壁・脚・影・飾り）は足さない。お手本は図形 約85個                                                       | info                         |
| 絵と文章     | 比喩は絵の中だけ。見出し・字幕・ナビ・パネルは実コードの言葉（§5）                                                                                      | 目視                         |

お手本の計測値（旧版との比較）: 図形 237→84、色 47→13（色相 5→2）、1ステップの動く対象 12–17→3–5、同時に動く最大 4–8→1–3、本文 92 KB→47 KB。

## 3. PRIMITIVES（描き方の型）

- 主役は**箱**（ポスト、リクエスト、値）。ラベルのピル（`human` / `agent` など）と旗・札で状態を持たせる。位置は CSS transform、`mv()`（example 参照）のように `translate(x,y) rotate()` をまとめて持つ。
- 検査は**ゲート**: 検査式の項ごとにランプ1つ＋コードの語（`allowChanges` / `=== true` など）。式の真偽はランプの点灯で見せ、`&&` は赤く点ける。ゲート単体で読めること（コードカードは使わない）。
- 失敗（throw）は**床板が開いて赤いビンへ落ちる**。成功は何も起きずに通り抜ける（派手な演出を足さない）。
- 「状態が変わる」は**旗→札**のように、同じ位置の物を `swap()` で入れ替える（箱が止まっている間に）。
- 検査の外の後段は**破線の枠＋ラベル**で別領域にし、分岐は2本の線と行き先の箱で見せる。行き先の名前は実コードの語。
- **物の受け渡し** `handoff(step, sel, name, T, path, held=…)`、**どれか1つだけ見せる** `swap(step, T, key, [(t,状態)…], {状態: セレクタ})`。op() を状態の数だけ書かない。
- 人物・キャラクター・表情・紙吹雪・砂ぼこりのような演技は**使わない**（密度ルールに反する。`drive/nod/puff` は kit に残っているが過去の例用）。

## 4. TIMELINES（振り付けのルール）

- 1ステップ=1つの `T`（秒）。全トラックは同じ `T` の%に落とす（`track()`が変換）。各ステップは**自分の初期状態から**始まる前提で書く（前のステップの終了状態に依存しない）。ただし通し再生で自然につながるよう、**次のステップの開始位置は前のステップの終了位置に合わせる**。
- **罠**: キーフレームは線形補間される。「t秒で突然出す」には**直前に同値の点を置く**。`op()` / `handoff()` はそれを自動でやる（t で `dur` かけて切替）。
- **罠**: トラックの `transform` は要素のCSS transformを丸ごと置き換える（最後の `transform:none` は「元の位置」ではなく「transformなし」）。位置を持つ要素は `translate(x,y)` を毎キーフレームに書く（example の `mv()`）。
- トラック名は必ず `k<ステップ番号>…`（例 `k3trap`）で始める。kit のhelperは自動でそうする。
- ステップを遡って戻る時も破綻しないよう、**ベース状態（CSS）は“非表示・駐車なし”**にして、各ステップのトラックで出す。
- 親側の静的な例外: `.sub`（字幕）だけはトラックでなく「選ばれたステップだけ見える」ルール。
- 箱が入る・出る動きは入口演出にしない（落とす→止まる→次へ、の素直な移動だけ）。

## 5. TEXT（パネルの書き方）

- 見出し `N + 一文`、本文は**コードの事実→絵の対応**の順。`<a href="rvw-ref:id">…</a>` で実コード行へ。引用コードは `<pre><code>` に最小限＋`<mark>`で評価される式。
- **比喩は絵の中だけ。見出し・字幕・パネル・ナビのラベルは実際のコードの言葉で書く**（関数名・変数名・値・`throw` など）。文章まで比喩にすると、読者は「絵の言葉」と「コードの言葉」の対応を自分で解くことになり、かえって混乱する。絵とコードの対応は、冒頭の lead に1回だけ凡例として書く。
  - 悪い例: 字幕「ゲートは 旗 と ラベル を確かめる」／ナビ「通行止め」／本文「Agent は旗を持って来ても通れません」
  - 良い例: 字幕「allowChanges と lastModifiedBy を検査する」／ナビ「throw で拒否」／本文「Agent が `allowChanges: true` を付けて呼んでも、コメントは作られません」
  - 絵の中の短いラベル（`throw` のビン、`comment_posts` の台など）は、実コードの語を使う。lead の凡例例:「箱 = ポスト、箱のラベル = `lastModifiedBy`、琥珀色の旗 = `allowChanges: true`、検品ゲート = `createComment` の `if`」。
- 推測・未確認は文中で明示（例:「grepの結果。網羅確認はしていません」）。比喩の限界（絵がコードのどこまで正しいか）は `.note` に1段落。
- コメントしてほしい文は `<p>`/`<li>` に置く（親が自動で「コメント面」にする）。

## 6. 既知の限界（実測）

- 言語: `page()` は `lang="ja"` が既定。英語など別言語で書くときは `page(css, body, lang="en")`。ナビ・ボタンの固定文言（「▶ 通し再生」など）は日本語のまま。
- 非表示のステップにあるテキストへ付いたコメントのマーカーは、そのステップが非表示の間 **ペイン左上に寄って表示**される（選択中ステップでは段落の末尾に正しく出る）。→ コメントしたい文は、そのステップの `<p>` に置き、他ステップに重複させない。
- 既定ではステップ間のなめらかな遷移や1本の時間軸の自動再生はない（必要なら上の `play_all()`）。ステップ内を目盛りで刻むシークは試して不要と判断し、入れていない。
- 手描きSVGはクリップアート水準。だから人物や質感は描かず、箱・ゲート・ランプのような幾何形だけにする。写真・実写は不可（画像アセットは可だが、本ガイドでは使っていない）。
- 更新（本文差し替え）するとHTMLアンカーのコメントは Outdated になる（スレッドは残る）。
- 同じ ステップを再クリックしても再生し直さない。確認するときは、別のステップへ行ってから戻る。
- **通し再生（任意・CSSのみ）**: `from kit import *` した物語では `play_all()` を `timelines()` の前、`text = play_all_apply(TEXT, N)` を後に呼ぶと、「▶ 通し再生」（1→N を1本の時間軸で連続再生し、最後のステップの最終静止で止まる）、一時停止チェックボックス（再生中の全体を止める）、各パネルの「▶ ここから通し再生」が付く。字幕・ナビ・パネル・進捗バーも現在のステップに追従する。ステップのラベル（や前へ/次へ）を押すと通し再生を抜けて、従来どおりそのステップだけを表示する。条件: ステップは**連続再生される**ので、各ステップの T は末尾の静止を含めて決める／1ステップ内のトラックの T は揃える（揃っていないとビルド時にエラー）。制限: 通し再生中は再開始できない（▶ はグレーアウト。先にステップを押す）。代償: キーフレームを別名（`_a`）で複製するため HTML が増える（お手本 conveyor は全体で 47 KB）。外すときは `play_all()` と `play_all_apply` を消した次の1行にする: `print(page(css(), TEXT.replace("__SVG__", SVG())))`。

## 7. 検証ループ（必須）

1. **密度チェック**: `python3 -B <kit>/check.py story.html`。error が0であること。check.py は助言用の linter であり、rvw が強制する validator ではない。画面で見て、重なり（ラベルとゲートの柱、チップと箱）、見切れ、ラベルの読みやすさを確かめる。
2. 生成した HTML を `file://` で開き、ラジオ（`label.l<N>`）を押して確認する（viewer の親側の挙動、コメントやアンカーはここでは確認できない）。
3. publish が通ること（validatorが一番厳しい審査員）。
4. ウォークスルーを rvw で開いて目で確認する。各ステップの長さを読んで、20/50/80/97% の時刻を見る。自己批評の観点: ①主役が一目で分かるか ②端で切れていないか ③重なり（ラベル/チップ/ゲートの柱） ④色の意味が守られているか ⑤静止区間で絵だけで話が分かるか ⑥字幕の長さ。
5. コメントを確かめるなら、rvw 上で段落を選択してコメントし、別のステップへ行ってから戻る。その後 `rvw comment list <PR-URL> --json` に walkthrough kind で出ること。**コメントは DB に残る**ので、検証用のデータベースでだけ行う。
