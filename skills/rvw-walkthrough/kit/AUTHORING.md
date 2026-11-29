# rvw アニメ ウォークスルー 作成ガイド（rvw の事実と手順だけ。見せ方はモデルに任せる）

## 目的

解説対象（PR・モジュール・仕様・概念など何でもよい）について、読み手がメンタルモデルを組み立てられるよう、アニメーション付きの解説を適切な解像度で作る。どう見せるか・何ステップにするかは対象に合わせて決める。

## 事実の正確さ

本文・コミット・diff・コードから拾い、無い事実は作らない。`rvw-ref:` は実在するコード行を指す。

## rvw の制約（実測）

- HTML は1ファイル、**CSS と inline SVG だけ**。script／イベント属性／video／canvas／iframe／link／foreignObject 不可。動きは `@keyframes`。
- ステップ切替は **radio + `label[for]` + `:checked`**。**通し再生 `play_all()` は雛形で ON のまま**。`TEXT` の骨組み（`<nav class="steps">` の開始タグ、radio／label の並び）は編集しない（`play_all_apply` が完全一致で差し込む）。
- 本文は 256 KiB 以内（`--html` は fence 分 64 B 少ない）。SVG の `stroke-dasharray` / `stroke-linecap` / `stroke-linejoin` / `letter-spacing` は属性では拒否 → CSS に書く。テキスト中の `<` `>` `&` はエスケープ。
- `rvw-ref:` 参照は publish 時に、sourceOid のコミットに実在する行だけ検証される。
- 雛形 `template/`（`from kit import *`、`kit.py` は編集しない）から始める。作業の前に `template/` をスキルディレクトリの外へコピーする（例: `cp -r <kit>/template "$HOME/mystory"`）。物語ファイルはスキルの中に置かない（`__pycache__` 混入防止）。例は `example/conveyor/`（見せ方の1例であって型ではない）。

## 手順

0. 作る前に `review.md` の冒頭へ書く: 読み手は誰か、読んだ後に何を判断・理解したいか、そのために要る事実（PR 本文・diff から、出典つき）。
1. `rvw walkthrough list <PR-URL> --json` の `pullRequest.localRepositoryPath`（clone）と `headOid`（= sourceOid）を読む。行番号は**その clone で** `git show <headOid>:<path> | cat -n` で確認する。
2. `refs.json`: `{pullRequest, sourceOid, title, references:[{id,label,path,startLine,endLine,description}]}`。**`description` は必須**。title は他と被らない文字列。`template/refs.example.json` を写す。本文で使う `rvw-ref:<id>` は全部載せる。
   2a. 作る前に見本を撮って見る。`--at 0.5` と `--at 1.0` は別の出力ディレクトリに分ける:
   `PYTHONPATH=<kit> python3 -B <kit>/example/conveyor/build.py > conveyor.html && python3 -B <kit>/shot.py conveyor.html conveyor-shots-mid/ --at 0.5 && python3 -B <kit>/shot.py conveyor.html conveyor-shots-end/ --at 1.0`
   この密度に合わせる: 舞台（背景）は全ステップで固定し、各ステップの秒数の大半で何かが動き続ける（最初の1〜2秒で止めない）。
3. コピーした雛形ディレクトリへ移動してから生成する: `cd "$HOME/mystory" && PYTHONPATH=<kit> python3 -B build.py > story.html`
4. `python3 -B <kit>/check.py story.html` が error 0 になるまで直す（助言用 linter で、rvw の validator ではない。warning は読んで判断する）。絵の中の文字数は数えない。文字の密度は、このガイドと `example/conveyor` に合わせる。
5. **自己確認（必須・最大3周）**: 各ステップの最終静止を撮る。`google-chrome --headless --screenshot` は環境によって終わらないので使わない。

   ```
   python3 -B <kit>/shot.py story.html shots/
   ```

   （Chrome／Chromium を DevTools パイプで動かす。依存なし・ポートなし。POSIX と bash が必要で、Windows には対応しない。`shots/step<n>.png` に各ステップの `T*--at` の静止。別の時刻は別ディレクトリへ `--at 0.5`。Chrome が別名なら `--chrome <path>`。撮れなければ別の方法で同じことをして `review.md` に書く）
   画像を見て、各ステップで次の3問に答える。**答えは1行の理由つきで、絵の中の具体的な要素（図形・ラベル・位置）を名指す**（「はい」だけは不可）: Q1 この段で読み手のメンタルモデルに何が加わるか、絵のどの要素がそれを担うか。Q2 前のステップの最終静止と違って見えるか。Q3 手順0で書いた事実は全部画面に出ているか。答えられなければ絵を直して撮り直す。答えと直した内容を `review.md` に書く。

6. `<kit>/publish.sh story.html refs.json`（どの cwd からでも。`RVW="node …/cli.mjs"` で CLI 指定。更新は第3引数に `rvw://walkthrough/<id>`）。
7. 読み戻し: `rvw walkthrough get <uri> --json` で本文と references を確認（本文は `~~~html-preview` fence で包まれ末尾に改行が付く）。viewer のブラウザ操作は不要（SKILL.md が禁止）。
