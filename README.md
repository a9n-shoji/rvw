# rvw

GitHub Pull Request の差分だけでなく、**そのコミット時点のコードベース全体**を行き来しながらレビューするためのローカルビューアです。

変更行からファイル全体のコード、未変更の呼び出し元、テストコードまでを手元のブラウザで確認できます。

- **コードベース全体の探索**: 差分とファイル全文の切り替え、未変更ファイルの閲覧・全文検索に対応。
- **根拠コードへのジャンプ**: Walkthrough（解説）のリンクから該当コードを開く。
- **2ペイン表示**: 説明とコード、呼び出し元と呼び出し先を左右に並べて比較。
- **ローカルコメント & Agent調査**: 変更のない行にもコメント可能。Codex や Claude Code に行単位で質問し、その場で調査結果を確認できる。

---

## インストールと起動

### 動作要件

- Node.js 24.15.0 以上
- Git
- [GitHub CLI (`gh`)](https://cli.github.com/)（対象PRへのアクセス権限およびGit認証が完了していること）
- PRのマージ先（base）リポジトリのローカルclone、またはそこから作成した Git worktree
  - ※ fork元リポジトリ単体のcloneでは利用できません。
- Claude Code でコメント監視を使う場合は、`Monitor` tool とサブAgentが利用可能な環境

### セットアップ

> **旧版から更新する方へ**
>
> サーバーが起動中の場合は、更新前に旧版の `rvw stop` で停止してください。
> 今回の更新でStructure機能を廃止します。更新後、初めてデータベースを開くと、保存済みのStructureはすべて削除されます。
> コメントとWalkthroughは引き継がれます。

```bash
# GitHub CLI のセットアップ（未設定の場合）
gh auth login
gh auth setup-git

# インストール
npm install --global @a9n-shoji/rvw

# 登録済みPRの一覧を開く（リポジトリの外でも実行可能）
rvw

# 初めてのPRを登録して開く
cd /path/to/base-repository-clone
rvw doctor
rvw open https://github.com/owner/repository/pull/123
```

`rvw` だけで登録済みPRの一覧を開き、行を選んでレビューを再開できます。未登録の場合は `rvw open <PR URL>` でPRを追加してください。

ブラウザが <!-- rvw-value:DEFAULT_VIEWER_PORT -->`http://127.0.0.1:43117`<!-- /rvw-value --> で開き、端末に戻ります。タブをすべて閉じてもサーバーは動き続け、

再び `rvw` を実行すると同じサーバーを使います。停止するには `rvw stop` を実行してください。

[CLIプロトコルは9に変わります](https://github.com/a9n-shoji/rvw/blob/0f74516c5ec198be914d1320b9835b4c2131ac6c/docs/compatibility.md#protocol-9-への更新)。
更新後は `rvw skill status` で状態を確認し、[同梱Skillを更新](https://github.com/a9n-shoji/rvw/blob/0f74516c5ec198be914d1320b9835b4c2131ac6c/docs/usage.md#使うagentのskillを用意する)してください。

---

## 基本的なレビューフロー

### 1. 差分とコードベースを行き来する

1. 開いた画面でコミットを選択し、左側のファイル一覧からファイルを開きます。
2. 上部の切り替えで **変更**（差分）または **全文**（選択コミット時点の内容）を表示します。
3. **変更のないファイルも表示** を有効にすれば、未変更ファイルも一覧や全文検索（`Cmd/Ctrl + Shift + F`）から参照可能。`Cmd/Ctrl + クリック` で右ペインに並べて開けます。
4. 任意の行番号の **＋** からコメントを追加できます（未変更行も可。ドラッグで複数行選択）。

### 2. Walkthrough（解説）とコードの突き合わせ

PRの処理の流れやファイル間の依存関係を、Agentが作成したWalkthroughの文章や図表で確認できます。

![Walkthroughからコードを開き、コメントで質問する操作フロー](https://raw.githubusercontent.com/a9n-shoji/rvw/5b5996f74432f09a8b3c95a299495d94a1218db9/docs/images/review-flow.gif)

- 解説文中のリンク（`Cmd/Ctrl + クリック`）から、実装行へ直接ジャンプします。
- 疑問点があればその場でコード行にコメントを残せます。

### 3. GitHubのレポートやPDFをコードと並べて読む

エクスプローラーの **Artifacts** から、PRに添付されたHTML・MarkdownレポートやPDF、画像などを開けます。
文書全体に加え、HTMLのプレビューとソース、Markdown、テキストでは選択した箇所にもコメントを残せます。
リポジトリ内のPDFはファイル一覧から開けます。PDFは縦スクロールで読み進め、文書全体にコメントできます。
[対応形式と表示の制限](https://github.com/a9n-shoji/rvw/blob/0f74516c5ec198be914d1320b9835b4c2131ac6c/docs/usage.md#githubのpr-artifactsを読む)も参照してください。

---

## PRを横断してコメントを読む

入口の`Pull Requests / Comments`でPR単位とコメント単位を切り替えられます。CommentsではPRごとに
全スレッドの本文・返信を展開表示し、その場で返信、解決／再開できます。PR／スレッド／全体の折りたたみ、
状態・リポジトリ・PRの絞り込み、返信本文も含む検索に対応します。「PRで開く」でコメントの対象箇所へ移動し、
戻ると一覧の位置と下書きを保ちます。外部からの返信は自動反映され、並びや表示対象の変更は
「新しい更新を反映」で適用します。

## Agent連携（Codex / Claude Code）

ローカルの Agent に Skill を登録することで、実装の解説の作成や、行コメントに対する調査・返信を自動化できます。

### 1. Skill のセットアップ

```bash
# Codex の場合
rvw skill install codex

# Claude Code の場合
rvw skill install claude
rvw skill status
```

### 2. Walkthrough の作成依頼

PRのURLとともに `rvw-review-compose` を指定します。コードを直接読めば十分な場合は、Walkthroughを作らず読む場所と理由を案内します。

```text
rvw-review-compose Skillを使って、次のPull Requestをレビューするための構成を検討し、
説明が役立つ箇所はWalkthroughをrvwに作成し、コードを直接読む方が早い箇所は参照先を教えてください。

https://github.com/owner/repository/pull/123
```

### 3. コメントの監視と調査返信

Agent にコメント監視を開始させた状態でコード行にコメントを残すと、Agent が調査結果を該当行のスレッドに直接返信します。

```text
rvw-watch-comments Skillを使って、rvwの新しいコメントと返信を監視してください。
各投稿の変更許可を確認し、本文の依頼に応じて対応してください。
監視を開始できたら知らせてください。
```

![コメントに対するAgentの返信例](https://raw.githubusercontent.com/a9n-shoji/rvw/5b5996f74432f09a8b3c95a299495d94a1218db9/docs/images/review-comment.png)

- 投稿・返信ごとに「この依頼に伴う変更を許可」を選べます。これは変更の指示ではなく、本文の依頼に必要な更新の許可です。既定はオフです。
- 同じPRの変更は順番に進め、調査・返信は編集完了を待たずに行います（並行実行枠がある場合）。
- コメント送信後、調査中は「🔎 確認中です…」と表示され、完了すると回答に置き換わります。
- 同じスレッドで質問を続けると、前回の担当が確認済みの根拠を引き継いで短く答えます。[調査を引き継ぐ条件](https://github.com/a9n-shoji/rvw/blob/v0.20.0/docs/usage.md#コメントの受付と回答)も確認できます。
- 疑問が解消したら **解決** を押してクローズします。

---

## 仕様・注意点

- **完全ローカル管理**: コメント、返信、生成された Walkthrough はローカルに保存されます。**GitHub上のPRには一切投稿・送信されません**。Approve や Merge 等は通常通り GitHub 上で行ってください。
- **参照の検証**: rvw は指定コミット・ファイル・行が存在することのみを検証します。Agentが生成した解説自体の妥当性は保証しません。
- **接続要件**: 取得済みのPRとレポートはオフラインでも読めます。同期とGitHub添付ファイルの表示には接続が必要です。
- **未対応環境**: GitHub Enterpriseには非対応です。github.comのPRはOpen / Draft / Closed / Mergedのいずれも登録できます。
- **変更操作の非保持**: rvw 単独でコード編集、テスト実行、Git コミット等を行う機能はありません。

---

## ショートカット一覧

※ `Cmd`（macOS） / `Ctrl`（Windows, Linux）

| 操作                             | ショートカット            | 補足                                           |
| :------------------------------- | :------------------------ | :--------------------------------------------- |
| ファイル・解説をクイックオープン | `Cmd/Ctrl + P`            | `↑`/`↓` で選択、`Enter` で開く                 |
| コードベース全体の全文検索       | `Cmd/Ctrl + Shift + F`    | 選択コミットのリポジトリ全体が対象             |
| ペイン内検索                     | `Cmd/Ctrl + F`            | 文書ペインを選択中に有効                       |
| 次／前の検索一致箇所             | `Enter` / `Shift + Enter` | 検索窓フォーカス時（`F3` / `Shift + F3` も可） |
| ファイル・参照先を右ペインに開く | `Cmd/Ctrl + クリック`     | 一覧、解説やコメント内の参照に対応             |
| コメント・返信の投稿 / 保存      | `Cmd/Ctrl + Enter`        | 各入力欄                                       |
| コメント入力のキャンセル         | `Esc`                     | 未投稿内容を破棄                               |
| 前／次のタブへ移動               | `←` / `→`                 | タブヘッダーにフォーカス時                     |
| コミットの範囲選択               | `Shift + クリック`        | コミット一覧で範囲指定                         |

### コードの定義候補を辿る

Ruby・JS/TS・React（JSX/TSX）の全文・diff上の名前を **Cmd/Ctrl + click** すると、同じcommit内の定義候補を表示します。
候補をclickすると対象行を開き、Cmd/Ctrl + clickなら右ペインに開きます。ブラウザのBackで元へ戻れます。
候補は宣言行をプレビューでき、↑↓/Enterで選択、Escapeで閉じられます。
開発checkoutでは `pnpm demo:navigation` で実Git履歴を使うRuby/Reactデモを起動できます。
対応言語の解析機能を同梱するので、RubyやLSPの追加セットアップは不要です。構文に基づく候補であり、呼び先は確定しません。
ローカル変数の代入・引数を候補にし、JS/TSの相対named import（`import { Button as Action } from "./Button"`のような別名も含む）先を優先します。型位置と`import type`の相対named aliasにも対応しますが、型・値のsemanticな解決は行いません。
default / namespace / package import、re-export、tsconfig paths、完全なmodule resolution、型に基づくreceiver解決、Railsの動的生成method、外部gem、Find usagesは未対応です。[対象と制限](https://github.com/a9n-shoji/rvw/blob/5b5996f74432f09a8b3c95a299495d94a1218db9/docs/code-navigation.md)を参照してください。

---

## 見終わったPRを整理する

PR一覧の各行からアーカイブ・解除できます。アーカイブ済みは既定で非表示になり、チェックを外すと再表示できます。
PRの閲覧やコメントは引き続き利用できます。[操作と独自Skillでの自動化](https://github.com/a9n-shoji/rvw/blob/0f74516c5ec198be914d1320b9835b4c2131ac6c/docs/usage.md#pr一覧のアーカイブ)を参照してください。

## ドキュメント

ソースから `pnpm demo` を実行すると、デモ環境（認証・Agent不要）をローカルで試せます。

- [利用ガイド](https://github.com/a9n-shoji/rvw/blob/0f74516c5ec198be914d1320b9835b4c2131ac6c/docs/usage.md)
- [CLI Protocol 仕様](https://github.com/a9n-shoji/rvw/blob/5b5996f74432f09a8b3c95a299495d94a1218db9/docs/cli-protocol.md)
- [アーキテクチャ設計](https://github.com/a9n-shoji/rvw/blob/5b5996f74432f09a8b3c95a299495d94a1218db9/docs/architecture.md) / [実装仕様](https://github.com/a9n-shoji/rvw/blob/5b5996f74432f09a8b3c95a299495d94a1218db9/docs/implementation-spec.md)
- [コントリビューション](https://github.com/a9n-shoji/rvw/blob/5b5996f74432f09a8b3c95a299495d94a1218db9/CONTRIBUTING.md) / [セキュリティ](https://github.com/a9n-shoji/rvw/blob/5b5996f74432f09a8b3c95a299495d94a1218db9/SECURITY.md)
- [ライセンス (MIT)](https://github.com/a9n-shoji/rvw/blob/5b5996f74432f09a8b3c95a299495d94a1218db9/LICENSE)

### HTMLのウォークスルー

新規作成用の`rvw-walkthrough` Skillは本文全体を静的HTML/CSSで作成します。既存のMarkdown・Mermaidの閲覧も引き続き利用できます。コードリンクは通常クリック、Cmd/Ctrl＋クリックで右ペインに開けます。

文章をドラッグ選択するとコメントボタンが現れます。選択範囲はセルや行をまたいでもそのままコメント対象になります。要素はホバーでもコメントでき、表の対象種別を選ぶ操作は不要です。コメントボタンへのホバーまたはフォーカスで対象を枠表示します。モード切り替えは不要です。

HTMLコメントは選択した文字範囲・要素を保存します。本文更新後は誤った位置への再配置を避けるためOutdatedとして残ります。既存の行コメントは従来の再配置規則を維持します。

HTML Walkthroughの配色・文字組み・レイアウトは成果物側で自由に設計できます。スタンドアロンHTMLと同梱画像・WOFF2は`--html` / `--assets-dir`で取り込めます。Gitへのアセットコミットや外部CDNは不要です。詳しくは[Static Artifactの取り込み](https://github.com/a9n-shoji/rvw/blob/5b5996f74432f09a8b3c95a299495d94a1218db9/docs/static-artifacts.md)を参照してください。
