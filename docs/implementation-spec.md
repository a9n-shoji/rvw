# rvw implementation specification

**基準日:** 2026-10-14
**対象:** Phase 1のローカル実用品とPhase 2の配布
**一次仕様:** この文書を実装・テスト・README・Skill契約のsource of truthとする。commitモデルへの
移行は、それと無関係な既存のViewer、comment、CLI、security、配布要件を破棄しない。

## 1. プロダクトの定義

`rvw`は、AIや人間が実装したGitHub Pull Requestを、差分だけでなく変更後のsoftware全体として
人間が理解し、次の実装判断をAgentへ返すためのローカルWeb viewerである。

利用者は最新PRタイトル・本文から変更の意図を読み、PRを構成するGit commitから実装の進行を読み、
変更箇所を入口に選択commit時点のrepository全体へ移動する。コード全文、変更されていないfile、
検索結果を含む任意の文書へコメントでき、その判断をCodex / Claude Codeへ共通Skill経由で受け渡す。
Agentが実装やarchitectureを説明する場合は、source commitをanchorに持つWalkthroughとしてcode reference、
Mermaid図、staticなHTML visualを提示できる。PRに関係するbehaviorをentrypointから周辺relationへ説明する場合、
またはPRを理解するためのfile responsibility / dependencyを実在file単位で位置付ける場合は、同じくexact sourceを
持つStructureとしてstableなnodeとedge、およびoptionalなauthorial spatial presentationを提示できる。
PR全体のdefault review compositionは後者のfile mapを必ず含めるが、それはmandatoryな読解順を意味しない。
どの参照をいつ開くかは人間が選び、
rvwの最大二ペインのdocument workspaceで確認する。

diffは変更を見つけるlensであり、レビュー対象の境界ではない。レビュー対象は選択したcommitが作る
repositoryの状態と、その状態を説明するPull Request全体である。

```text
Pull Request
├─ 最新のPull Request.md
├─ GitHubのPR Artifactsと本文中の添付
├─ PR commit一覧
├─ 選択範囲のlatest側commitのrepository全体
├─ 選択した連続commit範囲のdiff
├─ Agentが提示したWalkthroughとexact code reference
├─ Agentが提示したStructureとsource-anchored relationship
└─ コメント
```

コード履歴の正本はGit commitである。rvw独自の「レビュー版」は持たず、ユーザーへ
capture、版番号、版説明、版切り替えを要求しない。

人間はsoftwareを理解し、影響を判断し、次の行動を決める。Agentはauthorizedな実装、test、commit、
push、同期を行う。rvwは両者の間にdurableなreading contextとreview recordを提供するが、Agent
runtimeにはならない。説明上の原則は`docs/product-principles.md`にまとめ、この一次仕様と矛盾する
場合は本書を優先する。

## 2. 絶対に守る境界

rvwが担うもの:

- GitHub PRの取得と最新メタデータcache
- GitHub PR Artifactsの読み取り、PR本文中の添付ファイルのプレビュー、各文書全体へのローカルコメント
- PR commitのfetch、保持、一覧表示、選択
- 任意の連続commit範囲とPR全体diff
- 最新PRタイトル・本文を表す`Pull Request.md`
- 変更ファイル、repository全体、全文、検索
- PR全体、PR本文、ファイル、コード行へのコメント
- 返信と未解決／解決済み
- commit間の保守的なコメントline mappingとOutdated表示
- `rvw://comment/<uuid>`参照とSkill用CLI
- comment postごとのexact commit固定typed code reference
- 新規comment postのDB-wide event順序、opaque cursor、10秒pollのwatch CLI
- source commitをanchorに持つAgent Walkthrough、typed code reference、Mermaid図、static HTML visual
- boundedなPR-relevant behavior / review question、またはPR-scoped file responsibility / dependency mapを表す
  Agent Structure、stable Node / Edge ID、source anchor、
  optionalなthesis / authorial start / connected exact-Edge primary backbone
- platform非依存の`rvw` / `rvw-review-compose` / `rvw-walkthrough` / `rvw-structure` /
  `rvw-watch-comments` SkillのCodex / Claude Code向けinstall/status

rvwが担わないもの:

- in-app Ask、AI chat、Agent起動、Agent session管理
- コード編集、テスト実行、commit、push、PR編集
- GitHub review commentとの双方向同期
- Skillなしで通じる巨大prompt fallback
- PRタイトル・本文のローカル変更履歴
- PR本文の過去diffやcommitとの時点同期
- semantic search、LSP、独自agent loop
- Agentによるbrowser navigation、tab activation、viewer stateの読み書き
- AgentによるStructure layout座標・focus・viewportの読み書き、AI推論によるedge生成
- Electron/Tauri、Docker前提、ORM、monorepo

コメント状態は`unresolved` / `resolved`だけとする。Outdatedは保存状態ではなく、
コメントsourceと表示文書から導出する。

## 3. ユーザーが認識する世界

主要概念は次だけである。

```text
Pull Request
Commit
Commit range
Pull Request.md
Code
Walkthrough
Structure
GitHub Artifact
Comment
Unresolved / Resolved
```

Git ref、full source OID、comment target、SQLite IDは必要なprotocol以外で露出させない。

`Pull Request.md`は実装が満たそうとする意図、CommitとCommit rangeは実装が変化した順序、Codeは
選択commitが作るsoftware、diffはそのsoftwareで変更された場所を示す。Commentは人間の理解から
生じた質問、修正要求、確認結果をsoftwareの具体的な位置へ結び、Agentとの次の協業単位になる。
WalkthroughはAgentが説明として提示する読み物であり、事実の正本ではない。具体的な問いとcode入口から
小さな説明、必要なら問いに合う図、source確認、局所的な理解更新、次の問いへ進めるようauthoringする。
人間はinline referenceや
diagram nodeから任意のcodeを開き、説明とcommit済みsourceを自分で照合する。同じ参照を横や下へ
列挙するindexは表示しない。Structureはboundedなsubjectの関係をstableな全体像とfocus-relativeな局所lensの間で
往復できるspatial explanationであり、optionalなauthorial presentationを手がかりにclaimを選択してsource evidenceと
照合する。通常Structureはresponsibility / state ownership / contract / side effect等をcode-centeredな粒度で表し、
file-map Structureは物理的な実装の所在とfile間の責務・依存を一file一Nodeで表す。artifactは全relationを保持するが、
Viewerは全detailの同時表示を要件にしない。

### 3.1 Commit選択

- 一件または連続する複数commitを一つの範囲として選ぶ。latest側commitのrepository全体を表示できる。
- diffは`oldOid -> newOid`の二点で表す。
- 一件または複数選択のearliest側がcurrent PR commit列の先頭なら、
  `comparison_base_oid`からlatest側commitまでを表示する。それ以外はearliest側commitのfirst parentを
  old側にし、選択commitを両端を含めて表示する。
- `PR全体`shortcutはcurrent PR commit列をすべて選択し、`comparison_base_oid`からlatest headまでを表示する。
- current baseを取り込んだmerge-back commitはmerge base更新後のcurrent PR commit列で先頭になるため、
  first parentではなく`comparison_base_oid`をold側にする。列の中間に残るmerge commitはcurrent baseに
  含まれない変更を取り込んでいるため、通常どおりfirst parentをold側にする。
- UIへ変更前の境界commitを露出せず、利用者は差分へ含めるcommitだけを選ぶ。
- current PR commit列にないforce-push前のsource OIDは通常selectorへ混ぜない。
  古いコメントからexact sourceを開くことはできる。

### 3.2 Pull Request.md

`Pull Request.md`はGit tree外のvirtual documentである。

```markdown
# <latest PR title>

<latest PR body>
```

- LFへ正規化する。
- 常に最後に成功したGitHub同期のtitle/bodyだけを表示する。
- commit selectorを切り替えても内容は変わらない。
- full viewだけを持ち、PR全体diffやcommit range diffは持たない。
- 過去本文が必要な場合はGitHubのedit historyへ委ねる。
- document identityは`pullRequestId`だが、rendererとcomment placementのcacheは本文revisionを区別する。
  title/bodyだけが変わった同期でも本文、inline comment位置、Outdated表示を同時に更新する。

### 3.3 GitHub PR Artifacts

viewerはPRを開いた時と「GitHubと同期」で、PR本体の同期と独立に認証済みの
`gh api --hostname github.com --paginate --slurp` から
`repos/{owner}/{repo}/pulls/{number}/artifacts?commit_oid=all&per_page=100` を読み取る。
[GitHub REST API](https://docs.github.com/en/rest/pulls/artifacts)の全ページを検証し、
成功した時だけPR単位で最新レポートをSQLiteへ一括反映する。取得上限は30秒、応答全体で16 MiBとする。
取得失敗時は前回の成功分を残し、Artifactsにエラーと再取得操作を表示する。PR一覧やheartbeatはGitHubへ問い合わせない。

Artifactsには各レポートの最新の内容と、最後に同期したPR本文から抽出したGitHub添付を表示する。
項目がなく取得エラーもなければフォルダーを表示しない。通常クリックは左、Cmd / Ctrl + クリックは右の
一時tabに開き、履歴とペイン移動に対応する。commit範囲の選択はレポートの内容に影響しない。
関連commitが最新HEADと異なる場合は明示する。

- `embedded_html` はサニタイズ後にsandbox属性が空のiframeで静的に表示する。CSPでスクリプト、
  外部通信、フォームを禁止し、埋め込まれたスタイルと画像データに限定する。HTMLソースへ切り替えられる。
- `generic` は安全なGFMで表示する。未知の形式はテキストとして扱う。
- MarkdownとPR本文の添付は `https://github.com/user-attachments/assets/<uuid>` と
  `https://github.com/user-attachments/files/<number>/<filename>` を対象とする。
  serverは対象PR、文書、URLの所属を再検証する。既存のPR本文画像取得とは独立に、
  same-originのJSON POSTで受け付け、認証済みのghで30秒、最大100 MiBまで読み取る。
  動画以外は10 MiBまでとし、DBに保存しない。ブラウザーにはダウンロード専用のバイナリと
  検出したプレビュー形式を別々に返す。PDFは同梱のPDF.js workerでページ単位に描画し、
  画像、動画、音声、HTML、UTF-8テキストに対応する。未対応形式と取得失敗は明示する。
  添付されたMarkdownの中にある追加の添付リンクは通常のリンクとして残し、自動取得しない。

## 4. Git / GitHubの意味論

### 4.1 GitHub取得

GitHub CLIの既存認証を使用する。独自OAuthを持たない。

```bash
gh pr view <PR> --json \
  id,author,number,url,title,body,createdAt,updatedAt,state,isDraft,\
  baseRefName,baseRefOid,headRefName,headRefOid,\
  headRepository,headRepositoryOwner

gh api graphql --hostname github.com # Pull Request IDからlatestOpinionatedReviewsを全page取得
```

新規登録は`github.com`のOpen / Draft / Closed / Merged PRを対象とする。保存済みPRのsync、refresh、
live確認、resetはClosed/Merged後もGitHub metadataを取得し、最後に成功した`state`と`isDraft`をcacheする。
ローカル表示はPRの現在状態やnetwork接続に依存しない。
`createdAt`と`updatedAt`はGitHub上のPR日時としてcacheする。既存DBで`createdAt`が未取得の行は
ローカル登録日時で補わず`NULL`のまま表示し、次回の通常同期でだけ埋める。一覧表示を契機にGitHubへ
一括問い合わせしない。利用者が一覧の一括更新buttonを押した場合だけ、保存済みPRのうち最後に成功した
syncで`state=OPEN`または状態未取得のPRについて、`state`、`isDraft`、`latestOpinionatedReviews`をGitHubへ問い合わせ、
状態とApprove数をcacheする。
Closed / Mergedは通常の一括更新対象に含めず、個別refresh、`pr sync`、resetで再取得した場合は現在のstateへ
更新する。この操作はcommit、PR title/body、作成／更新日時を同期しない。個別PRの
失敗は成功分の反映を妨げず、対象とerrorを一覧へ返す。GitHub上のDraftは独立stateではなく`state=OPEN`かつ`isDraft=true`なので、
DBでも別々に保持し、一覧ではOpen / Draft / Closed / Mergedの一つへ合成して表示する。`latestOpinionatedReviews`は
comment-only reviewを除いたreviewerごとの最新判断として扱い、全pageの`state=APPROVED`件数をcached Approve数として保持する。
page数が上限を超えるかcursorが繰り返す場合は、部分的な件数を保存せず失敗する。既存DBで状態が
未取得の行は状態badgeを表示せず、Approve数が未取得の行はApprove badgeを表示しない。どちらも一括status更新または
通常同期で取得した際に埋める。

### 4.2 Local-first open

`rvw open`は同じGit common directoryに保存済みのPRを解決できる場合、SQLiteと
保持済みGit objectだけでviewerを起動する。GitHub更新はviewer表示を妨げない別操作とし、
UIは起動後に更新を試み、失敗時もcacheを表示し続ける。

保存済みPRの完全URL、または全登録PRで一意な番号を明示した場合は、cwdがrepository外でも保存済み
`local_repository_path`を使ってviewerを起動できる。保存先だけを変える場合は
`rvw pr attach <PR> --repository <path>`を使い、viewerを起動しない。

未登録PR、URLを省略して現在branchから初めてPRを解決する場合はGitHub接続が必要。

### 4.3 Object取得と保持

不足objectはbase repository URLから操作固有の一時refへfetchし、GitHubのOIDと一致を
検証する。`FETCH_HEAD`を共有状態にしない。一時refは成功・失敗にかかわらず削除する。
削除できない場合、取得自体が成功していても操作は失敗する。取得と削除が両方失敗した場合は取得の失敗を返す。
起動の中断と一時ref削除の失敗が同時に起きたときは、中断と削除の失敗をどちらもJSONの詳細へ残し、
中断だけでは済ませず両方を返す。削除の失敗は原因にも残す。

各同期でPR headを次のimmutable refへ保持する。

```text
refs/rvw/pr/<number>/commits/oid-<head-oid>
```

`oid-` prefixは40桁hexだけのref path componentをGitが拒否するために付ける。OIDの大文字小文字は
区別しない。ref名とref valueは小文字のhexで一致しなければならない。head refがそのancestorを保持するため、
comparison base用の別refは作らない。force-push後も旧head refを削除せず、旧コメントの
source objectを保持する。

### 4.4 Comparison base

同期時に次を計算し、`pull_requests.latest_comparison_base_oid`へ保存する。

```bash
git merge-base <latest-base-tip-oid> <latest-head-oid>
```

現在の`PR全体`はこのOIDをold側にする。過去時点のbase tipやcomparison base履歴は持たない。

### 4.5 Commit一覧

current PR commit一覧は`latest_comparison_base_oid..latest_head_oid`から`--ancestry-path`を使って
Gitのtopological historyを取得する。custom rangeの開始候補はdestinationより前のcurrent PR
ancestorだけに絞り、既定値は最も近い先行commitとする。
最低限次を返す。

```typescript
interface CommitSummary {
  oid: string;
  parentOids: string[];
  subject: string;
  authorName: string;
  authoredAt: string;
}
```

commit rowをSQLiteへ複製しない。message、author、time、parentはGit objectから読む。

## 5. 文書モデル

```typescript
type DocumentRef =
  | { kind: "pull-request-markdown"; pullRequestId: string }
  | { kind: "repository-file"; pullRequestId: string; sourceOid: string; path: string };

type DiffDocumentRef = {
  kind: "diff";
  old: DocumentRef | null;
  new: DocumentRef | null;
};
```

repository documentは`sourceOid + path`がexact snapshotである。PR本文はlatest-onlyなので
`pullRequestId`がidentityになる。

文書navigationは「変更箇所を確認して終了する」ためではなく、変更から周辺実装へ辿って結果を
理解するためにある。changed filesは出発点、all filesとsearchは関連contextの発見、full viewは
結果として存在するsoftwareの読解、changes viewは選択commit範囲の編集箇所を重ねるlensを担う。
変更されていないrepository fileも同じDocumentRefとcomment対象を持つ。

### 5.1 表示

- full: 選択範囲のlatest側commit OIDの全文
- changes: 選択した連続commit範囲がcurrent PR commit列の先頭から始まる場合は
  `comparison_base_oid`、それ以外はearliest側commitのfirst parentからlatest側commit OID
- changed files: `git diff --name-status -z --find-renames <old> <new>`
- all files: `git ls-tree`でdestination tree全体
- code search: `git grep -z -n -I -F`へcase-insensitiveの`-i`を選択的に追加し、destination OIDへ実行する。
  whole wordは候補を読んだあと、pane findと同じcode point境界で残す
- PR本文検索: latest `Pull Request.md`だけ

UTF-8 textだけを通常表示し、CRLFはLFへ正規化する。binary、1 MiB超、symlink、submodule、
empty fileは従来どおり明示的に扱う。

### 5.2 Viewer navigation

- 連続commit range picker、全文／変更、diff styleは最上部top bar内へ置く。range pickerは
  subject、short SHA、commit日時、選択件数を表示する。PR全commitを選択中なら`PR全体`、それ以外でlatest headが
  選択範囲のlatest側なら`最新`を明示する。
- range picker内はclickで一件、pointer dragまたはShift+clickで両端を含む連続範囲を選択する。
  `PR全体`と`最新だけ`のshortcutも提供し、範囲内のcommitを一件ずつtoggleさせない。
- 開いた`Pull Request.md`とrepository fileはpaneごとにpath identityで重複しない一時tabとして保持する。
  同じdocument identityは左paneと右paneへ一つずつまで開ける。
- `Cmd` / `Ctrl`+`P`は全repository fileと`Pull Request.md`を対象にQuick Openを開く。file名を
  pathより優先するbrowser内fuzzy search、match highlight、open / active状態、file / change iconを表示し、
  Arrow keyで選択、Enterまたは通常clickで左pane、`Cmd` / `Ctrl`+clickで右paneへ追加して開き、
  Escapeで閉じる。
- focused document paneで`Cmd` / `Ctrl`+`F`を押すと、そのpane右上へVS Code型の検索widgetを重ねる。
  検索対象は現在表示中の文書本文だけとし、tab、viewer control、inline commentは含めない。左右paneはquery、
  option、現在位置を独立して持つ。fixed-string、case-insensitive、部分一致を既定とし、match case、whole word、
  regular expressionを明示toggleできる。whole wordは文字・数字・`_`をword characterとし、
  supplementary-planeの文字も1文字として境界を判定する。一致の端がword character同士の間にある場合だけ除外し、
  repository searchと同じ規則をpane findにも使う。入力中に全一致と現在位置を表示・highlightし、前後button、`Enter` /
  `Shift+Enter`、`F3` / `Shift+F3`で末尾と先頭をwrapして移動する。`Escape`で閉じてpaneへfocusを戻し、
  `Cmd` / `Ctrl`+`Shift`+`F`のrepository本文検索とは混同しない。表示中の文書がsame-origin iframeへ登録した
  static visual本文も同じ検索順序・件数・前後移動へ含め、highlightは各child documentのregistryへ描画する。
- Walkthroughも独立した一時tabとして保持し、そこからcodeを開いても説明tabを閉じない。
  tabは個別に閉じられ、paneの`...` menuからactive以外またはpane内すべてを一括で閉じられる。
  overflow時は横scrollとopen-tab一覧を提供する。
- browser Back / Forwardは、操作順にfocused paneのactive文書と行またはpane内scroll位置を辿るreading
  historyとして扱う。file tree、Quick Open、tab、Search result、comment target、Walkthrough reference、
  repository Markdown linkと同一Markdown内の見出しlinkによる文書または行への移動だけを新しいentryにし、
  単なるpane focus、tab close／move、pane幅、sidebar、検索入力、自動syncをentryにしない。commit範囲、
  全文／変更、stacked / split、
  tree modeはhistoryから復元せず、Back / Forward後も現在のglobal review scopeを維持する。
- Structureのreading destinationはgenericなpane scrollではなく、focus、hop、exact Edge選択、Graph camera、artifact revisionとgeometry basisをruntime validation可能な
  snapshotとして同じbrowser historyへ載せる。Structureを開く／activateする操作、Nodeのdouble clickによるneighborhood focus、状態が変わるHomeだけがentryをpushする。hop変更、pan / zoom、
  Fit / center / drag / layout reset、Nodeのsingle click selection、Guide disclosure、transient relation選択、poll updateはentryを増やさずcurrent
  entryをreplaceする。sourceへ移動する直前もcurrent Structure snapshotを同期し、Back / Forwardでsourceと空間的な
  読解地点を往復できる。Back / Forwardを適用した時点で、それ以前に開始した未完了のsource/reference解決は
  invalidationし、遅延responseが復元済みdestinationを上書きしない。左右paneのsnapshotは独立し、非focus paneの
  更新はglobalなcurrent entryを書き換えない。
- history復元では記録したpaneに対象文書が開いていればその最新copyを優先し、一方のpaneだけに開いている場合は
  そのpaneを使う。閉じている場合だけ記録したpaneへ再度開く。対象paneを
  focusして文書と位置を復元するが、もう一方のpane、open tab集合、pane配置を巻き戻さず、移動元のtabも
  閉じない。line navigationは適用位置に留まる間だけline anchorを保持し、利用者がそこからscrollした後は
  実際のpane内scroll位置へ切り替える。pane内scrollはbrowserのwindow scroll restorationへ委ねず、文書
  ごとの位置として復元する。reloadは既存の一時workspace境界を保ち、保持された現在entryを初期文書で置換する。
- document workspaceは通常一ペイン、必要時に横並びの最大二ペインとする。同じdocument identityは各paneに
  一つまで所属でき、tab drag & dropまたはpane headerの`...` menuで左右へ移動できる。移動先に同じidentityが
  すでにある場合は移動先の一つへ統合する。未送信の新規comment draftとinline reply draftは、明示的なtab移動、
  最後の左tabを閉じた時の右から左への正規化、外部削除後のreconcileを問わずdocumentとともに移動する。
  移動先の同じcomposerまたはthreadに別draftがある場合は本文を暗黙に統合または上書きせず、workspace変更を
  明示的に拒否する。
- sidebarとdocument workspaceの境界、および二ペイン間の境界はpointer dragで横幅を変更できる。
  sidebarはmain reading surfaceの最低幅を残し、各document paneも最低幅を持つ。dividerのdouble clickは
  既定幅へ戻し、左右arrow keyでも調整できる。幅はbrowser内だけの一時状態で永続化しない。
- sidebarのfile、search result、Walkthrough、Structure、comment targetと、document pane内のWalkthrough reference、
  diagram node、repository Markdown link、Structure backlink、comment内referenceは、通常clickで左pane、`Cmd` / `Ctrl`+clickで右paneへ
  開く。操作元やfocused paneは文書を開く先へ影響させない。tab clickはそのtabが属するpaneをactivateし、
  同一Markdown内の見出しlinkは表示中pane内を移動する。新しい右paneを初めて作る場合も、code
  referenceの選択範囲を描画完了後にviewport中央へfocusする。
- Walkthrough reference、repository Markdownの相対link、comment target、comment内code referenceを開いても、repository全体の
  commit範囲、全文／変更、stacked / split、tree modeを変更しない。Walkthrough referenceはclick時に
  `sourceOid + path + line range`から最新`latestHeadOid`へ直接解決し、成功すれば最新commit、失敗すれば
  `sourceOid`を対象にする。全文では対象commitのfull fileを表示する。latest解決後の変更表示は
  `selectedOid === latestHeadOid`の場合だけ、reference解決と独立してtop barのglobalな
  `effectiveOldOid → selectedOid`を使う。global比較がhistorical commitで終わる場合はlatestで解決したpathと
  lineを別revisionへ適用せず、そのpaneだけlatest全文を表示して理由を明示する。anchor fallbackだけは
  参照時点を明示したうえでsource commitの比較を使う。現在の全文／変更とstacked / split設定は切り替えず、
  global比較でfileに差分がなければ通常の`差分なし · 全文表示`を使う。comment targetとcomment内code
  referenceはclick時にexact sourceからglobalな`selectedOid`へ配置し、同一pathまたは明確なrename先があり、
  file全体または変更されていない一意な連続rangeとして配置できれば、対象paneへglobal比較のdocumentを直接開く。
  削除、内容変更、曖昧な対応、配置取得失敗ではretained exact sourceへfallbackする。repository Markdownの
  通常の相対linkはglobal表示が変更でも、そのpaneだけretained exact sourceの全文を表示する。配置取得中に
  globalな`selectedOid`または対象paneのnavigationが変わった場合は、古い配置結果を適用しない。Walkthrough referenceのfallbackでは
  `参照時点のコード · <short SHA>`と最新で対応位置を確実に特定できなかったことを明示し、同一pathまたは明確なrename先が
  存在するときだけ、line対応を保証しない`最新のファイルを見る`を提供する。このactionはglobal比較の
  `selectedOid`がtargetのlatest OIDと一致する場合だけ変更表示を使い、historical範囲ではtarget latestの
  exact source全文を開く。anchor commitまたはpathを
  取得できない場合はtabやpaneを開かず、操作元のWalkthroughへ一時chipを表示し、リンク切れと一時的な
  取得失敗を区別する。
- Markdown内の画像はrepository Markdownまたはcomment postから、後述する基準commit内の相対pathを
  参照する場合だけexact commit assetとして自動取得する。PR本文ではmodernな
  `https://github.com/user-attachments/assets/<uuid>`だけをlocalhost endpointへ書き換えて取得する。
  それ以外の外部URL、protocol-relative URL、`data:`、`blob:`、Walkthrough本文、repository pathへ
  安全に解決できない参照はrequestを送らずplaceholderを表示する。画像load errorもalt/titleを保った
  placeholderへ戻す。SVG asset responseは同一originへの直接navigationも含め、scriptと外部subresourceを
  禁止するContent Security Policyとsandboxを付ける。
- sidebarのtop-level stackはExplorerとCommentsの二つにする。Explorerには`Pull Request.md`、
  折り畳み可能なWalkthrough、Structure、Artifacts、file名filter、unchanged file表示checkbox、repository treeをこの順に置く。
  本文検索はExplorer headerのactionでSearch viewへ切り替える。ExplorerとSearchは別々のscroll領域へ
  mountしたまま片方だけを表示し、directory、Walkthrough、検索結果の展開状態とscroll位置を保持する。
- tab列は文書navigationだけに使い、review scopeを置かない。review scopeとstacked / splitは
  tabごとに保存しない。
- changed-files tree、tabのchange icon、中央viewerはtop barで選択した同じcommit範囲を使用する。
  sidebar内に別のcomparison selectorを持たない。
- 選択比較で対象fileに変更がなければglobal controlを変えず、そのfileだけdestination commitの
  full textへfallbackして`差分なし · 全文表示`を明示する。`Pull Request.md`も常にfullへfallbackする。
- commit範囲切り替え時はopen pathとglobal表示modeを保ち、latest側commitが変わった場合だけ文書を
  そのcommitへ結び直す。exact source commentから開いた文書は
  通常の選択commit文書へ結び直す。current PR commit列外のexact sourceを開く場合はfull viewだけにする。
- app shellはviewportを上限とし、Explorerのfile／Search view、Comments本文、中央viewerを独立してscroll
  させる。viewportが足りない場合もExplorerとCommentsの両見出しを下端まで常に表示する。Commentsは初期状態を
  collapsedとし、明示操作またはcomment target navigationだけで開く。browser tabのclose、reload、navigationと
  in-app tab closeはいずれも確認を出さず、browser標準の操作に委ねる。
- top barのPR titleはGitHubのPR pageを別tabで開くlinkとする。その他menuではUI themeを
  light / dark / systemから選べる。選択はOS user data directoryの共通DBへ保存し、異なるPRや
  `--port 0`で自動割り当てしたviewerにも引き継ぐ。browser storageは初期表示用cacheに限る。
  systemはOS設定へ追従する。
- ブラウザ通知は提供しない。旧localStorage設定は読み書きせず、権限要求も通知生成も行わない。
  コメントのpolling、受付投稿と最終回答の画面反映、外部watch／Monitor連携は維持する。

### 5.3 File tree、検索、diff rendering

- `変更ファイル`と`全ファイル`を切り替えられる。directoryは階層表示し、開閉状態を視覚化し、全directoryを
  一括で展開／折りたたみできる。`全ファイル`へ切り替えた時は既定で折りたたみ、中央でrepository fileを
  選択中の場合だけそのfileへ至るdirectoryを展開する。
- `全ファイル`でも選択比較のchange iconを表示する。destination treeから消えたdeleted pathは
  deleted icon付きでtreeへ併記する。
- changed treeとtabにはadded、deleted、modified、renamed、type-changedを可能な範囲で表示する。
- file tree、search result、document tab、viewer headerのfile iconは`@pierre/vscode-icons`の
  Complete tier相当を共通resolverで適用する。filenameをextensionより優先し、unknown extension、
  symlink、submoduleには明示fallbackを持つ。folderも同icon setへ統一する。
- file名filterはbrowser内のfuzzy searchとし、repository本文検索とは分ける。
- 本文検索は選択destination OIDのGit objectだけを`git grep -z -n -I -F`で検索し、worktreeや
  indexの未commit内容を混ぜない。queryは1 KiB、結果は500件、stdoutは8 MiBを上限とする。
  whole wordはgitの`-w`で候補を落とさず、境界を通過した一致だけを500件へ数える。stdoutが上限で切れたときは、
  境界後の件数が500未満でもtruncatedにする。500件ちょうどでも、入力を最後まで読み切り、それ以上の一致を
  捨てていなければtruncatedにしない。上限で切れたstdoutの末尾に改行のない不完全な行が残っても、
  その断片は一致に使わない。
  viewerがsearch requestを中断したら、そのgit grepも中断し、中断した検索結果は返さない。
- `Pull Request.md`も最新本文だけをfixed-string検索対象に含める。
- 本文検索はExplorer内のSearch viewに置き、正規表現は提供しない。case-insensitiveと部分一致を既定にし、
  case-sensitiveとwhole-wordを明示toggleできる。入力は250 ms debounceで自動反映し、submit buttonを
  持たない。`Cmd+Shift+F` / `Ctrl+Shift+F`はSearch stackを開いて入力欄へfocusする。
- 結果はfile単位で折りたたみ、一致した行と全一致箇所のhighlightを表示する。各fileにはfile treeと
  同じchange iconを表示する。同じ行の複数一致は一行へまとめ、file badgeと全体件数は一致箇所数を
  数える。全file groupの展開／折りたたみを一つのiconで切り替えられる。
- 検索結果を開いてもglobalなfull / changesとstacked / splitを変更しない。fullでは対象行へscrollし、
  changesで未変更contextが閉じていれば対象行まで展開してscrollする。fileに差分がない場合だけ
  通常の`差分なし · 全文表示`fallbackを使う。開いた対象行は次のnavigationまで強調する。
- code/diffは`@pierre/diffs`を使い、syntax highlight、stacked/split、追加・削除数、path、
  file-level comment action、line/range selectionを提供する。コード本文はbrowser標準の文字列選択と
  copyを維持し、line/range comment selectionはline numberとgutter actionから開始する。file headerは
  paneのscroll中もtab列直下へsticky表示する。
- diffの追加・削除行内で濃い背景色によって強調する変更範囲は、tokenごとのsyntax色を使わず、
  light/dark themeの標準前景色で表示する。
- diffのline selectionはold/new sideを明示し、両sideをまたぐ一つのcommentを作成しない。
- `Hide Whitespace`はtop bar右端の`...` menu内へ置き、全文表示ではdisabledにする。browser内だけの
  一時的な表示設定とし、改行を除く空白を無視して差分を計算する。切り替え前後で同じsource lineを
  viewport anchorとして保持する。全差分が空白だけで非表示になった場合は、その状態とmenuから解除できることを明示する。
  whitespaceだけが変わった行は変更として表示せず、残るcontextと変更行はoriginal source textとline番号を
  保つ。changed files、comment target、source document、追加／削除fileの内容は変更しない。
- UTF-8以外、1 MiB超、symlink、submodule、missing documentは空本文へsilent fallbackせず、
  理由を明示する。empty UTF-8 fileは有効な文書として扱う。
- repository内の`.md` / `.markdown`と`Pull Request.md`は全文表示でPreviewを既定とし、Source / Previewを切り替えられる。
  差分が存在する変更表示ではPreview設定にかかわらず通常のdiffを表示し、Source / Preview切り替えは表示しない。
  差分のない文書と`Pull Request.md`は、既存の全文fallbackに従う。
  Previewは同じexact document textをsafe Markdownとしてrenderし、raw HTMLをallowlistでsanitizeして
  scriptを実行しない。
  GitHubと同様に安全な`details` / `summary`は折りたたみとしてrenderする。tableはcellごとの読みやすい
  最大幅で本文を折り返し、列数が多い場合の横scrollは維持する。
  `Pull Request.md`の本文はGitHubのPull Request本文と同じくsoft line breakを表示上の改行として
  renderする。repository内の`.md` / `.markdown`はGitHubのfile previewと同じくsoft line breakを
  hard breakへ変換しない。
  repository内への相対linkは表示中のfile pathから解決し、同じexact source commitのdocumentとして
  通常clickは左pane、`Cmd` / `Ctrl`+clickは右paneへ開く。外部URLだけをbrowserの別tabで開き、
  fragment-only linkは表示中document内のnavigationとして残す。相対linkを開いてもglobalなcommit範囲、
  full / changes、stacked / split、tree modeは変更せず、対象paneだけexact sourceの全文を表示する。
  Previewのrender treeにはMarkdown parserが持つsource positionを付与し、browser標準の文字列選択を
  inclusiveなMarkdown source line rangeへ変換する。選択境界では最小のsource leafを優先し、子要素の
  単行選択を親blockの複数行へ広げない。table cellとWalkthroughを含むPreview本文はbrowser標準操作で
  文字選択できる。選択後は範囲の近くにcomment actionを表示し、composerは対象block直後の通常flowへ
  React-ownedのdeclarative slotへ挿入して折り返された本文へ重ねない。list/tableでは有効なsiblingに置く。
  line commentをrender済み本文へinline表示する。DOM path、
  layout上の行、生成HTMLはtargetへ保存しない。
  line commentはSourceのgutter/range selectionとPreviewの文字列選択、file commentは両表示から作成できる。

### 5.3.0 コードの定義候補

Ruby・JS/TS・JSX/TSX sourceのCmd/Ctrl+clickから、同じexact source commit内の定義候補を表示できる。
ローカル変数は最も近い可視scopeのbindingを優先して通常定義候補と統合し、相対named importは別名を含め参照先の候補を優先する。
抽出規則は言語packのquery、探索と順位付けは共通coreに置く。実行順や型に基づく確定解決は行わない。
標準言語用の内部設定で同梱するTree-sitter WASMと公式tags queryを使い、外部LSPやRuby環境のsetupは要求しない。
候補が一つでもsemanticなexact definitionとは扱わず、選択後に既存repository-file tabの全文へ
対象行を開く。通常clickは左、Cmd/Ctrl+clickは右。diff削除側はold ref、追加側はnew refを使う。
Back/Forwardは既存reading historyを使う。未対応言語のViewer動作を変えない。
blob解析結果とcommitのpath配置を分離する。local候補があっても通常定義を除外せず、commit指定のgit grepを同じ言語familyのpathspecへ限定し、Tree-sitterで定義を抽出する。
探索の制限や構文エラーによる不完全さをUI/APIに明示する。blob cacheは言語IDを含み、commit索引は保持しない。
候補は相対import先、同じfile、同じ言語設定、同じfamilyの順に優先する。JS/TS/JSX/TSXは横断し、Rubyと混ぜない。
current fileの解析済み候補を先に確保し、残りも最終順位に沿って探索する。source byte budgetは新規read / parseだけに使う。
クリックした定義自身は候補から除外する。modifier中の名前hoverはpointerで示す。
解析は専用workerに隔離し、Git blobはbatchで読む。query・queue・解析時間・cache容量に上限を設ける。
一時的な解析上限は恒久cacheせず再試行できる。候補popupは宣言preview、矢印キー選択、Escapeでのfocus復元を提供する。
詳細な対象構文、上限、配布と精度限界は[code-navigation.md](code-navigation.md)を参照。

### 5.3.1 画像assetとrepository画像viewer

- GitHub user attachment URLは`https:`、exact `github.com`、空のusername/password/port/query/fragment、
  exact `/user-attachments/assets/<uuid>` pathを共通validatorで検証し、parse後のcanonical URLだけを使う。
  `user-images.githubusercontent.com`と`private-user-images.githubusercontent.com`は安全な認証取得経路を
  確認していないため対象外とする。
- browserはGitHub attachment hostへ直接接続せず、PRにscopeしたsame-origin GET endpointを使う。
  endpointは`Sec-Fetch-Site`がある場合に`same-origin`または`none`だけを受理し、`Origin`がある場合は
  viewer originとの一致も検証する。serverは対象PRの存在を確認してから、shellを使わない
  `gh api <canonical-url>` argument配列でbinaryを取得する。tokenを抽出、保存、header化せず、認証と
  cross-host redirect処理はGitHub CLIへ委ねる。timeoutは30秒、stdoutは10 MiB、stderrは64 KiBを上限とし、
  process errorのstderrやprivate URLをresponseへ含めない。binaryはSQLiteやpersistent cacheへ保存しない。
- attachmentとrepository assetはbyte列からPNG、JPEG、GIF87a/GIF89a、WebP、AVIFをmagic byteで判定する。
  SVGはUTF-8、任意のBOM/先頭空白/XML declarationと安全なXML commentの後に`svg` rootがある場合だけ許可する。
  doctype、HTML、JSON、任意XML、truncated headerは画像として返さない。responseは検出したimage Content-Type、
  `nosniff`、`Content-Disposition: inline`、`Cross-Origin-Resource-Policy: same-origin`、private immutable cache
  headerを持ち、SVGにはsandbox CSPも付ける。
- repository画像fileは`.png`、`.jpg`、`.jpeg`、`.gif`、`.webp`、`.avif`、`.svg`をcase-insensitiveに
  判定し、5 MiB以下のexact commit asset endpointだけで取得する。全文表示は選択sourceのnatural-size画像を
  container内へ縮小し、変更表示はglobalなstacked/split設定にかかわらずold/new二列の単純Splitとする。
  added/deletedは存在しない側を明示し、renameは両pathを表示する。画像・非画像間の変更も画像viewerで両側を
  明示するが、old/new両方の`DocumentRef`を保持して非画像側を含むfile-level comment targetを失わない。
  全文表示へ切り替えたときactive pathが非画像なら通常のdocument viewerへ戻す。
- 画像viewerはtext document/diff APIを呼ばず、表示前のsame-origin HEADで404、413、415を区別した後に
  browser image GETを行う。file-level commentだけを許可し、変更後が存在すればnew side、削除だけはold sideへ
  exact source targetを保存する。既存commentはtargetと一致するold/new側へ表示する。
- repositoryの `.pdf` は大文字小文字を区別せず、対象PRで検証したexact commitの通常ファイルだけを取得する。
  上限は10 MiB、先頭の `%PDF-` を確認し、ダウンロード専用のバイナリとして返す。
  画像と同様に全文・変更前後の表示とファイル全体のコメントに対応する。GitHub添付と共通のPDF.js viewerで
  ページを縦に連ね、表示位置の近くを描画する。ページ移動と拡大縮小にも対応する。
  同じペインでのタブ切り替え時は、文書の版ごとにページ内の相対位置・横位置・倍率をメモリに保持する。
  CMap、代替フォント、画像デコーダーはローカルから読む。1枚1,600万画素を超える画像や
  画像のデコード失敗を検出したときは、該当ページを隠してエラーを表示する。
  日本語フォントが埋め込まれておらず、代替フォントで可視のかな・漢字の描画領域の高さが0になる場合は
  フォントの導入を案内する。不可視のOCRテキストは判定から除く。
- extensionless repository画像、zoom/pan、pixel diff、画像座標commentはPhase 1の対象外とする。

#### Private PR release前manual smoke

private attachmentをCI fixtureへ保存しないため、release前に次を人間が実施する。

1. private repositoryを閲覧できるaccountで`gh auth status --hostname github.com`が成功することを確認する。
2. そのrepositoryのopen PR本文へ小さなPNGまたはJPEGをpasteし、生成されたmodern
   `https://github.com/user-attachments/assets/<uuid>` URLを本文に残す。比較用に任意の外部画像URLも一件置く。
3. `rvw open <private-pr-url>`でviewerを開き、`Pull Request.md`のPreviewでprivate attachmentが表示され、
   外部画像はalt/title付きplaceholderのままであることを確認する。
4. browser DevToolsのNetworkで、表示画像の`src`とrequest先がlocalhostの
   `/api/pull-requests/:id/github-attachment`であり、browserから`github.com/user-attachments`や外部画像hostへ
   直接requestしていないことを確認する。
5. localhost responseが検出済みのimage Content-Type、`nosniff`、private immutable cache、same-origin CORPを
   持ち、reload後も画像表示とplaceholderが維持されることを確認する。
6. private attachment URL、response body、DevTools traceをrepository、issue、CI logへ保存せず、実施結果だけを
   release checklistへ記録する。

### 5.4 Agent Walkthrough

Walkthroughは、外部AgentがCLIで登録するsource anchor付きMarkdown documentである。rvwは説明を生成せず、
Agentを起動せず、登録時にもbrowserを開いたりactive tabやscroll位置を変更したりしない。

`rvw-walkthrough`は一つのbounded subjectについて一つのWalkthroughを作成、更新、削除するproducerであり、
PR全体のArtifact数、Walkthrough / Structureの組み合わせ、他subjectのcoverageを決めない。user、caller、PR本文、
または上位composerからsubject、review question、purpose、scope、inclusion / exclusion、emphasisを含むbriefが
渡された場合は「何を調査するか」のauthoring authorityとして優先する。`mustEstablish`、suggested relationship、
invariantなどの実装上のassertionはproducerがcommit済みcodeとtestから独立に検証するclaim candidateであり、
authorityや結論として扱わない。exact source rangeの存在だけでもsemantic claimの証明にはならない。sourceが同じ
question / scope内で異なる答えを示すならその答えを使い、essential claimがunsupported / contradictedでboundary変更を
要するならpublishせずcallerへconflictを返す。broader PR contextはclaim検証とexact source evidenceのために調査できるが、
除外範囲を越えて一つの説明をPR全体へ広げたり、別subjectのcompanion Artifactを自律的に作成したりしない。一方、
requested subjectに有用なordered pathがなくStructureの方が適切ならpublishせずcallerへ返すrepresentation rejectionは
producerに残す。

既定のWalkthroughは「説明を読み切る文書」ではなく、具体的な状況または問いから最初のcode入口へ早く入り、
一つの理解に必要な小さな説明を得てcommit済みsourceで確認または反証し、責務・state・条件・結果について
更新したlocal mental modelを次の問いへつなぐ読解pathとする。大きな用語集、repository全体architecture、全変更file、
巨大な概要図をcode確認前の必須予習にしない。各まとまりでは内部的に、読者の現在の問い、必要十分な説明、
確認するsource、確認後に分かること、そこから生じる次の問いをauthoringするが、これらを固定見出しや公開schemaにしない。
codeの逐語訳や未確認の設計意図ではなく、その関係が今回のbehaviorへどう効くかを説明する。終点は全説明の完了ではなく、
読者が中心behaviorを自分の言葉で説明し、理由付きの次のcode探索へ進める地点とする。

```typescript
interface CodeReference {
  id: string;
  label: string;
  path: string;
  startLine: number | null;
  endLine: number | null;
  description: string | null;
}

interface Walkthrough {
  id: string;
  sourceOid: string;
  title: string;
  body: string;
  authorLabel: string | null;
  diagramBindings: Record<string, string>; // Mermaid node ID -> reference ID
  references: CodeReference[];
  createdAt: string;
  updatedAt: string;
}
```

- `sourceOid`は対象PRで利用可能なcommitであり、全referenceの`path + line range`が確実に成立した
  元座標と、latest mapping失敗時に本文との対応を保証するfallback snapshotを表す。通常表示commitを
  固定する値ではない。
- publish成功前に`refs/rvw/pr/<number>/commits/oid-<sourceOid>`でobjectを保持する。
- 登録時に各pathがそのcommitで読めるUTF-8 documentであることを検証する。`startLine`と`endLine`は
  両方指定したinclusiveな単行／複数行range、または両方`null`のfile-level referenceとする。
  CLI入力で両方を省略した場合は`null`へ正規化する。line rangeがある場合は文書内に収まることも検証する。
- Markdown内のlink destinationとしてparseされた`rvw-ref:<referenceId>`を登録時に完全一致で検証し、
  typed reference buttonとして表示する。code blockやinline code内の文字列はlinkとして扱わない。
- 全reference IDはMarkdownまたはHTML内の`rvw-ref:` link、または`diagramBindings`のvalueとして最低一度使う。
  binding keyは本文中のflowchart node、class diagram class、sequence participant / actor、state、ER entity、
  architecture serviceのいずれかとして実在するsource IDであることも検証する。message、transition、relationship、
  architecture edge / groupはbinding対象にしない。`diagramBindings`はWalkthrough全体へ適用し、複数のMermaid
  fenceで同じsource IDを使った場合はすべて同じreferenceへbindする。別referenceが必要ならsource IDを分ける。
  存在しないnode-like elementへのbindingを含め、どちらからも実際に到達できないreferenceは、重複indexのないviewerでは
  開けないため登録を拒否する。
- sidebar一覧はtitle、current source OID、author、reference件数だけを返し、現在の本文・参照・diagram
  bindingは人間がWalkthrough tabを開いた時に取得する。CLI更新をpollで検出した場合は、開いているtabも
  同じIDの最新内容とtitleへ結び直す。Explorerの一行表示はtitleを主表示とし、authorと短縮source OIDは
  native tooltipで確認できるようにする。
- Walkthrough tabのheaderは最終更新日時をtitle上の既存labelと同じ一行へ表示し、headerの高さを増やさない。
  `updatedAt`はpublish時に`createdAt`と同じ値で初期化し、同じIDをupdateするたびに更新する。既存行は
  migration時に`createdAt`で補完する。
- Walkthrough tabは本文中のtyped inline referenceとbinding済みMermaid nodeを維持するが、横または下に
  全referenceを重複表示する`Code references` indexは持たない。sidebar itemにもreference件数を表示しない。
- `language-mermaid` code blockはstrict security設定でSVG化する。bundled Mermaidが扱うflowchart、
  class、sequence、state、ERなどの記法を描画対象とする。複数の主体、state、条件、順序、interaction、分岐、
  lifecycleを文章だけから頭の中で再構築する必要がある場合、Mermaidを標準的な説明手段として実際に使い、
  「図で関係または変化を掴む、sourceで確かめる、文章で条件・例外・意味を補う」という役割分担にする。
  定数、文言、ごく局所的な条件のように短い文章とcodeの方が明快な場合は図を作らない。diagram fieldを必須化せず、
  既存の文章だけのWalkthroughをinvalidにしない。
- 図法は中心となる問いから選ぶ。条件による分岐・合流やcontrol/data transformationは`flowchart`、明示stateまたは
  説明上のaggregate stateとevent / guard / side effect / retry等のlifecycleは`stateDiagram-v2`、caller / callback、
  frontend / API、request / response、event、async completion、cancellation、race等の主体間interactionと時間順は
  `sequenceDiagram`を第一候補にする。data relationは`erDiagram`、型・契約relationは`classDiagram`等、rendererで
  安全に扱える図法を使い、すべてをflowchartへ押し込まない。一つのWalkthroughで複数図法を使えるが、それぞれが
  異なる問いへ答え、同じ説明を記法だけ変えて再掲しない。
- diagramは必要になった読解地点へ置き、原則として一つのdiagramが一つの中心的な問いへ答える。全file、全actor、
  全branch、全state、全errorを一枚へ詰め込む巨大概要図、長文をbox labelへ移しただけの図、小さすぎる文字を避ける。
  近くのproseは図を逐語的に読み上げず、重要性、成立条件、例外、図から分からないこと、次にsourceで確かめることを補う。
- diagramのparticipant、message、state、transition、direction、order、guard、terminalはすべてsourceについてのclaimとする。
  state diagramは何のstateか、codeに明示されたstateか説明用aggregateか、部分図かを明示し、矢印がないことだけから
  transition不能を主張しない。sequence diagramはparticipant、message、order、waiting、callback、response、condition、
  concurrencyをsourceから検証し、代表caseと常時保証を区別する。source記述順からasync completion順やparallel実行を
  推測せず、中心となるrace / failureを直列成功図へ消さない。flowchartはcontrol flow、data flow、dependency、
  reviewerの読む順番を混同しない。ER / class relationやcardinalityも一般慣習から推測しない。
- binding済み要素だけを人間が選べる。
  interactive bindingはflowchart node、class diagram class、sequence participant / actor、stateDiagram-v2 state、
  erDiagram entity、architecture-beta serviceをE2E保証する。Mermaid SVGのdiagram固有DOM解釈はUI interactionから
  分離したresolverへ集約し、source IDがSVGへ保持されない複製要素をlabelやDOM順序で推測しない。
  binding済み要素はdiagram種別にかかわらずaccent枠、
  薄いaccent背景、hover / focus強調を共通のaffordanceとして表示する。
- sequence message、state transition、Edge-like relation等、resolver非対応elementへbindingを捏造しない。そのclaimは
  図の近くのMarkdown `rvw-ref:`でsource evidenceを開けるようにする。bind可能なparticipantやstateがあることは、
  その間の全矢印を証明しない。説明上のactorやaggregate stateを無理にclickableにしない。複数fenceでは
  `diagramBindings`のWalkthrough-global ID scopeを守り、異なるsourceを開くelementに同じIDを再利用しない。
  同じsourceを意図的に共有する場合だけID共有を使う。
- exact `html-preview` fenced blockは、Markdown正本の一部としてstaticなHTML fragmentまたはstandalone documentをvisual explanationへ
  描画する。通常の`html` fenceはcode表示のままとする。Walkthrough本文全体を一つの`html-preview`中心で
  構成することも許容するが、HTML用domain modelや別revisionへ分離しない。current Markdown本文と
  そのinclusive source lineを正本とし、同梱assetはWalkthrough所有の別tableで同一transactionに保存する。
- `html-preview`はpublish / update時にHTML、inline CSS、inline SVGをparse、allowlist検証、sanitizeし、
  source line情報を付けてからsame-origin sandbox iframeへ`srcdoc`として渡す。Agent authored script、event
  handler、frame、form送信、network、media、worker、外部resourceは実行・取得させず、sandboxへ
  `allow-scripts`を付けない。CSPを最終防衛線としてscriptと全networkを拒否する。検証済み同梱WOFF2と画像はparentが取得しdata URLへ変換する。
- HTML visual内の`rvw-ref:<referenceId>`はMarkdownと共有するcode-reference CSS、file icon、行範囲badge、path tooltipを自動適用する。装飾は属性と疑似要素のみでDOM path / text offsetを変えない。
- HTML visual内の`rvw-ref:<referenceId>`はMarkdown linkと同じreference lifecycleへ統合し、人間が選んだ
  時だけ同じlatest/fallback解決でcodeを開く。repository相対画像はWalkthroughのexact `sourceOid`からparent documentが取得し、
  許可された画像data URLへ変換してiframeへ渡す。外部画像、stylesheet、その他の外部resourceは拒否する。
- 新規Walkthroughは本文全体を一つのstatic `html-preview`として作成する。既存Markdown / Mermaid表示を維持する。
- HTML previewの文字選択には、背景色と文字色を組にした低優先度の既定色を提供する。
  作者の`::selection`指定を優先し、nested textへ継承する。選択色を含む配色の自由は作者が保持する。
- HTML要素とtext selectionはparser由来のsource lineに加え、fence開始行、DOM child path、文字選択の両端offsetを保存する。
  保存時に本文hashを照合してstaleな選択を拒否する。本文変更後は精密anchorをOutdatedとし、旧行commentの再配置は従来どおりとする。
  hover / text selectionでcomment actionを表示し、tableを含めtext selectionの両端をそのまま対象とし、cell / row / tableの選択menuは設けない。comment modeは設けない。
  新規comment composerは選択したtextまたはvisualの近くへparent overlayとして表示し、既存commentはvisual
  markerからcanonicalなComments sidebar threadをactivateする。HTML内部rangeのthreadを外側Markdown blockの
  inline threadとして重複表示しない。overlay actionはiframeからparent overlayへpointerを移動しても維持し、
  markerはiframe内部scrollにも追従する。本文更新後はHTML精密anchorをOutdatedとし、既存のline-only commentのmappingは通常のWalkthrough規則に従う。
- same-origin iframe documentはPane Findの検索・highlight対象へ登録し、iframe内にfocusがある時の
  Cmd/Ctrl+F、Cmd/Ctrl+P、Cmd/Ctrl+Shift+Fをparentの同じglobal shortcutへrelayする。
- 人間がreferenceを選んだ時だけ、`sourceOid + path + line range`を最新`latestHeadOid`へ一度だけ直接
  mappingする。file全体が同一なら元の座標を維持し、fileが異なる場合は同一codeとして変更されず、連続し、
  sourceとlatestの双方で一意に追跡できるrange、または存在するfile-level
  referenceだけを成功とする。file-level referenceもlatest documentが`available`の場合だけ成功とし、
  binary、too-large、missingは表示可能なanchorへfallbackする。元pathがlatestにも存在すればそのpathを維持する。
  元pathが消えた場合だけ`git diff --find-renames --find-copies --find-copies-harder`を1回実行し、anchor path由来の
  rename/copy候補がちょうど1件なら新pathへ追従する。複数候補はGitが1件をrenameとして選んでも曖昧とする。
  変更、重複候補、削除、読取不能など確実でない場合は推測せず`sourceOid`へfallbackし、途中commitや
  「成立していた最後のcommit」を探索しない。このnavigationはglobalなcommit範囲と表示controlを変更しない。
  anchor sourceのcommitまたはpathがmissingならtabを開かず一時chipでリンク切れを示し、通信や一時的な
  取得失敗はリンク切れと区別する。解決したline rangeは範囲全体を強調し、file-level referenceでは行を
  選択しない。解決結果と`sourceOid + path + line range`のcanonical fingerprintは閲覧時の一時状態であり、
  DBへlatest/resolved OID、version、flagを保存しない。解決後にPR headが進んだtabは旧headを無言で最新扱いせず、`解決時 <old> → 現在 <new>`と
  `最新へ再解決`を表示する。staleなsource fallbackでは表示中のanchor OIDだけを残し、旧headに対する
  fallback判断と`最新のファイルを見る`を隠す。同じWalkthrough IDのreference fingerprintが変わった場合も
  `Walkthroughが更新されています`としてstaleにする。stale理由は専用bannerへ集約し、historical range用noticeは表示しない。
  初期実装では閲覧位置を自動で置換せず、人間がactionを選んだ時だけ同じreference IDを再解決する。
- 説明本文やdiagramはAgentのclaimであり、code referenceとGit objectが検証可能な根拠である。対象に応じてfailure、
  retry、re-entry、race、cancellation、既存data、compatibility、cleanup、permission、lifecycle、state update timing等から
  中心理解の成立範囲を確認する。testの存在、実行、pass、一般的保証を別のclaimとして扱い、未確認の保証を加えない。
  intent、source fact、inference、unknownも区別する。
- 人間はstableなWalkthrough IDへ文書全体コメントを作成できるほか、render済みMarkdownの文字列を選択して
  parser由来のsource line rangeへコメントできる。Mermaidは生成SVG要素ではなく、元のfenced code block
  全体を一つのsource rangeとして扱い、図全体へのcomment actionを表示する。
  コメントをAgentがCLIで読む場合は、対象Walkthroughの現在本文・参照一覧も同じ応答へ含める。
- AgentはCLIでcurrent Walkthroughを読み、title、本文、`sourceOid`、全reference、diagram bindingを同じIDの
  まま完全置換できる。過去本文、過去reference set、更新revision、version selectorは持たない。
- 更新後も全コメントと`rvw://walkthrough/<uuid>`は同じIDへ残る。文書全体コメントは常にcurrent本文へ
  結び付き、行コメントはquoted textを現在本文へ一意に再配置できない場合Outdatedになる。`comment get`は
  更新後の現在内容とrvwが導出した配置を返す。commit、path、line、Markdown reference、diagram bindingは
  publishと同じ規則で再検証する。
- 人間はviewerから、Agentは明示authorizationを受けたCLIから、不要なWalkthroughを削除できる。削除前に
  reference、対象comment、postの件数を示し、確認後はそれらを一つのtransactionで削除する。共有され得る
  retained Git commit refは個別削除せずresetまで保持する。
- 通常のraw HTMLとscriptは実行しない。検証済みのexact `html-preview` fragmentだけを上記sandboxで表示する。
  本文は256 KiB、referenceは200件を上限とする。
- Phase 1は作成、閲覧、同一ID更新、確認付き削除を扱い、更新履歴、AI chat、自動navigationは扱わない。

## 5.5 Structure

Structureは一つのboundedなrelationship spaceを次の二つのauthoring roleのいずれかで表す。

- 通常Structureは、PRに関係する一つのbehaviorまたはreview questionをsource-establishedなcode entrypointから
  responsibility、state ownership、dependency、contract、side effectへ任意の方向に探索できるようにする。
- file-map Structureは、明示されたPR / change scopeを理解するために、実在するrepository fileごとの責務と
  source-verifiableなfile間dependencyを探索できるようにする。

artifactの必要十分性は宣言したsubjectの理解に必要なfactual responsibility / relationが揃うことを意味し、
repository全体の網羅や全Node / Edge / labelを同じviewportで同時に読めることを意味しない。authorは任意の`presentation`で、
spatial explanationの主張、attention start、一つのconnectedなexact-Edge primary backboneを宣言できる。これは一本道のstepperやautoplayではない。
順序とprose自体が理解の本体ならWalkthroughを使う。PR / change scopeへ接地しない
静的なarchitecture／責務inventoryはreviewの停止条件を失うためStructureの対象にしない。file-map roleは
この拒否境界の限定された例外であり、変更file一覧やrepository全体のimport graphを許可するものではない。Structureは
generic Artifact system、semantic code graph、AI推論結果、review finding、completeness保証ではない。

`rvw-structure`は一つのbounded behavior / review questionまたは一つのbounded file relation setについて一つの
Structureを作成、更新、削除するproducerであり、
PR全体のArtifact構成や隣接behaviorの追加Artifactを決めない。user、caller、PR本文、または上位composerのbriefが
subject、review question、behavior boundary、scope、inclusion / exclusion、emphasisを明示した場合、それを「何を
調査するか」のauthorityとして優先する。`mustEstablish`、suggested origin / relationship / invariantその他の実装assertionは
producerがcommit済みcodeとtestから独立に検証するclaim candidateであり、sourceが裏付けないNode / Edge / originを
briefどおりに強制しない。briefはsource exactness、factual origin、stable identityを上書きせず、essential claimが
unsupported / contradictedなら必要に応じてcallerへconflictを返す。ordered path、roleに合うfactual originを持たない
generic inventory、または一つのcoherentなrelationship spaceにならないsubjectを拒否するrepresentation boundaryもproducerに残す。

一つのStructureは次を持つ。

```ts
type SourceAnchor = {
  path: string;
  startLine: number | null;
  endLine: number | null;
};

type StructureNode = {
  id: string;
  label: string;
  description: string | null;
  kind: string | null; // deprecated compatibility input; viewerは表示しない
  notation: "plain" | "class" | "database" | "interface" | "component" | "external" | "concept";
  anchor: SourceAnchor | null;
};

type StructureEdge = {
  id: string;
  from: string;
  to: string;
  label: string;
  directed: boolean;
  anchors: SourceAnchor[];
};

type StructurePresentation = {
  thesis: string;
  startNodeId: string;
  primaryBackbone: {
    edgeIds: string[];
  } | null;
};

type Structure = {
  id: string;
  ref: `rvw://structure/${string}`;
  pullRequestId: string;
  sourceOid: string;
  title: string;
  scope: string;
  originNodeId: string;
  presentation: StructurePresentation | null;
  nodes: StructureNode[];
  edges: StructureEdge[];
  createdAt: string;
  updatedAt: string;
};
```

- `title`と`scope`はsubjectとboundaryを宣言する。producerはuser / caller / PR本文 / 上位composerの
  明示briefを優先し、commit済みcodeとtestで未指定部分だけを補う。
- Node / Edge IDは`^[A-Za-z][A-Za-z0-9_-]{0,63}$`を満たすlabelとは別のclaim identityである。
  Node / Edgeは各collection内でuniqueとする。same-subject updateで
  surviving claimのIDを維持し、削除したIDを別claimへ再利用しない。
  削除済みNode / Edge IDは小さなtombstoneとして保持し、current valueへ再導入するupdateを拒否する。
  tombstoneは「一度current valueから消えたIDの再登場」だけを機械検証する。同じupdateで存続するIDの意味が
  repurposeされたかはlabel、anchor、endpointの変更だけから安全に判定できないためproducer contractとし、
  別subjectは新しいStructureにする。
- Nodeは0または1件、Edgeは0件以上かつ20件以下のanchorを持つ。全anchorは一つの`sourceOid`で検証し、
  repository-relative UTF-8 text pathと、両方nullまたは両方positiveなinclusive line pairだけを受け付ける。
  Structure全体ではsource anchorを1件以上400件以下とする。
- Node 1件以上50件以下、Edge 200件以下、payload 2 MiB以下とする。endpointと`originNodeId`は実在Nodeを
  指し、origin Node自身はsource anchorを持つ。Edge direction、parallel multiplicity、self-loopを無視した
  simple graphで全Nodeがoriginから到達可能でなければならない。parallel Edgeはそれぞれstable IDを持ち、
  `directed`は必須booleanである。1 Nodeの場合はEdge 0件のconnected graphを正当なStructureとして許容する。
- file-map Structureでは1 Nodeを1つの実在repository fileだけに対応させ、同一pathを複数Nodeへ分割せず、
  複数fileを一Nodeへまとめず、function、concept、架空subsystem、PR全体をNodeへ混在させない。全Nodeは
  file-level anchorを持ち、labelはbasename重複時の必要なpathを含めfileを識別可能にする。descriptionは
  このPRの理解でそのfileが担う責務を短く述べ、全内容要約やdiff列挙にしない。実際に複数責務が混在するfileは
  美化せず簡潔に示し、必要なら通常Structureがfile内部の別rangeへ掘り下げる。file-map表現のために`kind`、
  新notation、新fieldを追加しない。
- file-map scopeは変更後softwareを理解するためPRへ接地させる。変更fileに限らず、必要な未変更caller、consumer、
  dependency、型・contract定義、state owner、wiring、設定、test、migration、documentも含められるが、changed-file
  listやrepository全体import graphへしない。test / config等とproduction codeの関係をpredicateで区別し、生成物、
  lockfile、反復的補助fileも内容を確認して判断する。主要変更領域を黙って落とさず、scopeと通常responseから
  inclusion、intentional exclusion、direct code readingへ残す範囲が分かるようにするが、完全な影響範囲を保証しない。
- file-map Edgeは`calls exported function`、`uses type contract`、`renders component`、`constructs dependency`、
  `loads configuration`、`registers callback`、`tests defined behavior`等の短く具体的なsource-verifiable predicateを
  持ち、その関係を確認できる具体的anchorを持つ。`related to`、`same PR`、`connects`は使わない。importだけから
  runtime call、state ownership、execution order、data flowを断定せず、type dependency、runtime dependency、
  registration、callback invocation、configuration、test verificationを区別する。間接dependencyを直接Edgeにせず、
  重要な中間fileを含めるかscope boundaryとして明示する。Nodeがfile-levelでもEdge evidenceをfile全体へ曖昧にしない。
- `originNodeId`はroleごとに意味を持つ。通常Structureでは対象behaviorを検証し始めるsource-establishedな
  entrypointを指し、HTTP routeに限らずpublic API、command handler、worker trigger、event subscriber、composition
  call、migration execution pointを含む。file-map Structureでは、この限定されたfile relationをsourceから確かめ
  始める実在fileを指し、全file共通のruntime entrypointとは主張しない。どちらもsubjectの中心物やrelationの多い
  hubを意味せず、`presentation.startNodeId`というauthorial attention startとも別である。同一subjectで
  roleに合うfactual startが移動した場合だけupdateで変更できる。
- 独立した変更領域を同じPRという理由の架空Node / Edgeでconnectedにしない。意味のある共有contract / dependencyが
  あれば一つのmapに含め、不自然に隠さない。factual relationがない場合はcomposerが複数file-map Structureへ分け、
  producerは一 invocation一Structureを維持する。大きいmapはpresentation / backboneを使えるが、画面へ
  収めるためにrelation、重要fact、file粒度を歪めず、必要なら意味のある範囲で分割する。
- 全Structure anchorは既存の単一`sourceOid` coordinateを維持し、通常は変更後snapshotを説明する。before / afterの
  比較元を調査しても異なるsnapshotのanchorを混在させない。削除fileをHEADに存在するようにanchorせず、renameは
  選択した`sourceOid`に実在するpathを使う。
- `presentation`はfactual graphと分離したauthorial semanticsで、v6 producerは`null`を含め必ず送る。
  non-nullの場合、`thesis`は1〜1000文字、`startNodeId`は最初に注意を向けるcurrent Node IDとする。
  `primaryBackbone: null`のexact start-only presentationも有効で、thesisとattention startだけを
  宣言し、spatial organizerは宣言しない。non-null backboneは1〜16件のuniqueなcurrent Edge IDを持ち、
  endpointから2〜12件のuniqueなcurrent Node IDを導出する。`startNodeId`はそのNode集合に含まれ、選択Edgeは
  factual direction、parallel multiplicity、self-loopを無視したsimple graphで一つに接続しなければならない。
  self-loopだけをconnectionとは扱わない。`edgeIds`のarray順はsemanticではなく、validation後のcurrent valueでは
  stable Edge ID順へnormalizeする。path、star、fan-out、convergence、reciprocal pair、小さなcycleを同じ
  connected backboneのshapeとして許容する。
- factual graph（`originNodeId`、Node、Edge、source）、authorial `presentation`、derived rendering、reviewer sessionを
  別layerとして扱う。`startNodeId`はfactual entrypointとは別のauthorial attention anchorである。
  `primaryBackbone`は、この説明で最初に掴む一つのcoherentなexact-relation subgraphを表す。Node array、route、
  runtime data flow、control flow、因果、project全体でのarchitectural importanceを主張せず、Edgeの`from` / `to`を
  書き換えない。canonical coordinate、backboneからのgraph distance、visual rank、route、label slot、semantic
  zoomはViewerのderived outputであってartifact fieldではない。focusとhop数はreviewer sessionであり、
  backbone membershipと一つのimportance scoreへ統合しない。`presentation: null`と
  start-only presentationは同じtopology-derived canonical geometryを選ぶが、後者はthesis、start cue、
  新しいsessionのfocus、export semanticsを持つ。旧`graph_json`にfieldがない保存値はread時に`null`へ
  normalizeする。migration 023は旧保存値の廃止metadataだけを取り除く。
- primary backboneの12 Node / 16 Edge上限は、50 Nodeまでの全graphと独立したsemanticな制約とする。
  backboneは最初に掴むconnected skeletonであり、全Node / Edgeをprimaryへ分類するものではない。上限を超える
  candidateは核心relationを選び直すか、behavior boundaryを狭める。transitionと
  ordered stopそのものが意味を持つ場合はWalkthroughを選ぶ。
- Node descriptionとEdge labelはproducer claimであり、source anchorはそのclaimを検証する根拠である。
  Edge labelは`from`をactor/source、`to`をtargetとして自然に読めるverb / verb phraseを使い、
  directionを読解順には使わない。配置を操作するためにinverse relationやactive/passive表現を選ばない。
- `kind`は既存producerとの互換性のため入力とcurrent valueに残すdeprecated fieldであり、viewerは表示せず、
  新しいproducerは省略する。`notation`は`plain | class | database | interface | component | external | concept`の
  controlledな任意表示で、未指定は`plain`とする。producerが明示し、viewerは`kind`やpathから推論せず、
  layoutにも使わない。comment、raw座標、focus、viewport、manual position、confidence、severityは持たない。
- SQLiteはstable identityと一つのcurrent graph値だけを保持する。updateは`expectedUpdatedAt`を条件にした
  atomicなwhole-value replacementで、node/edge単位patch、過去値、Structure revision、version selectorを
  持たない。deleteもpreviewで読んだ`updatedAt`がcurrent値と一致する場合だけ実行する。

viewerはStructureをPR / repository file / Walkthroughと同じfirst-class document tabとして扱う。Structure
folderには同じPRの複数Structureを並べる。開いた時点でcode tabを増やさず、人間がNodeまたはEdgeのsource
actionを選んだ時だけ、Node IDまたはEdge ID + anchor indexをstable locatorとしてcurrent Structureからanchorを
取得し、Structureの`sourceOid + path + line range`から最新`latestHeadOid`へ直接mappingする。
変更されていない一意なrangeまたはfile-level anchorは最新commitへ開き、mapping不能時はStructureのexact
`sourceOid`へ保守的にfallbackする。PR全体または最新commitを選択中なら、latest解決したfileは現在のglobal
比較範囲で表示する。historical rangeではlatestのexact全文、source fallbackではanchor commitを表示する。
Structureから開いたcode tabもsource-anchor共通contextとしてstable locator、最後に解決したanchor、解決結果、
anchor時点、解決時HEAD、fingerprint、利用可能な最新fileを保持する。fallbackはcode tab上で理由とanchorの
short SHA、最新file actionを表示する。HEADまたは同じstable claimのStructure anchor更新後は旧／新SHAと
再解決actionを表示し、再解決時はbackendがcurrent Structureからlocatorの現在anchorを取得する。locatorのNode
またはEdgeが削除された場合は、最後に解決したcodeを残して参照元claimの削除を説明し、解決不能な再解決actionを
表示しない。Edgeの複数anchorはEdge ID + current配列indexで識別し、same-claim updateではsurviving anchorの順序を
維持する。anchor単位のstable IDは持たない。再解決後もglobal commit rangeを変更しない。
`Cmd` / `Ctrl`+clickは右ペインへ開き、global commit range、表示mode、Structure focusを変更しない。

repository file headerは、file-level commentと同じeffective `sourceOid + path`に対するStructure逆引きactionを
comment actionの直前へ常設する。`Pull Request.md`、Walkthrough、Structureには表示しない。loading中と0件は
位置を保ったdisabled state、失敗は0件と区別したretry可能なerror stateとする。1件でも直接遷移せずpopoverを
開き、current PRのStructure一覧順でtitle、focus先Node label、同じStructure内の追加一致数を表示する。
popoverは通常のmenu keyboard操作、outside pointer、Escapeとtriggerへのfocus復帰を提供する。
逆引き結果はStructure一覧のID + `updatedAt` fingerprintが変わるまでfreshとして扱い、commentなど無関係な
change sequenceやtab復帰だけでは再取得しない。cached resultのbackground refresh中もpopoverとkeyboard focusを
維持し、結果消滅により自動で閉じる場合はmenu内のfocusをtriggerへ戻す。Structure一覧の初回load完了前は
逆引きqueryを開始せず、pollは一覧だけをinvalidateする。一覧から導出したfingerprint変更を逆引き更新の唯一の
triggerとし、同じStructure revisionで旧fingerprintと新fingerprintを二重取得しない。Structure削除成功時も
逆引きを直接invalidateせず、Structure一覧の更新後に新fingerprintで一度だけ取得する。navigation失敗時の明示retryは
この制約の対象外とする。

`GET /api/pull-requests/:id/structure-reference-index?sourceOid=<oid>`はtarget commit上の全effective fileを
一度に解決し、`{ ok: true, index: { sourceOid, entries: Array<{ path, references }> } }`を返す。viewerは
`pullRequestId + sourceOid + Structure ID/updatedAt fingerprint`をquery identityとし、file pathをidentityへ
含めず、左右paneと同じOID上のfile間で一つのindexを共有する。Structureが0件ならcommit存在確認、tree、diffを
実行せず空indexを返す。旧
`GET /api/pull-requests/:id/structure-references?sourceOid=<oid>&path=<path>`は互換用に残し、同じindex resolverから
指定pathだけを抽出する。current StructureのNode anchorだけを対象とし、Edge
anchor、label／description内のpathらしい文字列、heuristic relationは含めない。Node anchorの
`structure.sourceOid + anchor.path`からtarget commitへ、同じpathが存在すればそれを優先し、消えた場合だけ
既存のcopy-aware Git比較でrename／copy successorが一意な時に追従する。caseは保持し、候補が複数、target fileが
missing、line rangeだけがstaleの各場合は、それぞれ推測しない、matchしない、file-level matchを維持する。
永続reverse indexは持たない。一index requestではtarget commitのtreeを一度だけ取得してpath存在確認を本文読込なしで
行い、copy-aware Git比較も`structure.sourceOid + targetSourceOid`のcommit pairごとに一度だけ実行して
`oldPath -> unique successor` indexを共有する。Node数に比例して同じ`--find-copies-harder`を起動しない。

同じStructureの複数Nodeが一致した場合は1行へまとめ、originが一致すればorigin、そうでなければ全Edgeを
undirectedとしてoriginからhop数が最小のNodeを選ぶ。unreachableはreachableの後、同距離はstable Node ID順と
する。選択時は既に左右どちらかで開いている同じStructure tabを優先して再利用し、未openなら操作元paneへ開く。
document workspaceとreading historyを通すためsource file tabとscrollを保ち、Backでfileへ戻す。pane別Structure
sessionのNode位置、depth、zoom scaleを保ったone-shot requestとしてtarget Nodeをfocusし、Edge選択を解除して
既存`centerNode`で中央へ寄せる。全体fitやcomponent remountは行わない。target Nodeがcurrent-value更新で消えた
場合はoriginへfallbackせずnonfatal statusを表示し、逆引きqueryを再取得可能にする。one-shot requestは逆引きに
使ったStructure summaryの`updatedAt`も保持する。表示detailがそれより古ければ同じrevisionへ更新されるまでNode
不在を確定せず、同じrevisionで不在の場合だけ削除済みとする。detailの方が新しければ逆引きresultをstaleとして
再取得する。Structure一覧のfingerprintが実際に変わった場合だけ逆引きqueryをinvalidateする。

探索はHome、Back、focus、1-hop / 2-hop / All、pan、zoom、fit、focus center、node dragを提供する。
HomeはAllへ切り替えてauthorial orientationへ戻す。Backはfocus / depth / cameraを含むreading historyを戻す。
どちらもproducerが指定するnavigation pathではない。trackpadの通常wheelは
pan、pinchに相当するCtrl / Meta付きwheelはpointer位置を中心とするzoomとして扱い、pan / zoom感度は従来値の
2倍とする。overflowするNode上では、修飾キーなしの縦wheelをその方向へNode内scrollできる間だけNodeへ渡す。
横wheel、Ctrl / Meta付きwheel、Node内scrollの上端／下端から外向きのwheelはcanvasへ渡す。layoutはfactual graph、
optionalな`presentation`、stable IDを入力とするdeterministicなbehavior projectionとする。non-nullの
`presentation`では`startNodeId`をauthorial attention anchorとする。backboneからstart-rootedなconnected skeletonと
visual rankを導出する。長いbackboneは決定的に複数rowへ折り返し、全Node / Edgeとfactual directionを保持する。
backbone外のNodeは接続先の近くの非重複slotへ配置する。入力配列順はgeometryへ影響させない。
`presentation: null`とstart-only presentationは、topology、factualなEdge direction、`originNodeId` entrypointから
同じprojectionを導出する。originを含むtopology componentでは、canonical directional linksのstrongly connected componentsを求め、
directional weak componentごとにcondensation DAGをlongest-path layeringする。各SCCを連続したrank blockとして配置して
SCC間relationを必ずforwardにし、originを含むgroupはorigin Nodeのrankが0になるようshiftする。これによりacyclic
predecessorは負rank、successorは正rankになり、cycle内、つまり同一SCC内だけに不可避なnon-forward relationを残せる。
SCC内はfactual directionをforward waveで展開する。origin以外のSCCではcandidate anchorをinternal non-forward数、
originからのdirect incoming boundary、その他のinter-SCC incoming boundaryの左寄せ、outgoing boundaryの右寄せ、
ambiguous bridge attachment、width、directional spanの順に
評価する。そこまで同点のcandidateは、同じwidth内のlocal rank load profileと、origin marker、canonical directed
in/out degree、ambiguous adjacency degreeを初期色としてtopology component全体のincoming / outgoing / ambiguous neighbor
colorを反復した軽量なstructural profileで比較し、その後にだけstable Node IDを使う。
load profileはwidthが同じcandidate間のcanonicalizationに限り、columnを増やしてmaxRowsを下げるobjectiveにはしない。
undirected／reciprocal relationでorigin側と接続する別directional groupは、Nodeごとの無方向fallbackに崩さず
group全体をそのbridge endpointへoffsetする。bridge自体をdirectional signalにはしない。originを含まないdisconnected
topology componentのfallbackは変更しない。column内はbarycenter orderingを使う。
ordinalなstable Node IDはtopology上のqualityが同点の場合の最終tie-breakerだけに使う。このrankは処理順や推奨読解順の
producer claimではなく、viewerが
factualなoriginとrelation directionから導出するprojectionである。同一unordered pairにundirected relationまたは
両方向directed relationがあればdirectional signalから除外し、同方向parallelはpair-levelの1 link、self relationは
0 linkとする。label、kind、description、path、変更種別は位置決定へ使わず、Edge label sizeはNode geometry決定後の
placementだけに使う。stable IDは対称な配置を決定する最終tie-breakerに限る。non-nullの`presentation`は
このtopology projectionへauthorial semanticsを加え、backboneが存在する場合だけ別のcanonical
geometryを組み立てる入力である。backboneのvisual bandはstartからのundirected distance、
crossing reduction、stable IDの順で決定的に導出する。factual directionはarrowとして保ち、backbone rankやauthorial
reading directionへ変換しない。
producer指定のlayer / stage / 座標、focus、viewport、manual positionは受け取らない。

base mapはcurrent Structureだけから決定的に導出するcanonical full layoutで、新しいsessionと明示的なfull layout resetに
使う。full session layoutはそれを起点にした人間のreading stateであり、All中のNode dragと、spatial organizerが
変わらないwhole-value update後もretained Nodeの位置を維持する。削除後の空間を自動で詰めたり、selection変更で
reflowしたりしない。新規Nodeは
retained neighborの重心を起点に全方向の空き候補を調べ、既存のmental mapを壊さず発見できる位置へ置く。
1-hop / 2-hopはfull layoutのfilterではなく、明示された局所中心とundirected factual distanceから導出したlocal graphを、局所専用のcanonical/manual layoutへ配置する。非表示Node / Edgeはrouting、label衝突、bounds、spacingの入力に含めない。局所のNode集合の両端を持つ実Edgeはすべて含め、合成Edgeを追加しない。local layoutはfull layoutの左右・上下の向きと相対順序、中心周辺のmental mapを可能な限り維持しつつ、非表示要素の抜けた空白を詰める。local中のdrag / Resetはlocal layoutだけを変更し、full positionsとAll cameraは保存してAll復帰時に復元する。
Allから1-hop / 2-hopへ入る場合は選択中Nodeを局所中心とし、局所表示中の1-hop / 2-hop切り替えは現在の局所中心を維持して深さだけを変える。深さ変更では新しいvisible graphからautomatic local layoutを再導出し、以前の深さで自動配置されたNode座標を固定しない。Nodeの周辺表示またはdouble clickだけが局所中心を明示的に変更する。明示的な周辺表示のcamera frameは、Allではexact 1-hop、局所表示ではcurrent depthのvisible graph全体を対象にする。
layout遷移中にpointer操作を開始した場合、補間中のNode座標はdrag継続用の一時的なrender stateとしてだけ取得し、full / local session layoutへ書き戻さない。drag閾値を超えた場合だけ操作対象Nodeの位置をreviewer-owned座標として確定する。Nodeとlabelの座標補間中は、新しい確定route、arrow、label guideを隠し、補間完了に合わせて表示する。
Nodeのfull / local位置、selected Node、local center、depth、Graphのactive / All viewport、Guide disclosureは
paneとStructure IDの組でbrowser session内に保持し、tab往復・pane移動・current-value更新で存続IDの状態を保つ。
layout basisはprojection revision、backboneの有無、backboneがある場合のstartとnormalized endpoint adjacencyからなる。
backbone追加／削除／adjacency変更時はcanonical geometryへrebaseし、scaleとfocusの画面位置を保つ。
nullとstart-onlyは同じbasisを使い、thesis／startだけの編集、exact parallel Edgeの差し替え、prose変更ではmanual geometryを保つ。
focus、depth、選択EdgeとGuide disclosureは独立して維持する。履歴はworkspaceと同じbrowser reading historyを使う。
Fitのboundsはartifact revisionとgeometryが一致する場合だけ復元し、不一致ではstale boundsを破棄する。
Nodeを指すsemantic frameは存続IDをcurrent geometryへ再投影し、basisが一致するmanual viewportを維持する。
左右paneで同じStructureを
開いてもreading stateとDOM参照を共有しない。reload、別browser、CLI、SQLiteへ座標を持ち越さない。drag後は
canonical layoutへ戻せる。
新しいsessionはartifact-derivedなHome frameから始める。`presentation`がnon-nullならactive focus / highlightを
`startNodeId`に置き、そのNodeとexact factual 1-hop neighborのactual boundsをframeする。backbone membershipは
stableなvisual emphasisとして残すが、Homeのcamera extentを広げない。start-onlyはnullと同じtopology-derived geometryを使う。この初期値はcurrent artifactから導出するだけで、
durableまたはremote-controlledなreviewer stateではない。
`originNodeId`は別のfactual entrypoint markerとして残す。`presentation: null`なら従来どおり
`originNodeId`を初期focus / highlightとHome orientationのentrypointに使い、同じexact 1-hop boundsをframeする。どちらも一本道のstepperや
autoplayにはしない。
current-value更新でfocus Nodeが消えた場合は、
producerの新しい`originNodeId`へ移動せずfocusなしのAllへ戻す。人間は明示buttonまたはEscapeでfocusを解除できる。
`presentation: null`とstart-onlyの新しいsessionは全Node / Edgeを同じtopology base mapへ保持する。nullは
`originNodeId`、start-onlyは`startNodeId`をHomeのattention targetとし、そのNodeと1-hop Nodeのactual boundsを
padding付きでframeする。backboneを持つpresentationでも同じstart-centered 1-hop frameを使い、全backbone endpointをcamera targetへ追加しない。
scaleにはViewer共通のminimumと局所frame用maximumを適用し、全graphの大きさだけを理由に初期detailを読めないscaleへ
縮小しない。Edge route / label boundsは明示的なFit以外の初期Home boundsへ含めない。
Nodeのsingle click / pointer tap / keyboard activationはそのNodeをselected stateにし、highlightとdetailを更新するが、local center、depth、Node座標、route / label foundation、viewportのpan / zoom / fitを
一切変更しない。double click判定のためにsingle clickを遅延させず、timerや永続focus modeも導入しない。selected Nodeとlocal centerは独立したstate / visual cueである。
All中のNode double clickはselectionを保ったまま、clicked Nodeとexact factual 1-hop Nodeを読めるboundsへcameraをanimateするone-shot navigationとし、depthはAll、full layoutも不変とする。local中のdouble clickはselectionとlocal centerをclicked Nodeへ更新し、同じdepthのlocal graph / layoutを再導出して1-hopをframeする。Nodeにはこのdouble clickと同値のkeyboard / touch可能な明示actionを用意する。source actionはこのnavigationをbubbleさせない。
明示的に1-hop / 2-hopを選んだ時だけ、selected Node（なければsurviving local center / Home）を中心にlocal graphとlocal layoutを導出する。現在と同じdepthの再選択はno-opである。depth切替時は中心Nodeのscreen位置とzoomを保ち、double click / 明示local actionだけが1-hopをframeする。座標、route、label、leaderは一回のgeometry更新で一緒に切り替え、camera / layoutは200–300msの取り消し可能なtransitionを使うが、フレームごとにgeometryを再計算しない。reduced motionでは直ちに最終状態へ移り、連続操作は最新のintentを勝たせる。
局所へ絞る時もcomplete extentへ戻るminimap / All / Fit、visible / total件数、
start-centeredなHome、Backを常時回収可能にし、
隠れたNode / Edgeをartifactに存在しないよう見せない。HomeはAllへ切り替え、Back / Forwardは直前のreading destinationを復元する。

non-self Edgeのvisible routeはexactなsource / target Nodeのvisible boundary portへ接続する。clearanceはNode内部への
侵入を避けるためだけに使い、endpointとの対応が曖昧になるvisible gapを残さない。directed Edgeはarrowheadを
Nodeの下へ隠さず、markerを含むvisible routeの先端をtarget portへ接続する。Allでは全Node box、localではvisible Node boxだけを入力にしたdeterministic
route modelで非endpoint Nodeを避ける。distinctなvisible relationのrouteが実質的な区間で同一またはほぼ同一の
corridorを共有する場合はstable IDでlaneを分け、その区間を個別に追跡できるようにする。parallel / reciprocal Edgeは
必ずこの対象に含む。endpoint直近だけ分岐して残りのpathを重ねることはlane分離とみなさない。self-loopは
stable loopを使う。backbone Edgeはreserved corridorを優先し、branch Edgeは必要に応じてgutterを使う。
Viewerとexportは同じroute geometry / label plannerを共有する。All / exportではfull graph、localではderived visible graphのEdgeのrouteとlabel slotをselection / hoverより先に解き、
共通labelはselection変更で移動させない。normal detailでは全表示対象labelを一つの配置問題として解き、各labelを
Node boxだけでなく他の全表示labelとも非重複にする。collision-freeなinline slotがなければassociation leader付きの
deterministicな退避位置を使い、重なりや省略へfallbackしない。配置候補は通常幅と全文折り返し幅を同じ有限集合で比較し、labelの実矩形から対応Edgeへの最短距離を優先する。中央に置けない場合はEdgeの長手方向へ移動する候補を先に評価し、法線方向の大きな退避は後にする。source actionの個数を表示矩形へ含める。複数source chooserはlabel本体の近接順位を逆転させず、最終Node / label / leaderに対して上下左右4方向を評価して衝突の最も少ない側へ開く。leaderは対応Edgeから短く横へ離れ、対応/他Edgeや他leaderとの長い共線・近接並走を回避する一方、一点交差だけは遠方退避より軽いcostとする。Node / labelを通過せず、他の表示中labelが開くsource chooserも可能な限り塞がない。有限候補が尽きてもlabelを落とさず安定fallbackを返し、`edgeDistance`、`leaderLength`、`maxParallelOverlap`、`crossingCount`、`usedCompactWidth`、`spacingPressure`、`fallbackReason`を診断として残す。reviewer-owned manual配置が障害物で閉路を作りsafeなguideを位相的に不可能にした場合だけ、labelを省略せず`emergency`として最小交差のdirect guideを表示する。automatic layoutだけは近接余白不足の診断から関係するx/y bandのNode spacingだけを調整し、最大2回までreroute / replaceできる。`emergency` pressureでは通常の遠距離診断より大きいが有限のband gapを使う。manual layoutは自動で動かさない。normal detailより低いsemantic zoomでだけlabelを
省略でき、その場合も明示inspect actionを残す。Edge labelを選ぶと対応する線と両端Nodeを強調する。
relation labelの右にNodeと同型のexact source actionを置く。anchorが1件なら直接開き、複数ならlabel付近の
compact chooserから全source evidenceを選べる。Relation上へsource file名は常時表示しない。
Nodeはsource file identityをclaim titleと別の行に置き、source actionを右上の先頭行へ分ける。Nodeは固定cardの
大きさを変えず、titleとdescriptionを省略しない。内容がcardを超える場合はNode内を縦scrollして全文を確認でき、
descriptionの本文領域はsource actionの下も含めて右端まで使う。Node内scrollはlayout座標、Edge route、session座標、
canvas zoomを変更しない。
Graph canvasはfocus名、可視／全体件数、zoom率とminimapを常時提示する。minimapはcomplete canonical extent、backbone、
current viewport、focusを示し、局所lensから全体へのorientationを保つ。non-nullの`presentation`では
headerとbodyの間に一つのcompact Guideを置き、authorial startと個別にdiscloseできるthesisだけを示す。閉じたGuideは
一つのcompact rowだけを占め、disclosureはsession stateである。全primary backbone Edgeをheaderへ
重複列挙せず、Graph上のexact relation styleと必要ならcompactな凡例／件数で示す。start-onlyでもthesisとstart cueを
省略しない。primary backboneのexact Node / Edgeを
focus proximityとは別の色、線、markerで強調し、minimapにもbackboneとauthorial startを示す。focusから2-hop以上の
Nodeはbackbone membershipにかかわらず同じ距離opacityを使い、Edge / labelは両endpointの遠い側のhop層へ従う。
backboneは距離によるdetail hierarchyを打ち消さず、固有の線／markerとminimapで識別可能に保つ。activeなexact
Relation selectionはreviewerが明示した現在のtargetなのでhop表示より優先できるが、artifact由来の
backbone membershipだけでfocusから遠い要素のopacityやsemantic-zoom detailを復元しない。
zoomはcardとRelation labelを一体として拡大縮小するが、読めないscaleではsecondary label / descriptionを
semantic zoomで省略できる。省略はvisible / total count、selection / focusによるinspect、Home / Allによって明示的に
回収できなければならない。広域の位置関係はminimapとHome、局所の読解はfocus / pan / zoom、complete graphはAllと
明示的なfitで使い分ける。
Structure固有のheaderはtitleとexact sourceを一つのcompact rowへ置き、scopeは同じrowから開くnon-modalな
popoverで確認できるようにする。表示操作はcanvas上のsingle-row overlayとし、狭いpaneでも複数行へwrapして
canvasの縦幅を奪わず、水平方向にscrollして全操作へ到達できるようにする。

Structure headerはdocument単位のExport actionを持ち、現在のpane sessionのfull Node座標（local座標ではない）と選択commit範囲に対応する
change presentationを使ってstandalone SVGまたは2倍基準のPNGを生成する。exportはfocus、depth、selected Edge、
view mode、viewport、navigation history、Guide disclosure、semantic-zoom omission、Node内scroll位置を無視し、全Node、全Edge、
全Edge labelを含む。boundsはNode、routed Edge、self-loop、
arrow marker、label association leader、全Edge labelを含めて自動trimし、toolbar、minimap、canvas status、source action、grid背景は含めない。
Nodeは画面と同じ固定寸法とnotationを維持し、source identity、title、descriptionを先頭から描画して収まらない
Node textだけをellipsisにする。対話ViewerとexportのEdge labelは同じroute / 配置処理と全文wrap policyを使い、
省略せず必要な高さへ衝突boxを広げる。Viewerは配置候補としてよりcompactなwrap幅も試せるが、文字列は切り捨てない。inline placementがないlabelは
association leader付きの退避位置を使い、Nodeにも他のlabelにも重ねない。SVGは`foreignObject`、外部asset、外部stylesheet、raw markupを使わず、producer由来文字列を
XML text / attributeとしてescapeする。directed Edgeのarrowheadはchange presentationごとのresolved colorを持つ
明示markerを参照し、context依存paintを要求しない。origin cueはnotation固有のshape境界内へ収める。
non-null presentationのexportはstart-onlyを含めthesisとSTARTを必ず含め、存在するbackboneのcompactな識別、
各backbone endpointのlandmarkを描く。
PNGは同じSVGからbrowser標準Canvas APIで派生し、最大dimensionとpixel
budgetに収まるscaleへ縮小する。安全な最低scaleを下回る場合は不完全なPNGを生成せず明示的に失敗する。
exportはbackend、DB、CLI protocol、Structure data modelを変更せず、実行後もreading stateを一切変更しない。

1-hop / 2-hopは明示操作で選べる。selected Nodeが有効ならそれを中心にし、未選択ならsurviving local center、
presentation start、originの順で有効な中心へfallbackする。有効な中心がない場合だけAllへ戻す。Allは全Nodeと全Edgeを表示する。relationを
stable IDや件数で自動的に隠さない。bounded graphを超えるsubjectはproducerが明示brief内でscopeを狭めるか、
requesterまたは上位composerへboundaryの再検討を返し、このproducer requestから別Artifactを自律的に増やさない。
別のoriginから独立してtriggerされるbehaviorへ到達した時点も現在Structureの停止境界とし、必要なら隣接behaviorを
callerへ報告するが、静的なsubsystem inventoryへ拡張しない。選択commit範囲に対する変更file presentationは
badge / borderだけへ反映し、source identityとlayoutへ影響させない。

publish / update / deleteはpassiveでbrowserを開かずnavigationを変更しない。publishは一つのlogical operationに
保持する`idempotencyKey`を必須とし、同じcanonical payloadの再送は元のstable URIを返す。別payloadへのkey再利用と
個別削除済みresultの再生成は拒否する。`pr reset`は対象PRのStructure publication recordも削除し、同じkeyによる
新しいpublicationを許可する。`structure list`はPRごとのstable URIを含むsummaryを返す。viewerはpollで
listとcurrent valueを更新し、stable IDでsession空間をreconcileする。open viewerには更新を明示しながら
閲覧状態を維持する。削除は対象StructureとNode / Edge / anchor件数を確認
したhuman action、または同じpreviewを読んだAgentへの明示authorization後だけ実行する。retained commit refは
共有され得るため個別deleteでは外さず、PR resetをcleanup boundaryとする。

## 6. コメントモデル

コメント対象:

1. PR全体
2. 最新Pull Request.md全体
3. 最新Pull Request.md行範囲
4. exact commitのコードファイル全体
5. exact commitのコード行範囲
6. diffのold/newいずれかのexact document
7. stable IDを持つWalkthrough全体またはMarkdown source行範囲
8. GitHub PR Artifact全体、またはPR本文の添付ファイル全体

```typescript
type CommentTarget =
  | { kind: "pull-request" }
  | {
      kind: "github-artifact";
      artifactId: string;
      artifactName: string;
      sourceDocumentHash: string;
    }
  | {
      kind: "walkthrough";
      walkthroughId: string;
      walkthroughTitle: string;
      sourceDocumentHash: string | null;
      quotedText: string | null;
      startLine: number | null;
      endLine: number | null;
    }
  | {
      kind: "document";
      documentKind: "pull-request-markdown";
      sourceDocumentHash: string;
      quotedText: string | null;
      startLine: number | null;
      endLine: number | null;
    }
  | {
      kind: "document";
      documentKind: "repository-file";
      sourceOid: string;
      path: string;
      startLine: number | null;
      endLine: number | null;
    };
```

`comments.created_head_oid`は作成時のlatest PR headを記録する。repository targetの正本は
target自身の`source_oid`である。

GitHub Artifactの識別子はPR内のレポート番号 `pr-<number>` または添付URLのSHA-256 `file-<hash>` とする。
本文・形式・関連commitのhash（本文添付ではURLのhash）を作成時のtransaction内で照合する。
名称はserverが保存し、対象の削除やhash不一致時はスレッドを保持してOutdatedとする。
添付コメントの配置判定ではPR本文の解析結果を同じリクエスト内で共有する。
コメント送信後は送信した下書きだけを破棄し、送信中の編集は保持する。
過去のレポートを複製せず、GitHubへのコメント送信は行わない。

Walkthrough targetの正本はstable Walkthrough IDであり、文書全体またはMarkdown sourceのinclusive line
rangeを持つ。render treeのsource positionは選択をsource rangeへ変換する入力にだけ使い、DOM path、layout、
生成SVG要素は保存しない。行targetは作成時の本文hashとexact quoted textを保持するが、Walkthroughのfull
revisionは保存しない。削除時はそのstable IDを持つ全commentとpostも確認件数に含めて削除する。

### 6.1 PR本文コメント

full revisionは保存しない。コメント作成時にserviceが現在の`Pull Request.md`から次を計算する。

- SHA-256 document hash
- 行選択なら選択範囲のexact text
- file-levelなら`quoted_text = NULL`

表示時:

1. hashがcurrent documentと一致すれば元行番号を使う。
2. file-level commentはcurrent `Pull Request.md`へ表示する。
3. 行commentでhashが違う場合、quoted linesがcurrent文書へ一度だけ出現すればそこへ移す。
4. 見つからない、複数ある、legacy commentにquoteがない場合はOutdated。

### 6.2 Walkthrough comment mapping

1. 文書全体commentはcurrent Walkthroughへ表示し、Outdatedにならない。
2. 行commentのhashがcurrent本文と一致すれば元行番号を使う。
3. hashが違う場合、quoted linesがcurrent本文へ一度だけ出現すればその連続rangeへ移す。
4. 見つからない、複数ある、quoteがない場合はOutdatedとしてsidebarへ残し、作成時のquoteを表示する。
5. Mermaidへのcommentは元のfenced code block全体を同じ規則で配置する。生成SVG nodeはanchorにしない。

### 6.3 Code comment mapping

1. source/destination OIDとpathが同じなら元位置。
2. Git diffからrename/deleteを判定する。
3. source/destination本文をline diffする。
4. 対象行が変更されず、一意かつ連続して対応する場合だけinline表示する。
5. それ以外はOutdatedとしてsidebarに残し、exact sourceを開ける。

PR全体commentとWalkthrough全体commentはOutdatedにならない。

### 6.4 Reply

投稿は64 KiB以下のUTF-8 GFM Markdown sourceで、rootとreplyを編集できる。既存のplain textも同じsource
としてrenderし、soft line breakは表示上の改行へ変換する。raw HTMLはallowlistでsanitizeし、scriptを
実行しない。table、task list、code block、repository内link、repository相対画像、表示専用Mermaidを
扱う。comment本文へsource mappingやMermaid node bindingは持たせないが、post単位でtypedな
`rvw-ref:<referenceId>`を持てる。外部linkだけを
browserの別tabで開き、外部画像は取得しない。

comment code referenceはWalkthroughと同じ`CodeReference` schema、ID/path/line/document検証、inline
buttonを再利用する。各postは一つの`related_commit_oid`と0〜200件のreferenceを所有し、referenceが
ある場合は関連commitを必須とする。全宣言はそのpost本文のMarkdown linkから使われ、全linkは宣言済み
IDへ一致しなければならない。referenceはthread内で継承せず、Mermaid bindingにも使わない。通常clickは
globalな`selectedOid`へ安全に配置できれば現在の比較documentを左paneへ、modifier clickは右paneへ開く。
配置できなければrelated commitのexact sourceへfallbackし、いずれもglobalなcommit範囲を変えない。
作成・reply・edit成功前に関連commitをimmutable refで保持する。
同梱Skillは、finding、調査結果、実装内容、test結果について具体的なcode上のclaimを投稿するとき、
reviewerがexact evidenceを開く価値があればtyped referenceを既定で付ける。comment target自身が同じ
exact sourceを既に開ける場合は、別のlabel付きrangeにnavigation価値がない限り重複させない。code evidenceが
ない、未commit、terminal error、またはtargetの重複にしかならない場合はreferenceを要求しない。

repository内linkと画像の基準commitは、postの`related_commit_oid`、repository targetの`source_oid`、
Walkthrough targetのcurrent `sourceOid`、`comments.created_head_oid`の順に選ぶ。repository targetでは
target fileのdirectory、それ以外ではrepository rootを相対pathの起点にする。通常clickは左pane、
`Cmd` / `Ctrl`+clickは操作元にかかわらず右paneへ開く。通常のrepository内linkはexact source全文、typedな
comment code referenceは前述のglobal配置またはexact source fallbackを使い、globalなcommit範囲や表示modeを
変更しない。replyは任意の`related_commit_oid`を持てる。
Agent batch syncのreplyは同期後のGitHub headへ自動的に関連付ける。
人間はviewerから、明示的に依頼された外部AgentはCLIから、同じtarget validationを通して新しいroot
commentを作成できる。Agent作成commentも通常の未解決threadであり、専用stateや自動resolveを持たない。
CLI作成は一回に一threadとし、batch生成やbrowser navigationを行わない。
resolved済みthreadにもreplyできるが、reply単独ではreopenしない。standalone replyとbatch syncの
replyはいずれも現在stateを維持し、resolve/reopenは明示的な別の状態変更とする。
viewerのthread reply draftはpage内memoryへ保持し、server change sequenceによるcomment再取得や
Markdown Preview再構築でthreadが再mountされても本文と入力focusを復元する。送信成功、thread削除、
review resetでは破棄し、page reloadを越えて永続化しない。同じdocumentを左右に開いた場合はpaneごとに
分離し、workspace変更でdocumentのpaneが変わった場合はdraftも移す。移動先の同じthreadにdraftがあれば
workspace変更を拒否する。新規comment draftも同じpane/document境界と移送規則に従う。
新しいroot postとreplyは同じtransactionでDB-wideな単調増加event sequenceへ記録する。既存postは
migration時にbackfillせず、編集、削除、resolve/reopenはeventを作らない。Agent自身のreplyも通常eventであり、
watch taskが返却post IDで抑止する。
watch taskはbatchをclaimし、対象threadの存在を確認した直後に通常replyとして`🔎 確認中です…`を一件
作成する。task-local DBはbatch内のcomment URIごとに冪等keyとstatus post IDを保持し、同じbatchのretryだけで
そのpostを再利用する。同じthreadへの後続replyを別batchで処理するときは新しいstatus postを作成し、過去の
回答を変更しない。調査または作業の完了、terminal failureでは現在のbatchの同じpost本文を一つの最終結果へ
編集し、新しい完了replyを追加しない。このstatus postは専用comment stateではなく通常postであり、threadの
unresolved/resolved状態を変えない。
誤投稿を取り消すため、reply postは個別に物理削除できる。root postの削除はcomment targetと
`rvw://comment/<uuid>`のanchorを含むthread全体の削除として扱い、返信があれば同じtransactionで
すべて削除する。確認画面は返信も削除されることを明示する。編集・削除はchange sequenceを更新する。

viewerのcomment create/reply/edit/delete/resolve/reopenは、HTTP成功responseにcanonicalなcurrent commentを
含める。clientはstableな`["comments", pullRequestId]` cacheへfunctional updaterで対象threadだけを置換・追加・
削除し、`updatedAt`降順へ再配置して無関係なthread objectのidentityを維持する。mutation開始時に同queryを
cancelし、query functionの`AbortSignal`をHTTP requestへ伝播する。初回GET前にmutationが成功した場合も
canonical threadをcacheへ作成する。canonical response反映後とmutation失敗時はcomments queryを非同期
invalidateし、完全なserver一覧をconsistency barrierとして取得する。mutation完了はcanonical responseとlocal
cache反映までであり、このGETを待たない。これによりinitial GET、外部更新、並行mutation、response逆転の
いずれも最終server snapshotへ収束する。client側でmutationとserver revisionの因果を推測するrevision creditは
持たない。pollも外部CLI更新を取り込むため継続し、mutation直後のconsistency GET後に同じrevision変化を観測した
change-sequence pollが追加のcomments再検証を行う場合がある。1 mutation = exactly 1 GETは性能契約にしない。

viewerのplacementは
`POST /api/pull-requests/:pullRequestId/comment-placements/resolve`へcomment ID列と最大4件のdestination
（document、commit、Walkthrough）を渡して一括解決する。comment IDはfirst-seen順に重複排除し、responseも同順、
missing IDは`missingCommentIds`へ明示する。viewerが保持するPR内comment全件を一requestへ渡せるものとし、
comment ID件数にUIより小さい固定上限を設けない。別PRのcommentは混在させない。destination自体が利用不能な場合と
予期しない内部errorはbatch全体を失敗させる。一方、保持refの外部削除などcomment固有のsource取得失敗は
そのcommentの`failures`へdestinationとserialized errorを返し、他commentのplacementを維持する。失敗を含む
placement cacheはquery key名にかかわらず同じ失敗batchとして扱う。再解決は各viewerのマウントではなく、そのPRの
comment集合が置き換わったときの一度と、明示refreshのときに行う。対象はそのPRに属する失敗cacheだけで、表示中でない
documentやWalkthroughのcacheも含む。失敗のないcacheは再実行しない。Walkthrough placementのquery keyはpull request IDを
含み、別PRの失敗cacheを巻き込まない。document viewerはnew/oldを
同じ一requestへ含め、repository paneにはrepository-file commentだけ、`Pull Request.md` paneには
pull-request-markdown commentだけを渡してpaneごとに最大1回とする。展開中sidebarは未解決／解決済みfilterと
独立した全non-PR comment集合に対して最大1回とし、sidebarを閉じている間は呼ばない。sidebarのplacement identityは
PR Markdown targetがある場合だけtitle/bodyから導出したcontent fingerprint、Walkthrough targetがある場合だけWalkthrough revision、GitHub Artifact targetがある場合だけその一覧のIDとhashを
含み、無関係なdomain更新ではbatchを再実行しない。Artifact一覧の初回取得中はその対象だけを保留し、
取得結果が0件の場合も配置判定する。document placementのquery identityがcomment追加／削除で変わる間は
同じcontent fingerprintの直前placement responseだけを保持し、current commentsに存在するIDだけをjoinする。
これにより既存annotationを再計算中も表示し、削除済みcommentは旧responseに残っていても表示しない。
`Pull Request.md`のdocument本文、search、placementは同じcontent fingerprintをquery identityとrequestのexpected tokenへ
含める。serverは実際に読んだtitle/bodyのfingerprintをresponseへ返し、不一致を`STALE_CONTENT`で拒否する。fingerprint変更時は
旧本文と旧placementをplaceholderへ使わず、response順序にかかわらず異なる本文epochを同時表示しない。
旧`GET /api/comments/:id/placement`は互換・parity oracleとしてsingle resolverを直接使い、元のerror semanticsを維持するがbrowserからは呼ばない。
resolverはrequest内でcommit availability、source/destination pairのchanged files、PR/OID/pathのdocumentを
Promiseごと共有し、最大4commentの固定並列度で処理する。cacheへPromiseを登録してからawaitし、同じGit処理の
同時missを重複起動しない。
item failureは成功cacheに含まれるため、affected threadに明示的な再試行を表示する。GitHub同期成功時も、そのPRの
failureを含むplacement queryだけをinvalidateする。別PRの失敗cacheは対象にしない。optimistic annotationはbatchが当該commentの成功、failure、missingを返した時点で終了し、
outdatedまたはfailureなら仮の行表示を残さない。

### 6.5 Comment navigationとコピー

- sidebarは未解決／解決済みを切り替え、各commentのOutdated状態、全post、常設reply欄を表示する。
- Comments stackを閉じてもfilter、選択状態、PR全体comment composerとdraftのDOM/stateは保持し、重いthread一覧と
  placement queryだけを停止する。再展開時は入力途中のPR全体commentをそのまま復元する。
- sidebarの各threadには常にcheckboxを置き、選択が一件以上ある場合だけ一括copy actionを表示する。
- Walkthrough commentの表示titleはcomment cache内の値ではなく、stable Walkthrough IDからcurrent
  Walkthrough summaryのtitleを導出する。titleだけの更新でもpoll後のsidebar表示をcurrent値へ揃える。
- Diff内のresolved threadは既定で一行に折りたたみ、展開すればpost、reply欄、reopen actionを表示する。
- 参照copy、post編集、削除は各postの`...` menuへ格納し、resolve/reopenはthread actionとする。
- comment targetはclick時にglobalな`selectedOid`へ安全に配置できれば現在の比較documentを開き、配置できない
  場合はexact source documentへfallbackする。force-push前のrepository sourceも保持refから開く。このnavigationは
  globalなreview scopeを変更しない。exact sourceへfallbackし、参照元commitが対象commitと異なる場合はshort SHAを表示する。
- 一件、表示中の一覧すべて、複数選択したcommentの`rvw://comment/<uuid>`をコピーできる。
- copy textはSkill利用を依頼する短い文とURIだけで構成し、comment本文や巨大promptを埋め込まない。
- どのcomment集合をいつcopyしたかは永続化しない。

## 7. Agent CLI protocol

AgentはSQLiteを直接読まず、必ずJSON CLIを使う。

```bash
rvw protocol --json
rvw pr refresh <PR_REF> --json
rvw pr sync --stdin --json [--repository <PATH>] [--allow-untracked]
rvw pr attach <PR_REF> --repository <PATH> --json
rvw walkthrough list <PR_REF> --json [--limit 50] [--offset 0]
rvw walkthrough get <WALKTHROUGH_URI> --json
rvw walkthrough publish --stdin --json
rvw walkthrough update <WALKTHROUGH_URI> --stdin --json
rvw walkthrough delete <WALKTHROUGH_URI> --json
rvw walkthrough delete <WALKTHROUGH_URI> --yes --json
rvw structure get <STRUCTURE_URI> --json
rvw structure list <PR_REF> --json
rvw structure publish --stdin --json
rvw structure update <STRUCTURE_URI> --stdin --json
rvw structure delete <STRUCTURE_URI> --json
rvw structure delete <STRUCTURE_URI> --yes --expected-updated-at <PREVIEW_UPDATED_AT> --json
rvw comment create --stdin --json
rvw comment list <PR_REF> --state unresolved --limit 50 --offset 0 --json
rvw comment watch [--after <CURSOR>] [--interval 10] --json-seq
rvw comment get <COMMENT_URI> --json
rvw comment get <COMMENT_URI> --include-pr-body --json
rvw comment get <COMMENT_URI> --live --json
rvw comment reply <COMMENT_URI> --stdin --json
rvw comment edit <COMMENT_URI> --post <POST_ID> --stdin --json
rvw comment resolve <COMMENT_URI> --json
rvw comment reopen <COMMENT_URI> --json
```

current protocol versionは8とし、最初のpublic compatibility contractはversion 1である。公開前に
使用した内部version番号は互換性保証の対象外とする。public release後は番号を再利用せず、breaking
changeのたびに単調増加させる。capabilityは次を含む。

```text
agent.transport
comment.create
comment.list
comment.watch
comment.watchOwnership
comment.changePermission
comment.read
comment.reply
comment.edit
comment.codeReferences
comment.githubArtifact
comment.resolve
comment.reopen
pullRequest.sync
pullRequest.list
pullRequest.archive
structure.list
structure.read
structure.presentation
structure.preview
structure.publish
structure.update
structure.delete
walkthrough.list
walkthrough.read
walkthrough.publish
walkthrough.update
walkthrough.delete
walkthrough.htmlPreview
```

### 7.1 comment create

Agentは、明示的にコメント作成を依頼されたreviewで見つけた指摘を、viewerと同じcomment threadとして
登録できる。

```bash
rvw comment create --stdin --json
```

stdinのrepository line comment例:

```json
{
  "pullRequest": "https://github.com/owner/repo/pull/123",
  "target": {
    "kind": "document",
    "documentKind": "repository-file",
    "sourceOid": "0123456789abcdef0123456789abcdef01234567",
    "path": "src/request-handler.ts",
    "startLine": 18,
    "endLine": 24
  },
  "body": "この分岐では失敗結果が [呼び出し元](rvw-ref:caller) へ返りません。",
  "relatedCommitOid": "0123456789abcdef0123456789abcdef01234567",
  "references": [
    {
      "id": "caller",
      "label": "Request caller",
      "path": "src/request-caller.ts",
      "startLine": 30,
      "endLine": 38,
      "description": null
    }
  ],
  "authorLabel": "Agent name"
}
```

`pullRequest`は登録済みPRの完全URLまたは全登録PRで一意な番号とする。targetは通常のPR全体、最新
`Pull Request.md`全体／行範囲、exact commitのrepository file全体／行範囲、Walkthrough全体／行範囲、
GitHub Artifact全体（artifactIdとsourceDocumentHashを指定）を受け付ける。行を省略した入力は`null`へ正規化し、line pair、commit、path、文書availability、
Walkthrough所属、本文byte上限はviewer作成と同じapplication serviceで検証する。
任意の`references`は同じpostの`relatedCommitOid`を必須とし、Walkthroughと共通のschemaでcommit、
UTF-8 document、path、line range、Markdown linkとの完全一致を検証する。参照はpost単位でありthreadへ
共有しない。

成功時は未解決のcommentとroot post、`rvw://comment/<uuid>`を返す。作成は非冪等であり、送信後の結果が
不明な場合は`comment list`で重複を確認してから、未作成の場合だけ再実行する。作成はviewerを開かず、
tab、pane、scroll、commit selectionを変更しない。

### 7.2 pr sync

authorizedなpush後は、Agentが完了報告前にこのCLIで同期する。watcherではworkerが同期し、親taskは
同期成功とpush済みcommitの包含を確認した結果だけを最終成功status postへ反映する。viewerは既存のlocal change-sequence pollで
更新を検出し、latest選択はnew headへ追従、historical選択は維持する。browser再読込は不要。

stdin:

```json
{
  "pullRequest": "https://github.com/owner/repo/pull/123",
  "commentUpdates": [
    {
      "commentRef": "rvw://comment/uuid",
      "reply": "対応内容は [更新箇所](rvw-ref:result) で確認できます。",
      "resolve": false,
      "references": [
        {
          "id": "result",
          "label": "Updated implementation",
          "path": "src/request-handler.ts",
          "startLine": 18,
          "endLine": 24,
          "description": null
        }
      ]
    }
  ]
}
```

前提:

- `commentUpdates`は省略可能で、PR同期だけにも使う
- authorizedな修正、test、commit、push、必要なPR本文更新が完了済み
- 選択したlocal worktreeに未commitのtracked変更がない
- 未追跡fileがある場合は内容を確認して`--allow-untracked`を明示する
- local branchがPR head branchの場合、local固有commitを持たない。GitHub headより単にbehind、または
  force-push前の最終同期済みGitHub history上なら許可する

既定は保存済み`localRepositoryPath`を使う。`--repository <PATH>`は同じGit common directoryのcleanな
worktreeを明示する。dirty errorは判定したpathとstatus entry一覧を返す。同期はGitHub PR headを内部refへ
fetchするが、behindなworktreeのcheckoutやbranch refは変更しない。

処理:

1. GitHub状態取得
2. object取得、comparison base計算
3. immutable head ref作成・検証
4. SQLite transactionでlatest PR cache、reply、resolve、change sequence更新
5. reply referenceをcurrent GitHub headで検証し、replyの`related_commit_oid`へそのheadを設定

`comment create`は非冪等である。`pr sync`と`comment reply`のreplyは任意のidempotency keyを受け、
同じcaller payloadのretryは元のpostを返す。syncが内部で関連付けるGitHub head OIDはcaller payload
fingerprintへ含めない。keyのreuseは拒否し、元postが削除済みなら再作成せず明示errorにする。

push後のSkill完了条件は、同期成功に加え、記録したpush済みOIDが返却headの祖先（同一を含む）であることとする。
同一repositoryで`git merge-base --is-ancestor <pushedOid> <headOid>`の終了値0を確認する。別名branchや
detached worktreeも例外とせず、旧head・別系統のhead（終了値1）、object不足等の実行errorは未完了とする。
push後の完了返信・resolveはcomment updateなしの同期と照合の後にexact commit固定のreply/editで行い、
未照合headへ成功返信を付ける可能性があるbatch syncでは行わない。一時的な失敗・反映遅延はworker実行あたり
最大3回（2秒、5秒待機）まで同期だけをretryし、失敗が続けば未完了を返す。metadataだけの同期には包含確認を要求しない。

### 7.3 comment watch

`rvw comment watch --json-seq`は保存済み全PRの新規root commentとreplyをRFC 7464 JSON text
sequenceとして出力する。cursor省略時は現在の最新event位置へanchorし、起動前の既存未解決commentを
処理しない。最初の`ready` frameがdatabase-scoped opaque cursorを返し、その後の`comment-posted` frameは
各event直後のcursor、sequence、post ID、comment URI、PR URL、削除済みかを返す。eventはhistorical factを
表す最小triggerでありactionable workそのものではない。Agentはacknowledgement直前に必ず`comment get`で
current threadを読み直し、resolvedまたは削除済みならoperation単位でdurableにskipする。

`--after`は同じdatabaseのcursorから再生し、別database、最新sequenceより先、破損、未知versionのcursorを拒否する。poll間隔は
既定10秒、1〜300秒とする。SIGINT / SIGTERMはpoll待ちを直ちに終え、`stopped` frameを書いてからlistenerを外す。
poll待ちは停止用`AbortSignal`へlistenerを一つ付け、timerかabortで待ちが終わった時点で外す。長時間watchはintervalごとにstop reactionを保持しない。
その終了処理中の追加signalも`stopped` frameを省略しない。event rowはcomment/post削除と独立して保持し、削除後の再生は`deleted: true`
として返す。汎用event APIでは複数consumerが別cursorで同じlogを読める。cursorはevent-stream position
だけを表し、logical watcher authorityを含めない。

cursor、pending queue、retry、authorization、Agentが作成したpost IDは外部Agent taskがrepository外へ
保持する。同梱Skillのstate scriptはtask専用SQLiteを使い、event enqueueとcursor更新、batch lease、retry、
batch内のcomment URIごとのstatus post mapping、自己post抑制をtransaction化する。batch claim直後にthreadを
確認して冪等なack replyを即時作成する。最初のauto-ack claimはack投稿より前に、表示用Agent名または
意図的な無名をtaskのimmutable metaへ固定する。再開時は同じ値だけを使い、異なる指定はrvw commentのread/write前に
拒否する。同じbatchのretryでstatus postがあればそのpostをack本文へ戻すが、
後続replyの新しいbatchは新しいpostを作る。完了時は現在のbatchのpostを最終結果へ編集する。同梱preflightは
protocol、capability、transport、Nodeを一括検査し、watch driverは
stateのcursorを自動解決してRFC 7464 frameをatomicにingestする。driverのauto-ack modeは新規batchを
LLM往復なしにclaim、thread再読込、ack投稿まで進め、leaseとthread contextを一行JSONで通知する。
親taskは起動前にsubagent slot数を予約する。`max-in-flight`は8を目標とし、runtimeが8枠を保証できれば8、
それ未満なら保証できる最大の正数、複数枠を保証できなければ1を指定し、予約数を超えない。driverはlimit
未満だけauto-ackし、task stateを短周期で再確認する。投稿・返信ごとの`allowChanges`（既定false）で
`investigate`と`change`のlaneに分ける。これは変更の許可であり、変更指示ではない。具体的な行動は本文の依頼から
判断し、チェック済みでも回答だけで満たせる依頼には変更しない。uncheckedな投稿でもrvw内のWalkthrough・Structure・同梱アセットの作成と更新は依頼に応じて許可する。
コード、commit、push、GitHub・PR情報の変更には引き続き対象投稿の`allowChanges: true`が必要で、成果物の削除は別途明示許可を要する。
Artifact用の一時ファイルはレビュー対象リポジトリ外に作成する。rootの許可を返信へ継承しない。UIでは新規投稿・返信の送信前だけ許可を設定でき、投稿後と編集時にはチェックを表示しない。本文編集は送信時の許可を保持する。Agent CLIは
許可を付与できない。permission変更は同じpost IDの新規event（kind=`permission-changed`）として記録する。
オンは本文の再評価をqueueし、オフは未着手のコード・GitHub変更を止める。各write phase直前に対象postを再取得し、取り消し後の
コード・GitHub変更を止める。依頼に応じたrvw内のArtifact作成・更新は継続できる。完了済み変更は自動で巻き戻さない。comment stateは引き続きunresolved/resolvedだけとする。
調査は同一PRのchange leaseを待たず、immutable commitを読み別workerへ渡す。2枠以上なら調査用に1枠を確保する。
1枠のruntimeでは並行調査できないことを明示する。changeはPRごとに1 active leaseとし、後続依頼を同じPR担当へ
lease境界で渡す。専用worktreeをPRごとに使い、別PRは並行できる。shared writer keyはhead repository + encoded
head branchとし、同じbranchを共有するPRは直列化する。公開CLIの`reserve-write`はdatabaseと同じkeyを受け、repository名だけを小文字化し、branchの大文字小文字とpercent-encodingは同じ正規形にする。branchのpercent-encodingが不正なkeyはclaimとcomment readの前に拒否する。旧repository単位のreservationとも競合させる。
watchの`reserve-write`は既定の`--purpose code`ではchange laneと最新の投稿許可を検証する。
`--purpose artifact`はinvestigate laneからも利用でき、投稿の存在と未解決状態を検証して同じ共有branch予約を取得する。
Artifact予約によってコード変更権限は増えない。予約待ちの後は対象Artifactを再取得してから更新する。
retryable failureは`nextAttemptAt`到達後に、新しいwatch eventやreconnectを待たずauto-ackする。
state toolはpending集合のemptyからnon-emptyへの遷移を一行JSONで待機できる。task-private stateとは別に、
rvw databaseはlogical watch task IDと単調増加generationをshared authorityとして保持する。new taskの明示的
activationだけがprevious generationをsupersedeし、resumeは保存済みgenerationをverifyするだけで再取得しない。
activationは同じtask IDに冪等で、generation導入前のlegacy stateはfail closedとする。driverは起動、reconnect、
および各pending pumpの開始時にauthorityを検証する。その後に失われたauthorityはDB fenceが書き込みを拒否し、
auto-ackまたはwatch-stateは`domain: "authority"`としてdriverへ返す。driverはそれをstate verification failure
（exit 22）に分類する。
repository write reservationはrvw database側でactive task/generationの
検証とshared write key取得を同じSQLite transactionにまとめ、task-private DBの`write_key`はrecovery用mirrorとする。
旧generationが取得済みのreservationはactivationで削除せず、exact task/generation/leaseによるcomplete、fail、recover
まで新generationも同じwrite keyを取得できない。ack reply/editも同じSQLite transaction内でfenceと
unresolved状態を確認する。all-skipped batchはdispatch対象のacknowledged batchを出さない。rvwはAgentや
subagentを起動せず、task-private queue、lease、retry stateも保持しない。supersessionは新規claim、
acknowledgement、delegation、write reservationを停止するが、activation前にdelegate済みでwrite reservationも
取得済みのleaseに対するdistributed cancellationではない。そのworkはsafe boundaryまで進められる。
対象postの変更許可があり、live PR authorと起動時GitHub loginが一致し、live head repository、branch、
OIDとpush先が一致する場合だけコード/GitHubを変更できる。他人・不明なPRでも、依頼に応じたrvw内のArtifact作成・更新と調査・返信を扱う。
親taskはacknowledge済みleaseをbatchの大きさ、mode、変更有無にかかわらず同じscheduling turn内で一つの
subagentへ必ず委譲し、直接調査・実装しない。changeは同じPR担当を再利用し、investigateは独立workerへ渡す。subagentを速やかに起動できない場合はleaseをretryable
failureへ戻し、親taskが代行しない。subagent結果は、最終bodyに加えて`relatedCommitOid`、完全な
`references`配列、`pushStatus`を持つ。
code変更がない調査結果でも、具体的なcode上の結論を支える利用可能なPR commitとtyped referenceを返せる。
parentはthreadを再取得してbody、commit、referenceを検証し、同じstatus postの完全置換へすべて渡す。
fix-and-push後のreferenceは同期済みGitHub headへ固定する。referenceがない結果は空配列を明示し、以前の
retryやacknowledgementから宣言を引き継がない。
各outcomeはnullableな`pushedHeadOid`と`synchronizedHeadOid`も返す。前者は実際にpushしたOIDで、
同期失敗後も保持してretryのhandoffへ渡す。後者は包含確認済みの同期responseのheadで、成功時は
`relatedCommitOid`と同じ値、未push・同期または包含確認失敗ではnullとする。親taskも返信前にfreshな
comment getのrepositoryで両OIDの祖先関係を検証する。このread-onlyなGit metadata照合はresult validationに含み、
親によるsource調査や同期を許可するものではない。workerは同期・包含確認失敗を成功結果にせず、既存のlease
failure/retry手順へ進む。実装やpushを無条件に繰り返さない。

### 7.4 Walkthrough lifecycle

登録済みPRのURLまたは全登録PRで一意な番号から、保存済みWalkthroughを発見できる。

```bash
rvw walkthrough list <PR_REF> --json
rvw walkthrough list <PR_REF> --json --limit 50 --offset 0
rvw walkthrough get <LIST_RESULT_REF> --json
```

`list`はPRを自動登録・同期せず、GitHub、browser、Viewer navigation、code reference解決、Mermaid描画へ
アクセスしないlocal readである。不正、未登録、曖昧な指定は既存PR解決のerrorとし、0件成功へ変換しない。
有効なPRの0件と範囲外offsetは空配列を返す。対象PRの全Walkthroughをsource OIDの新旧にかかわらず
`created_at DESC, id DESC`で決定的に並べる。同名titleもIDで区別する。

成功responseは`{ ok: true, pullRequest, walkthroughs, page }`である。各summaryは`id`、既存の
get/update/deleteへそのまま渡せるcanonical `ref`、`title`、`sourceOid`、nullable `authorLabel`、
`createdAt`だけを持ち、本文、reference、diagram binding、code excerptを含めない。`limit`は既定50、
最大100、`offset`は既定0で、`page`は`offset`、`limit`、`returned`、`total`、`hasMore`、nullable
`nextOffset`を持つ。全件判断では`hasMore`の間`nextOffset`を辿る。listは固定snapshotでもmutation許可でもなく、
候補のsubject、範囲、current sourceは`get`で確認する。

既存Walkthroughはstable URIから現在内容と対象PRを取得できる。

```bash
rvw walkthrough get <WALKTHROUGH_URI> --json
```

#### Publish

Agentは実装・周辺code・architectureの説明を、人間が後から任意に検証できるartifactとして登録する。

```bash
rvw walkthrough publish --stdin --json
```

stdinの最小例:

```json
{
  "pullRequest": "https://github.com/owner/repo/pull/123",
  "sourceOid": "0123456789abcdef0123456789abcdef01234567",
  "title": "Request flow",
  "body": "Start at [the handler](rvw-ref:handler), then inspect the [composition root](rvw-ref:composition).",
  "authorLabel": "Agent name",
  "diagramBindings": { "Handler": "handler" },
  "references": [
    {
      "id": "handler",
      "label": "RequestHandler.execute",
      "path": "src/request-handler.ts",
      "startLine": 10,
      "endLine": 24,
      "description": "Application orchestration boundary"
    },
    {
      "id": "composition",
      "label": "Application composition root",
      "path": "src/application.ts",
      "description": "File-wide dependency wiring"
    }
  ]
}
```

`pullRequest`と`sourceOid`、title、body、1件以上のreferenceは必須である。CLIはcommit、path、
任意のline range、Markdown reference、実在する対応済みMermaid node-like elementへのdiagram bindingを検証し、本文linkまたはdiagram bindingから
一度も参照されないreferenceを拒否してから、一つのSQLite transactionで保存してchange sequenceを
更新する。成功responseは`rvw://walkthrough/<uuid>`を含むWalkthrough全体を返す。
このcommandはbrowserを開かず、どのviewerのnavigationも変更しない。

#### Update

```bash
rvw walkthrough update <WALKTHROUGH_URI> --stdin --json
```

stdinはpublish inputから`pullRequest`を除いた完全置換objectであり、`sourceOid`、title、body、全referenceを
必須とする。`diagramBindings`省略時は空、`authorLabel`省略時だけ既存値を保つ。publishと同じ検証後、
同じWalkthrough IDとURI、`createdAt`を保って現在値を一つのSQLite transactionで置き換え、change
sequenceを更新する。過去値は保存しない。既存の文書全体commentは同じIDへ残る。publishとupdateは
passiveであり、browserを開かずnavigationも変更しない。

#### Delete

```bash
rvw walkthrough delete <WALKTHROUGH_URI> --json
rvw walkthrough delete <WALKTHROUGH_URI> --yes --json
```

`--yes`なしは`WALKTHROUGH_DELETE_CONFIRMATION_REQUIRED`と対象Walkthrough、reference、comment、postの
削除件数を返してexit 2とする。明示authorization後の`--yes`だけがWalkthrough、reference、対象comment、
postを一つのSQLite transactionで物理削除し、change sequenceを更新する。この削除はretained commit refを
削除しない。

### 7.5 Structure lifecycle

```bash
rvw structure get <STRUCTURE_URI> --json
rvw structure list <PR_REF> --json
rvw structure preview --stdin --json
rvw structure publish --stdin --json
rvw structure update <STRUCTURE_URI> --stdin --json
rvw structure delete <STRUCTURE_URI> --json
rvw structure delete <STRUCTURE_URI> --yes --expected-updated-at <PREVIEW_UPDATED_AT> --json
```

preview inputはDB、repository runtime、Agent socketを初期化せず、publish/updateと同じ`sourceOid`、`title`、
`scope`、`originNodeId`、required nullableな`presentation`、全`nodes`、全`edges`をpure validationへ通し、presentationに依存しないneutral topology diagnosticの
`columnCount`、`rowsPerColumn`、`maxRows`、pair-level directional link数、non-forward数とratio、origin outgoing数、
canonical authoring warningsを返す。publish inputは`idempotencyKey`、`pullRequest`、`sourceOid`、`title`、`scope`、requiredな`originNodeId`、
required nullableな`presentation`、全`nodes`、全`edges`を持つ。同じkeyとcanonical payloadの再送は元のStructureを返し、別payloadとのkey conflictと
削除済みresultを明示errorにする。`list`はPR selectorからstable `ref`を含むsummaryを返す。updateは
`expectedUpdatedAt`と`pullRequest`を除く同じcurrent値の完全置換である。CLIとAgent socketは同じschemaと
application validationを使用し、commit availability、PR ownership、UTF-8 document、line pair、ID、endpoint、
`originNodeId`、anchor総数、count、byte上限に加え、presentationの文字数、current Node参照、backbone Edgeのunique性と
stable normalization、derived Node数、start membership、weak connectivityを検証する。
start-only presentationはbackboneがなくても受理する。publish成功は新しいstable `rvw://structure/<uuid>`、update成功は同じID / URI /
`createdAt`と新しい`updatedAt`を返す。publish/update成功responseはexact persisted graphから導出したwarningsを
additive optional fieldとして返し、warningは保存せず成功扱いを変えない。updateはcurrent `updatedAt`がexpected値と一致する時だけ保存し、不一致は
409の`STRUCTURE_CONFLICT`を返す。どちらもretained commit refを確保してから一つのSQLite transactionで保存し、
失敗時はref作成をrollbackする。過去graphは保存しないが、削除済みNode / Edge IDのtombstoneは保持して
stable identityの再利用を拒否する。

`get`はcurrent Structureと対象PR identity、local repository pathを返し、旧保存値を含め`presentation`を必ず
`null`またはobjectで返す。`--yes`なしのdeleteは
`STRUCTURE_DELETE_CONFIRMATION_REQUIRED`、current Structure、Node / Edge / anchor件数を返してexit 2とする。
confirmed deleteはpreviewの`updatedAt`を必須とし、current値が変わっていない場合だけ物理削除する。全commandは
passiveでviewerを操作しない。

### 7.6 JSON transport contract

- machine consumerは`--json`または`--stdin --json`を必須とし、stdoutへJSON valueを一つだけ返す。
- 長時間の`comment watch`だけは`--json-seq`を必須とし、stdoutへRFC 7464 frameを複数返す。
- progressとdiagnosticはstderrへ出し、errorは`code`、`message`、`suggestions`を持つ。
- stdinは40 MiB以下の単一JSON objectとし、EOFを受けてからparseする。改行だけでは入力を終了しない。
  JSONとして解析できないstdinは`INVALID_INPUT`とし、`details.parse`に構文エラーを残す。schema不一致とは別の失敗である。
  process callerはJSON送信後にstdinをcloseし、shell callerはpipe、quoted heredoc、input redirectionの
  いずれかを使って対話PTYでのEOF待ちを避ける。Agent socket frameはこの入力とprotocol envelopeを
  収める固定上限を持つ。
- comment本文とreplyはUTF-8 GFM Markdown sourceで64 KiB以下とする。comment postとWalkthroughの
  referenceはそれぞれ最大200件とする。
- `walkthrough list`は登録済みPRをURLまたは一意な番号で解決し、既定50、最大100のoffset paginationで
  lightweight summaryとcanonical URIを返す。body、reference、diagram bindingは読み込まず返さない。
- `walkthrough get`はcurrent WalkthroughとPR identity、local repository pathを返す。
- `structure get`はcurrent StructureとPR identity、local repository pathを返す。
- `comment list`は登録済みPRをURLまたは番号で受け、`unresolved`を既定に`resolved` / `all`も選べる。
  `limit`は既定50、最大100、`offset`は既定0とし、`total`、`hasMore`、`nextOffset`を返す。
  各threadはURI、state、target要約、post件数、root postの先頭512 bytes、latest headに対してserviceが
  導出したplacementだけを返し、PR本文は含めない。完全なtarget、全post、source excerptは
  `comment get`だけが返す。
- `comment get`はPR URL、repository path、最新title、base/head branchとOID、head repository owner/name、comparison base、comment
  target、posts、`createdHeadOid`、`latestHeadOid`、各postの`relatedCommitOid`、`references`、`lastModifiedBy`、latest headに対してserviceが
  導出したplacementを返す。既定ではPR本文を含めず、`--include-pr-body`指定時だけ最新の同期済み本文を
  `pullRequest.body`として返す。呼び出し側はOID比較でOutdatedを推測しない。
- `comment get --live`はGitHubの現在値をread-onlyで取得し、同期済みcacheを更新せず、`githubState`へ
  `liveCheckedAt`、`staleAgainstGitHub`、live metadataを返す。指定しない場合の値は`null`であり、GitHubを
  確認していないことを明示する。live metadataにはforkでもpush先を一意にできるhead repository
  owner/name、head branch、head OIDを含める。
- repository targetの`comment get`はexact source OID/pathとavailabilityに加え、line/rangeなら前後
  最大20行、file-levelなら先頭からのsource excerptを返す。excerptは最大200行、64 KiBとし、前後と
  byte上限による切り詰めを明示する。`availability`の値域は`available`（textとして取得可能。submoduleは
  OID text）、`binary`（NULを含むかUTF-8ではない）、`too-large`（1 MiB超）、`missing`（exact OIDにpathが
  存在しない）とする。`available`だけがexcerptを持ち、それ以外は`null`とする。Agentは必要な周辺contextを
  local repositoryのexact OIDから読む。
- standalone `comment reply`のstdinは`body`、任意の`authorLabel`、任意の
  `relatedCommitOid`、任意の`references`、任意の`idempotencyKey`を持つ。referenceがある場合は関連OIDを
  必須とし、対象PRで利用可能なcommitでなければならない。同じkeyと同じpayloadのretryは既存postを返し、
  異なる利用を拒否する。
- `comment edit`はcomment URIとpost IDを引数、stdinの`body`、任意の`relatedCommitOid`と`references`を
  入力としてpostを完全置換する。OID省略は現在値、reference省略は現在setを維持し、明示値は完全置換する。
  `null` OIDは関連を外し、非nullは対象PRで利用可能なcommitへ置き換える。同じ内容へのretryはpostを増やさない。
- `comment create`は登録済みPR、通常のcomment target、本文、任意の`authorLabel`、`relatedCommitOid`、
  `references`をstdinで受け、
  viewerと同じtarget validationから未解決threadを一件作成する。batch作成は行わない。
- comment postの`lastModifiedBy`は`human`、`agent`、既存行の`null`とする。viewer HTTPでの作成・返信・編集は
  `human`、Agent CLI / Agent socket / `pr sync`による作成・返信・編集は`agent`を保存する。これは公開protocolの書き込み経路情報であり、認証済みidentity、Agent専用comment state、caller入力にはしない。
- `pr sync`の`commentUpdates`は最大500件で、各要素は`commentRef`、`reply`、`resolve`と任意の
  `references`、`idempotencyKey`を持つ。referenceは同期したcurrent GitHub headへ固定する。
- breakingなprotocol schema変更ではprotocol versionを進める。additiveなcommandは同じversionへ新しい
  capabilityを追加する。いずれもCLI contract test、bundled Skill群、README、`docs/cli-protocol.md`を
  同じ変更で更新する。

## 8. SQLite

OS user data directoryに一つのDBを置く。`node:sqlite`、WAL、foreign keys、busy timeoutを使う。
既定DB directory/fileは新規作成時だけ`0700` / `0600`へchmodする。既存pathはstatでmodeとownerを検証し、
安全ならchmodしない。新規pathへのchmodが`EPERM`でもstat結果が安全なら継続し、安全でない場合だけpath、
実値、期待値を含む明示errorにする。`RVW_DATABASE_PATH`を設定したDBは呼び出し側管理として既存pathを
chmodしない。rvwが不足directory/fileを新規作成する場合はchmodではなく作成modeで`0700` / `0600`にし、
既存pathのmode/ownerと推奨値との差は`doctor --json`へwarningとして出す。

通常権限のviewer runtimeは`0700`のuser専用一時directory内へdatabase別Unix socket（`0600`）を
提供する。同じdatabase pathでは一つのruntime processだけを許し、別の`RVW_DATABASE_PATH`は独立した
runtimeを持てる。通常の`rvw`と`rvw open`はこのsocketの内部`viewer.open`操作でactive runtimeを発見し、
一覧またはrequested PRを同じHTTP originへ追加してURLを受け取る。`rvw stop`は同じsocketの内部
`runtime.stop`操作で現在のdatabaseのruntimeだけを停止する。これらの内部操作は公開Agent capabilityにしない。
内部socketは旧browser管理runtimeとの混在を拒否する。一覧targetでは`list: true`を送り、
responseの`pullRequestId`は`null`にする。PR targetでは従来どおりreferenceを解決する。
`viewer.open`はviewer leaseやstartup reservationを作らない。現在はGitHub Artifactを含むコメント対象に合わせて公開CLI protocol <!-- rvw-value:PROTOCOL_VERSION -->8<!-- /rvw-value -->、内部socket protocol <!-- rvw-value:AGENT_SOCKET_PROTOCOL_VERSION -->10<!-- /rvw-value -->を要求する。
成功したpingの`protocolVersion`が内部socket protocolと違う場合も、そのruntimeは使わず再起動を案内する。
Agent CLIはDBを直接開く前に
socketへ同じapplication service操作を依頼する。`RVW_AGENT_SOCKET_PATH`未指定時はrequest送信前の接続失敗
だけ従来のdirect CLIへfallbackできる。明示時はそのsocketを必須とし、接続失敗またはDB不一致を
`AGENT_SOCKET_UNAVAILABLE`として返してdirect DBを開かない。全socket requestは期待DB pathを含め、viewerの
DBと一致する場合だけdispatchする。接続成立後にrequestを送信した操作はtimeout、切断、不正responseでも
direct実行へfallbackせず、結果不明の明示errorを返す。破壊操作の確認はCLIだけでなくsocket dispatchでも
検証する。

`rvw agent ping/status --json`はsocket path、接続結果、OS接続error詳細、期待／接続先DB、owner PID、選択
transport、fallback理由をmachine-readableに返し、人向け出力にも同じ診断項目を表示する。同じsocket
pathのlisten前にatomicなowner lockを取得し、その所有権をRuntime / SQLite / HTTP serverの初期化より先に
確定する。競合に負けた`rvw open` workerはこれらを初期化せず、稼働中のownerの`viewer.open`へ委譲する。
ownerが停止中でsocket受付を終えている、または`viewer.open`が停止中を返した場合は、owner lock解放後に
ownership取得を再試行する。複数workerが再試行してもlockのwinnerだけがRuntimeを初期化する。
終了時はowner lockをRuntime全体の寿命まで保持し、Agent requestの受付停止、HTTP serverのdrain、
Runtime / SQLiteのclose、socket cleanup、owner lock解放の順に処理する。受付を止めた後もlockを解放するまでは
同じdatabaseの新しいRuntimeを作らない。
lockのowner PIDが生存中またはlockが安全に読めない間はtakeoverせず、owner終了後の起動またはstopだけがexact
inodeを確認してstale socketを除去する。owner lockは削除直前にinode・UUID token・観測したPIDを再照合する。
この確認とunlinkはatomicではなく、照合後に別processがpathを置換するTOCTOUを完全に排除するものではない。`doctor --json`はDBの
mode/ownerに加えてrollbackするwrite transactionとAgent疎通を実行・報告する。書き込み試験の失敗は、そのSQLite失敗を
probe errorの`details.database`に残す。

```sql
CREATE TABLE app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- change_sequence、revision_pull_requests、revision_pull_request_content、revision_comments、revision_walkthroughs、
-- revision_structures、revision_github_artifacts、global theme_preference、comment_watch_database_idを保持する。

`GET /api/meta/change-sequence`はglobal `changeSequence`を互換用に維持し、加えて
`revisions: { pullRequests, pullRequestContent, comments, walkthroughs, structures, githubArtifacts }`を返す。
新規の `githubArtifacts` は0から開始する。既存domainのmigration時は各revisionを
既存のglobal sequenceから初期化し、旧DBの初回pollを安全側に倒す。`pullRequests`は取得時刻を除く意味的なPR metadata、
`pullRequestContent`はtitle/bodyだけを所有する。同一GitHub responseの再同期や同じstatus/locationのwriteではどちらも
進めない。statusだけの変更は`pullRequests`だけを進め、PR Markdownと全文searchをinvalidateしない。
location変更もPR Markdownはinvalidateしないが、repository availabilityに依存する全文searchは下記の対象とする。
各logical write transactionはglobalを一度、実際に変更したdomainだけを一度進める。Walkthrough削除で紐づくcommentが
存在する場合とresetだけが複数domainを進める。冪等key付きcomment replyの再送や既にresolvedのcommentへの同じresolveは
実変更に数えず、`comments` revisionを進めない。viewerはdomain revisionを比較し、PR metadata、PR virtual
document/search、comments、Walkthrough、Structure/index、GitHub Artifact一覧をそれぞれ独立に更新する。global sequence変化だけを
理由に全queryをinvalidateしない。PR metadata、comments、Walkthrough、Structureのmutable queryは初回domain revision
snapshot取得後にだけenableする。stable keyのmutable queryでrevision変更を検出した場合は、data未取得の初回fetchも含めて
対象fetchをcancelしてからinvalidateし、旧requestの成功が新revisionの再取得を消さないようにする。
change-sequence pollはglobal sequenceと全domain revisionを1 SQL statementでsnapshot化する。
`Pull Request.md`本文、本文search、placementはcontent fingerprintをquery identityへ含めて新generationへ切り替える。
stable keyを使うcomments queryは
`comments GET → 外部write → 初回revision baseline`の順序で更新を取りこぼさない。snapshot前のwriteは初回GETへ入り、
snapshot後のwriteは次のpollが検出する。repository locationはGit object availabilityを変え得るため、
`pullRequests` refetch後に`localRepositoryPath`または`gitCommonDir`の実変更を検出した場合だけ、そのPRのtree、changed files、
repository document/diff/search、Structure reverse index、Mermaid peek、repository-file comment placementのin-flight fetchを
cancelしてから明示invalidateする。
statusなど他のPR metadata変更ではこのGit-backed invalidationを行わない。

CREATE TABLE pull_requests (
  id TEXT PRIMARY KEY,
  host TEXT NOT NULL,
  owner TEXT NOT NULL,
  repository TEXT NOT NULL,
  number INTEGER NOT NULL,
  github_url TEXT NOT NULL,
  latest_author_login TEXT,
  latest_head_repository_owner TEXT,
  latest_head_repository_name TEXT,
  local_repository_path TEXT NOT NULL,
  git_common_dir TEXT NOT NULL,
  latest_title TEXT NOT NULL,
  latest_body TEXT NOT NULL,
  latest_base_ref_name TEXT NOT NULL,
  latest_head_ref_name TEXT NOT NULL,
  latest_base_oid TEXT NOT NULL,
  latest_comparison_base_oid TEXT NOT NULL,
  latest_head_oid TEXT NOT NULL,
  github_created_at TEXT,
  github_updated_at TEXT NOT NULL,
  github_state TEXT CHECK(github_state IN ('OPEN', 'CLOSED', 'MERGED')),
  github_is_draft INTEGER CHECK(github_is_draft IN (0, 1)),
  archived_at TEXT,
  fetched_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(host, owner, repository, number)
);

GitHubのownerとrepositoryは大文字小文字を区別しない。`lower(owner)`と`lower(repository)`の
unique indexが同じPull Requestを一行に保つ。綴りだけが変わった同期は、その行と配下のcommentを
GitHubが返した最新の綴りへ更新する。

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  pull_request_id TEXT NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
  created_head_oid TEXT NOT NULL,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE comment_targets (
  comment_id TEXT PRIMARY KEY REFERENCES comments(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL,
  document_kind TEXT,
  source_oid TEXT,
  file_path TEXT,
  source_document_hash TEXT,
  quoted_text TEXT,
  walkthrough_id TEXT REFERENCES walkthroughs(id),
  artifact_id TEXT,
  artifact_name TEXT,
  start_line INTEGER,
  end_line INTEGER
);

CREATE TABLE comment_posts (
  id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  related_commit_oid TEXT,
  author_label TEXT,
  is_root INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE comment_post_references (
  post_id TEXT NOT NULL REFERENCES comment_posts(id) ON DELETE CASCADE,
  reference_id TEXT NOT NULL,
  label TEXT NOT NULL,
  file_path TEXT NOT NULL,
  start_line INTEGER,
  end_line INTEGER,
  description TEXT,
  sort_order INTEGER NOT NULL,
  CHECK((start_line IS NULL AND end_line IS NULL) OR
        (start_line IS NOT NULL AND end_line IS NOT NULL AND start_line > 0 AND end_line >= start_line)),
  PRIMARY KEY(post_id, reference_id)
);

CREATE TABLE comment_reply_idempotency (
  key_hash TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  post_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE comment_post_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id TEXT NOT NULL UNIQUE,
  comment_ref TEXT NOT NULL,
  pull_request_url TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE github_artifacts (
  pull_request_id TEXT NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  number INTEGER NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  body TEXT NOT NULL,
  hash TEXT NOT NULL,
  commit_oid TEXT,
  creator TEXT,
  updated_at TEXT,
  PRIMARY KEY (pull_request_id, id)
);

CREATE TABLE walkthroughs (
  id TEXT PRIMARY KEY,
  pull_request_id TEXT NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
  source_oid TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  author_label TEXT,
  diagram_bindings_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE walkthrough_references (
  walkthrough_id TEXT NOT NULL REFERENCES walkthroughs(id) ON DELETE CASCADE,
  reference_id TEXT NOT NULL,
  label TEXT NOT NULL,
  file_path TEXT NOT NULL,
  start_line INTEGER,
  end_line INTEGER,
  description TEXT,
  sort_order INTEGER NOT NULL,
  CHECK((start_line IS NULL AND end_line IS NULL) OR
        (start_line IS NOT NULL AND end_line IS NOT NULL AND start_line > 0 AND end_line >= start_line)),
  PRIMARY KEY(walkthrough_id, reference_id)
);

CREATE TABLE structures (
  id TEXT PRIMARY KEY,
  pull_request_id TEXT NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
  source_oid TEXT NOT NULL,
  title TEXT NOT NULL,
  scope TEXT NOT NULL,
  graph_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE structure_publish_idempotency (
  key_hash TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  structure_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE structure_retired_node_ids (
  structure_id TEXT NOT NULL REFERENCES structures(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  retired_at TEXT NOT NULL,
  PRIMARY KEY(structure_id, node_id)
);

CREATE TABLE structure_retired_edge_ids (
  structure_id TEXT NOT NULL REFERENCES structures(id) ON DELETE CASCADE,
  edge_id TEXT NOT NULL,
  retired_at TEXT NOT NULL,
  PRIMARY KEY(structure_id, edge_id)
);

```

commit table、review version table、PR revision tableは持たない。既存Phase 1 DBはmigrationで
version参照をcommit OIDへ移し、旧PR本文コメントはquoteが復元できない場合Outdatedとして残す。
既存の`refs/rvw/pr/<n>/version/...`は旧comment source objectを失わないようresetまで保持し、
以後の同期だけがcommit ref形式を使う。

## 9. Application / API

主なHTTP API:

```text
GET  /api/meta/change-sequence
GET  /api/pull-requests?offset=<offset>&limit=<limit>&hideClosedOrMerged=<bool>&hideArchived=<bool>
POST /api/pull-requests/refresh-statuses
GET  /api/pull-requests/:id
POST /api/pull-requests/open
POST /api/pull-requests/:id/refresh
POST /api/pull-requests/:id/reset
PATCH /api/pull-requests/:id/archive

GET /api/pull-requests/:id/commits
GET /api/pull-requests/:id/tree?oid=<oid>
GET /api/pull-requests/:id/definitions?sourceOid=<oid>&path=<path>&line=<line>&column=<column>
GET /api/pull-requests/:id/changed-files?oldOid=<oid>&newOid=<oid>
GET /api/pull-requests/:id/document?kind=...&sourceOid=...&path=...
GET|HEAD /api/pull-requests/:id/markdown-asset?sourceOid=...&path=...
GET /api/pull-requests/:id/github-attachment?url=...
GET /api/pull-requests/:id/repository-pdf?sourceOid=...&path=...
GET /api/pull-requests/:id/artifacts
POST /api/pull-requests/:id/artifacts/refresh
GET /api/pull-requests/:id/artifacts/:artifactId
POST /api/pull-requests/:id/artifacts/:artifactId/attachment
GET /api/pull-requests/:id/diff?oldOid=...&newOid=...&oldPath=...&newPath=...
GET /api/pull-requests/:id/search?oid=<oid>&q=<query>&matchCase=<bool>&wholeWord=<bool>
GET /api/pull-requests/:id/walkthroughs
GET /api/pull-requests/:id/walkthroughs/:walkthroughId
GET /api/pull-requests/:id/walkthroughs/:walkthroughId/references/:referenceId/resolve
DELETE /api/pull-requests/:id/walkthroughs/:walkthroughId
GET /api/pull-requests/:id/structures
GET /api/pull-requests/:id/structures/:structureId
GET /api/pull-requests/:id/structure-reference-index?sourceOid=...
GET /api/pull-requests/:id/structure-references?sourceOid=...&path=... # compatibility
DELETE /api/pull-requests/:id/structures/:structureId

GET  /api/pull-requests/:id/comments
POST /api/pull-requests/:id/comment-placements/resolve
POST /api/comments
POST /api/comments/:id/posts
PATCH /api/comments/:id/posts/:postId
DELETE /api/comments/:id/posts/:postId
POST /api/comments/:id/resolve
POST /api/comments/:id/reopen
DELETE /api/comments/:id
GET  /api/comments/:id/placement?... # compatibility
```

HTTP/CLIは同じapplication serviceを使用し、transportへbusiness logicを書かない。
Pull Request一覧APIは既定50件・最大100件のoffset paginationとし、`total`、`hasMore`、`nextOffset`を返す。
`hideClosedOrMerged`は既定`true`で、最後に成功したsyncで保存した`github_state`がClosedまたはMergedの行だけを
pagination前に除外する。Open、Draft、および状態未取得のlegacy行は表示し、`false`ではGitHub状態による除外を行わない。
一覧表示を理由にGitHubへ通信しない。一括status更新は明示的なPOSTだけで実行し、`github_state = 'OPEN' OR
github_state IS NULL`の保存済みPRだけを最大4件並列で取得する。対象がなければGitHub認証も行わない。
成功したstatusは一つのSQLite transactionで反映し、部分失敗を結果へ含める。`attempted`、`updated`、
`failures`は全登録件数ではなく、この同期対象についての件数と結果を表す。
各行はPR identity、title、GitHubの作成／更新日時、cached Approve数、未解決／解決済みcomment数、Walkthrough数、Structure数だけを持つ
SQLite専用read modelとする。Git commitを読む`getPullRequestView()`は呼ばず、先に一覧1ページを絞ってから
その行だけのcountをaggregate queryで取得し、PRごとのN+1 queryを作らない。順序は
`github_updated_at DESC`の後に永続IDを
tie-breakerとして固定する。

### PRアーカイブ

アーカイブはuser-global SQLite内のPR単位のローカル整理状態で、GitHub状態やコメント状態と独立する。
`archived_at`は未アーカイブならNULL、アーカイブ時はUTC日時とする。既存行はNULLで移行する。
同じDBを使うViewerとAgentで共有し、GitHubアカウント別には保存しない。
一覧APIの`hideArchived`は既定true。GitHub状態filterとANDで、pagination・件数集計前に適用する。
表示順は引き続きGitHub更新日時で、アーカイブ操作では変更しない。
各行はPRを開くlinkと独立したアーカイブ／解除buttonを持つ。アーカイブ表示時は状態を明示する。
filterは一覧と詳細の往復中に保持し、再読み込み時は既定ONへ戻る。操作失敗時は行を残してerrorを表示する。
filter後0件はチェック解除を案内する。外部変更を含めoffsetが範囲外になったら最後の有効page（0件ならoffset 0）へ移る。
この自動補正はhistory.replaceStateで現在entryを置き換え、Backで無効pageと補正先を往復するloopを作らない。
利用者による通常のページ移動はhistory.pushStateで履歴を残す。
HTTP PATCHは`{ archived: boolean }`、CLIは`rvw pr archive <PR> --json`と`rvw pr unarchive <PR> --json`。
同じ値の再設定は成功し、保存日時とchange sequenceを変えない。実際の変更だけpullRequests revisionを更新する。
両transportは共通serviceを使い、Git/GitHubへのアクセスやviewer起動を伴わない。未登録PRはPR_NOT_FOUNDとする。
`rvw pr list --json`は一覧APIと同じread model・paginationを返す。`--include-archived`、`--include-closed`は
独立したfilter解除、`--offset`と`--limit`は既定0と50、limit上限100。Agent socketと直接DBの両経路を提供する。
protocol v6の追加capabilityは`pullRequest.list`と`pullRequest.archive`。
アーカイブ済みでも直接open・閲覧・コメント・同期は通常どおり。open、sync、refresh、reset、新commit・コメントでは
自動解除しない。一括status更新対象も変更しない。同梱Skillには自動制御を追加せず、本人の承認などの判定は
ユーザー独自SkillとGitHub情報へ委ねる。

## 10. Viewer UX

引数なしの`rvw`はPR解決を行わずserverを起動または再利用し、一覧URLをbrowserで開く。Git repository外や空のDBでも起動でき、
Git / GitHubには問い合わせない。`rvw open [PR]`の保存済みPR／現在branchの解決は変更しない。
`--no-open`、`--foreground`、`--port`は両方の起動方法で同じlifecycle規則に従う。
URLに`pullRequestId`がない場合はuser-global SQLiteへ登録済みのPull Request一覧をworkspace入口として表示する。
一覧は`owner/repository`、PR番号、title、cached Approve数、未解決／解決済みcomment数、Walkthrough数、Structure数、GitHub上の作成／更新日時を
一行にまとめ、未解決comment数は`unresolved`と表示する。左列はPR identityを1段目、状態とApproveのbadgeを
2段目に置く。Approve数は状態badgeの右隣にOpenと同じ色で
`<count> Approved`と表示し、0件または未取得なら表示しない。PR titleは省略せず、必要な高さまで複数行に
折り返して全文を表示する。GitHub更新日時の新しい順であることを明示し、
Closed / Mergedを非表示にするcheckboxと、アーカイブ済みを非表示にするcheckboxは既定ONとする。状態未取得のlegacy行はbadgeなしで表示する。
Openまたは状態未取得の登録済みPRのcached statusを明示的に更新するbuttonをfilterの隣へ置き、実行中、成功件数、失敗件数と
失敗対象を表示する。画面表示やfilter変更だけではGitHubへ問い合わせない。一括更新で現在のpagination
offsetが範囲外になった場合だけ、最後の有効pageへ移動する。
filter後の0件は解除方法を示し、全件表示でも0件なら
`rvw open <PR URL>`を案内するempty stateとし、
未取得の作成日時は不明と表示する。filter値はURLへ追加せず、reloadでは既定ONへ戻す。行選択とviewerの
rvw brandはHistory APIで一覧と対象viewerを往復し、
browser Back / Forwardを保つ。新しいrouterや永続workspace stateは導入しない。
viewerのrvw brandは一覧への実linkとし、通常clickは既存のHistory API遷移、Cmd/Ctrl+clickや
middle clickはbrowser標準の別tab遷移を使う。
一覧からBack / Forwardで既存viewer entryへ戻る場合は、そのentryが持つfocused documentと位置も通常の
reading historyとして復元する。reloadまたは新しい一覧行選択は従来どおり新しい一時workspaceを開始する。

### 10.1 PR横断コメント一覧

workspace入口は`Pull Requests` / `Comments`を切り替えられる。`?view=comments`はPR横断コメント一覧を
表し、既存のPR一覧を置換しない。対象はuser-global SQLiteの登録済み全PRのrvw commentであり、GitHub
review commentは取り込まない。PR全体、PR本文、repository file / line、Walkthroughの全targetを含む。

- PRごとのgroupで、rootと全replyの全文を古い投稿順に最初から表示する。「続きを読む」や詳細paneを
  開く操作を要求しない。既存のsafe Markdown、code reference、reply / edit / delete / resolve / reopen / URI copyを使う。
- PR見出しはrepository、番号、最新同期済みtitle、cached状態、表示thread件数と未送信下書き件数。
  group内をscroll中も見出しをsticky表示し、狭いviewportでは検索欄を独立行にする。threadには対象文書と行、
  投稿者・日時、未解決／解決済みを表示する。初期状態は全group・全threadを展開する。
- PR単位、thread単位、全体の展開／折りたたみを提供する。全体の折りたたみはPR見出しを残す。
  threadだけを閉じた場合はrootの抜粋、返信数、状態、下書きの有無を残す。後から追加表示するgroupにも全体指定を適用する。
- 状態（未解決が既定／解決済み／すべて）、repository、PR、Closed / Merged非表示（既定ON）、
  root / reply本文のliteralな部分一致検索で絞る。英字はcase-insensitiveとし、返信だけに一致しても会話全体を表示する。
  repository条件の`owner/repository`も大文字小文字を区別しない。
  状態未取得のPRは除外しない。該当threadのないgroupは表示しない。
- groupとその中のthreadは最終post作成日時の降順、同日時は永続IDの降順。解決／再開やpost編集の日時で
  並びを変えない。本文・状態はpollとmutation結果で更新するが、表示中のgroup / thread順とfilter membershipは
  維持し、「一覧を更新」または「新しい更新を反映」で再取得した最新の並び・条件を適用する。解決直後にthreadを消さない。削除済みthreadは除去する。
- reply欄を常設し、返信によって解決状態を変更しない。投稿失敗時はerrorを明示し、本文を保持したまま再送できる。
  reply draftは既存のPR / comment identityで共有し、折りたたみ・絞り込み・PR往復で保持する。
  外部削除されたthreadの未送信replyは一覧のfilterやPR遷移に依存しない回収欄へ表示し、本文コピーと明示的な破棄を提供する。自動削除しない。
  非表示PR分も含む未送信replyがある場合、reload / tab終了時にbrowser標準の警告を要求する。
- 「PRで開く」は`pullRequestId`と`commentId`を含むURLへ遷移し、対象文書・行とsidebar threadを表示する。
  resolved threadなら解決済みfilterを選ぶ。codeはtargetのexact commitを開き、global review scopeを変更しない。
  PR本文／Walkthroughはcurrent本文への保守的mappingを使い、Outdatedなら元quoteをsidebarへ残す。
  初期リンクは成功後のquery再取得では再実行せず、失敗後は明示的な再試行だけを許可する。履歴の置換はその遷移だけに適用する。
  URLはreload・別tabでも機能する。post内code referenceとrepository linkもexact sourceへ遷移する。
  不正／削除済みcommentや位置取得失敗は明示errorとretryにし、推測位置を開かない。
- PR画面から一覧へのbrand linkとbrowser BackはCommentsへ戻り、同一tab sessionのfilter、展開状態、
  scroll位置、draftを維持する。viewer内reading historyへのBack / Forwardは既存契約を維持する。
- 一覧indexの取得はGit / GitHubへ通信せずSQLiteだけを使う。`GET /api/comment-feed`は上記filterと
  `limit`（既定20、最大1000 PR）を検証し、groupごとのordered comment ID、PR metadata、filter後のPR／thread総数、
  PR選択候補を返す。本文は含めず、表示groupだけ既存のPRコメントAPIで取得する。検索・status filterをgroup limit前に適用する。
  PR groupを分割せず20 PRずつ追加表示し、未表示件数を明示する。1000 PRに達した場合は追加取得を止め、絞り込みを案内する。
  threadのOutdatedは一覧indexでGitを読んで判定せず、PR遷移後のplacementに委ね、未判定を最新として表示しない。
- 未登録、条件一致なし、取得失敗を区別し、失敗時は表示済み内容を保持して再試行できる。
  条件一致なしでは全filterを解除する操作を提供する。local server切断は一つのerrorへ集約し、
  接続の再試行はchange-sequence pollと表示中の一覧／会話をまとめて再取得する。PR固有の取得errorは該当groupに表示する。
  unread、担当者、通知、一括reply／resolve、新規root作成、Agent起動はこの画面へ追加しない。

Viewerの最優先目的は、選択commitが作るrepositoryの状態を利用者が見失わずに読み進めることである。
初期表示は全文とし、変更fileとdiffはrepository readingを開始するindexとして扱う。利用者が
関連file、test、設定、documentへ移動してもcommit範囲とopen documentを維持し、diff外へ出たことを
理由にreview contextを作り直させない。

最上部のtop barにPR情報と、repository全体へ作用するcommit範囲、表示、diff styleを並べる。
`Hide Whitespace`、同期、reset actionは右端の`...` menuへ格納し、通常時の縦幅を増やさない。
各paneのtab列はPR、repository file、Walkthrough、Structure、GitHub Artifactの文書navigationだけに使う。

```text
top bar
PR情報  対象commit                                      表示            Diff表示           [...]
        [ subject A … subject D · 4 commits · PR全体 ▼ ] [ 全文 | 変更 ] [ stacked | split ]

commit range popover
[ PR全体 ] [ 最新だけ ]
○ subject D · dddddddd  最新    ┐ clickで一件
● subject C · cccccccc           ├ dragで連続範囲
● subject B · bbbbbbbb           ┘
○ subject A · aaaaaaaa

... menu
[ GitHubと同期 ]
[ ローカル状態を削除して再構築 ]

tab row
[ Pull Request.md ] [ src/example.ts ]
```

- 初期表示はlatest headまでのPR全体を選択し、全文を表示する。
- 更新前にlatest headを見ていた場合、refresh成功後はnew latest headへ進む。
- historical commitを選択中ならrefresh後も選択を維持する。
- refresh開始後に利用者がcommit範囲を変更した場合、終了点が更新前のlatest headのままでもnew latest
  headへ自動追従せず、その操作時の開始点と終了点を維持する。
- PR本文はselectorと無関係に常にlatest cacheを全文表示し、global controlがdiff modeなら
  `差分なし · 全文表示`を明示する。
- 未送信comment draftはPR、pane、文書、exact source、commit範囲、表示modeごとに分離し、tab切替や
  tabの閉じ直しでは保持する。送信、明示cancel、comment targetへのnavigation、reset成功時に破棄する。
- 明示capture button、未取り込みbanner、version selectorは存在しない。
- refreshは取得・ref保持・cache更新を一度に行い、Pull Request行と同じ短いDB snapshotで読んだ
  `changeSequence`、domain revisions、content fingerprintをresponseへ含める。長いGit commit列挙中はtransactionを保持しない。
  viewerは採用前に同じPR GETとchange-sequence GETをcancelし、既に観測したsequenceより古いrefresh responseをcacheへ書かない。
  PR metadata queryはinfinite freshとし、domain revisionと明示refreshだけで更新する。

ファイル、コメント、検索、diff style、line selectionの既存UXは維持する。PR本文とWalkthroughはExplorer先頭の
virtual rowとして表示し、Walkthrough folderを展開して選択すると説明tabを開く。本文検索はExplorer headerから
Search viewへ切り替える。説明tabはMarkdown本文とdiagramを持ち、重複するcode reference indexは持たない。本文のinline
referenceまたはbinding済みdiagram nodeを選んだ時だけ
最新HEAD上の対応箇所、またはmapping不能時のanchor source tabへ移動し、説明tabと既に開いているcode tabはworking setとして残す。必要なら最大二つの
横ペインへtabを移動し、Walkthroughとsource、二つのsource、Markdown previewとcodeを並べて読む。
reference tabを開く操作はglobalな対象commit範囲や表示modeを変更せず、参照anchorを取得できない場合は
tabを開かずWalkthrough上の一時chipで通知する。fallback時はanchor表示であることと、利用可能なら
line保証のない最新fileへのactionをpane内で明示する。
CLIによる同一ID更新はpoll後に開いているtabへ反映する。viewerの削除actionは紐づくcommentとpostの件数、
参照が無効になること、不可逆性を確認してから実行し、成功後はtabとsidebar itemを閉じる。

Structureは別のvirtual folderへ同じPRのcurrent artifactを複数表示する。選択するとdedicated graph viewerを
同じdocument workspaceへ開き、1/2-hop / All、focus、pan / zoom / fit / drag、Relation選択、
exact source actionを提供する。Walkthrough Markdown viewer、Mermaid renderer、Phase 0 fixture rendererを
再利用してStructureの意味を擬似実装しない。poll updateではopen tabのtitle / contentを置き換え、sessionの
stable-ID位置とviewportをreconcileする。source actionとpane移動後にStructureへ戻ってもorientationを保つ。

## 11. Reset

`rvw pr reset <PR> --yes`は対象PRのlocal comments、posts、targets、Walkthrough、code reference、Structure、GitHub Artifact cache、
`refs/rvw/pr/<n>/...`
を削除し、現在のGitHub状態を同期してcurrent head refを作り直す。削除件数を事前表示し、
CLIは`--yes`必須とする。不可逆であり、明示的な利用者authorizationなしにAgentが実行しない。
事前確認と削除結果の`githubArtifacts`はキャッシュしたレポートの件数とし、PR本文の添付は含めない。
削除結果は実際に削除する時点の件数を返す。
ref更新後のSQLite失敗はJSONの`details.database`にその失敗を残し、その後のcommit読取失敗をSQLite失敗としては返さない。

## 12. Server / security

- Node 24 LTS、Hono、React/Vite、TypeScript strict、pnpm 11
- `127.0.0.1`だけへbindし、`rvw`または`rvw open`でactive runtimeがない場合の既定portは<!-- rvw-value:DEFAULT_VIEWER_PORT -->`43117`<!-- /rvw-value -->とする。
  `--port 0`を明示した場合だけ空きportを自動選択する。既定portが使用中ならsilentに別portへ移らず、
  別の`--port`または`--port 0`を案内する明示errorを返す
- expected Hostを検証
- ViewerはCSP `frame-ancestors 'none'`と`X-Frame-Options: DENY`で埋め込みを拒否する。
  script・通信・PDF.js用workerはsame-originのみ、動画と音声はblob URLのみ許可する。
  inline script・eval・object・form送信・base変更を禁止する。
  React/Mermaidのinline style、画像data/blob URL、同梱fontのdata URL、same-origin HTML preview frameは許可する。
  SVG assetは既存の専用sandbox CSPを維持する
- HTTP API bodyはJSON解析前に8 MiBへ制限し、超過は413の構造化errorを返す。
  comment reference配列は既存domain上限の200件へHTTP schemaでも制限する
- 個人PCの同一OS userを信頼する。共有マシンのuser分離やHTTP token認証は対象外とする
- write APIは`application/json`だけ
- same-origin以外のwriteを拒否、CORSを有効にしない
- GitHub attachment readも存在するFetch Metadataと`Origin`でsame-originへ限定し、画像responseへ
  `Cross-Origin-Resource-Policy: same-origin`を付ける
- browserのchange-sequence pollはUIのdata更新だけを担う。viewer ID、tab lease、close時のrelease、
  last-tab grace timer、heartbeat timeoutをserver lifecycleへ使わない
- 通常の`rvw` / `rvw open`はactive runtimeがなければdatabase ownershipを持つbackground workerを一つだけ
  起動する。worker ready後にbrowserを開き、OSのbrowser起動要求が成功したら親CLIを終了する。
  browserからの最初のrequestやpollは待たず、未接続でもruntimeを停止しない
- 同じdatabaseのactive runtimeがあればworker、Runtime、SQLite、HTTP serverを追加せず、内部socket操作で
  一覧またはrequested PRの同じoriginのURLを得る。browser起動後、または`--no-open`のURL表示後にCLIを終了し、
  viewer reservationやCLIによるlifetime更新は行わない
- browser起動失敗または初回worker errorでは新規workerをcleanupして明示的なerrorを返す。
  再利用時のbrowser起動失敗は既存runtimeを停止しない
- runtimeはtab数と独立して稼働し、最後のtabのclose、reload、browser crash、poll停止、machine suspendでは
  停止しない。`rvw stop`、SIGINT / SIGTERM、process終了で停止する
- `rvw stop [--json]`は現在選択したdatabaseのownerへprivate socket経由で停止を要求する。Runtime / SQLiteを
  初期化せず、DBやdirectoryを新規作成せず、recorded PIDへのsignalやHTTP portを占有するprocessのkillを行わない。
  `RVW_DATABASE_PATH`が別なら停止対象も独立する。owner recordに起動ごとのUUID tokenを持ち、stop request、
  ack、完了確認でfile identityとともに照合する。inodeが再利用されても別runtimeを停止しない
- stopはsocket request受付を止め、処理中requestとHTTPをdrainし、Runtime / SQLite、socket、owner lockの順で
  cleanupする。foreground runtimeとopen workerは起動処理、browser起動、待機、cleanupの全寿命でSIGINT / SIGTERM
  listenerを一つ保持する。最初のsignalまたは`rvw stop`で停止を始め、その時点でbrowserは起動しない。
  browser起動中のsignalはbrowser完了を待たない。起動中の外部読み取り（PRのgh取得と不足objectのfetch）は
  中断できる。owner socketを取得した直後に`rvw stop`をその中断へ接続する。中断されたgh実行はGitHub失敗へ
  置き換えない。停止要求後でも、中断そのものではない失敗は報告する。既存runtimeへの接続待ちは、そのruntimeの受理済み処理を止めずにこちら側だけ中断でき、
  応答済みのURLは停止要求後も返す。受理済みの書き込みは完了を待ち、rollbackと一時refの削除はsignalを受け取らない。
  owner lockとSQLiteを解放するのは、その起動処理のpromiseがrollbackを含めてsettledしたあとだけである。
  HTTP待受がsignal後に完了した場合も、serverを閉じてからSQLiteとowner lockを解放する。
  listenerを外すのはそのcleanupの後だけであり、cleanup中の追加signalはprocessを終了させない。
  clientが切断済みでも受理済みapplication処理の完了を待つ。CLIは停止ackと元owner lockの
  解放を確認してから成功を返し、待機timeoutは明示errorにする。
  JSON成功値は`{ ok: true, stopped: boolean, databasePath: string }`とし、停止確認済みは`stopped: true`、
  active runtimeがない場合は`false`にする
- 並行stopでack前に応答なしのsocket切断が起きた場合、要求を再送せず、元ownerの解放とsocket pathの消失を
  確認した場合だけ`stopped: false`で成功する。元ownerが残ればtimeout、replacement ownerや不正な応答はerrorにする。
  接続確立前の`ECONNRESET` / `EPIPE` / `ECONNABORTED`は要求未送信なので再試行できるが、それだけではsocketを削除しない。
  `stopped: false`はowner lockの消失に加え、socket pathの消失か、観測したsocketと別inodeへの置換を確認した場合だけ返す。
  lockが残ってpidを読めない場合だけ`unreadable-owner`で失敗する。owner不明のlive socketへのresetはfail closedとする
- socketがなくlive ownerもない場合のstopは冪等な成功とし、明示`RVW_AGENT_SOCKET_PATH`でもDBへfallbackしない。
  dead-PIDのstale socketはexact inode、owner lockはinode・token・PIDを再照合して回収できるが、権限error、DB不一致、non-rvw / malformed /
  incompatible protocol、valid tokenがないlive owner、応答しないlive ownerはfail closedする。
  無関係なlive PIDを停止しない
- 更新前のbrowser管理runtimeは旧lifecycleで停止してから新runtimeを起動する。新CLIのstopはincompatibleな
  runtimeをPID killしない
- `--foreground`はterminal接続serverを明示的に起動し、同じdatabaseのruntimeが既にあればconflict errorを返す。
  browserを閉じても停止せず、Ctrl+Cまたは`rvw stop`で停止する
- `--no-open`はbrowser自動起動だけを無効にする。active runtimeはURLを表示して再利用し、CLIを直ちに終了する。
  active runtimeがなければterminal接続のsignal管理serverを起動し、Ctrl+Cまたは`rvw stop`まで稼働する
- 初回の明示`--port`は尊重する。省略時は新規runtimeに既定<!-- rvw-value:DEFAULT_VIEWER_PORT -->`43117`<!-- /rvw-value -->を使うが、active runtimeがある場合は
  そのportを問わず同じoriginを再利用する。active runtimeと異なる非0 portを明示した再利用はconflict errorとし、
  二つ目のserverを起動しない。異なるdatabaseのruntimeを同時に使う場合は、二つ目へ別の固定portまたは
  `--port 0`を明示する
- SQLiteはWALでserver processを扱い、Agent CLIの書き込みは可能ならuser専用Unix socketを経由する

同一PRを同じruntimeの複数viewer tabで開くことは許容する。SQLite writeは`BEGIN IMMEDIATE`を使う。
migration fileのversionが安全な正の整数でない、または同じversionが複数ある場合は、一つも適用せず失敗する。
適用中のSQL失敗は`details.database`に残し、ファイル名だけのmessageで置き換えない。
Phase 1ではDBとGit refを単一transactionにできないため、失敗時の補償削除と起動・同期時の
invariant検証を行う。書き込みに失敗し、その補償として作ったcommit refの削除にも失敗した場合は、
両方をJSONの詳細へ残す。refとSQLiteの不整合を検出した場合は部分的に自動修復せずresetを案内する。

## 13. Error方針

ユーザー修正可能errorはcode、短いmessage、具体的suggestionsを返す。silent fallbackしない。

- gh/git未導入・未認証
- PR URL不正、未登録
- base repository mismatch
- object fetch失敗
- local changes未commit、head未push
- dirty判定errorには対象repository pathとstatus entry一覧を含める
- invalid commit range / object / path
- invalid Walkthrough reference / Mermaid binding / HTML preview / line range
- invalid Structure identity / endpoint / origin / presentation / source anchor / line range / payload
- refとOID不整合
- binary / too large
- stale protocol

保存済みPRのGitHub更新失敗はcache表示を壊さない。UIへ更新errorを表示する。

## 14. テスト

Unit:

- PR Markdown生成・hash・quoted range mapping
- rendered Markdownのsource position付与、文字列選択からsource line rangeへの変換
- commit log parse
- line mapping、rename、Outdated
- comment resolve/reopen、URI、CLI/API schema
- Walkthrough schema、URI、Markdown reference / HTML preview validation、行comment placement
- bundled composer / producer Skill contractのrole、authority、file-map invariants、incremental Walkthrough、diagram
  selection / binding boundary、およびagent metadataとの整合。必要語の存在だけで品質済みとせず、実commitに固定した
  producer exampleをschema parseし、source anchor、file-mapのpath uniqueness / file-level Node / evidenced Edge、
  Walkthrough reference reachability / diagram ID scope、同一changeに対する三surfaceの異なる問いを検証する
- Structure schema、URI、neighborhood completeness、presentationのbackbone参照／connectedness／start membership／
  exact backbone Edgeのnon-semantic array normalization、旧graphのnull normalization、逆引きtarget Nodeのundirected最短hop選択、
  Node非衝突、presentation-aware／topology fallback canonical layout、source / target boundary-port接続、
  obstacle-free route、shared／near-coincident corridorを持つdistinct visible relation（parallel / reciprocalを含む）の
  実質的lane分離、normal-detail labelのNode／label相互非重複と
  leader付きdisplaced placement、session reconciliation
- DB migration 001→current
- Pull Request一覧のGitHub更新日時順、stable tie-breaker、aggregate count、Closed / Merged filter適用後の
  pagination、既存行の不明な作成日時と状態、Open／状態未取得だけを対象とする明示的な一括status更新と部分失敗

Integration（実git + fake GitHub）:

- local-first reopen
- initial sync、linear update、force-push update
- immutable head refsとreset
- commit list、tree、full、range diff、search
- current baseのmerge-backを含む履歴で、PR先頭からのdiffがfirst parentではなくcomparison baseを使い、
  current baseに含まれない中間mergeからのrangeはfirst parentを維持すること
- realtime searchのcase/whole-word、file grouping、全展開／折りたたみ、表示modeを保つline jump
- PR本文latest-only更新
- code/PR本文comment placement
- `pr sync` replyのrelated commitとresolve
- `pr sync --repository`、`--allow-untracked`、behind-onlyなlocal branch
- repository外からの保存済みPR openと`pr attach`
- `comment get --live`のread-only stale判定
- Agent socket経由のwrite、implicit fallback、explicit fail-closed、diagnostic、process間単一runtime owner、
  同一databaseのopen再利用、異なるdatabaseの独立runtime、stale owner/socket recovery、明示port conflict
- browser未接続でもbackground起動が完了すること、最後のtabのcloseとpoll停止後もruntimeが稼働すること、
  再open時の同一origin再利用、stop後の再起動
- `rvw stop` / `--json`のshutdown完了待ち、繰り返し成功、DB未作成、custom DBの分離、権限・protocol・DB不一致と
  live-owner timeoutのfail-closed、無関係なprocessを停止しないこと、並行open / stop時のownership
- `--foreground`のowner競合とsignal停止、`--no-open`の新規foreground起動と既存runtime再利用時の即時return
- doctorのDB write transactionとAgent疎通
- source anchor付きWalkthroughの登録、取得、同一ID完全置換、全体／行comment保持とOutdated、確認付き削除、reset削除
- source anchorとrequired nullable presentation付きStructureの登録、一覧、取得、同一ID atomic完全置換、
  PR ownership、ref rollback、確認付き削除、reset削除
- 1 Node / 0 EdgeのStructure、rename / delete後のchosen `sourceOid`に存在するpathだけを使うsource validation、
  file-map authoring例とruntime schemaが新Artifact kindなしで両立すること
- effective fileからNode anchorだけを対象にしたexact／rename-aware逆引き、複数Node集約、一覧順、Edge-only除外、line range staleness、ambiguous copyとcross-PR分離
- worktree間共有

E2Eで登録済みPR一覧、Closed / Merged filterと状態未取得行、empty state、URLに保持するpagination、
2ページ目からviewerを開いた後の
Back / Forward、一覧遷移後の未送信draft警告、一覧へ戻る直前のreading position、相対日時の更新、
Open / Draft / Closed / Merged badge、一覧表示中のchange-sequence pollingを確認する。既存のreview E2Eは次を維持する。

1. PRを開きlatest commitと最新Pull Request.mdを表示
2. commit subjectで一件選択へ切り替え、open tabを維持
3. click、drag、PR全体shortcutを使うinclusiveなcommit range diffとlatest表示
4. 全ファイルから未変更fileを開く
5. 行comment、URI copy、reply、post edit/delete、resolve時の折りたたみ
6. refreshでnew commitへ更新し、historical commit選択時は維持
7. headを変えないPR本文だけのrefreshで、行数が変わった最新本文を末尾まで表示
8. 既存PR本文commentのinline位置とOutdated表示を同じrefreshで更新
9. old code commentのtrackingまたはOutdated
10. WalkthroughまたはStructureを開いてもcode tabを自動で開かず、Walkthroughのinline reference／Mermaid
    nodeまたはStructureのNode／Edge source actionを人間が
    選んだ時だけanchorから最新HEADへ直接mappingする。成功時はrenameとline shiftを含む最新位置、
    変更・曖昧・削除時は途中commitを探索せずanchorへfallbackし、説明tabを保持する。fallbackはshort SHA、
    最新で変更済みの説明、利用可能な最新file actionを表示する。latest解決の変更表示はglobalなcommit
    比較範囲を維持し、head更新後は旧／新SHAと再解決actionを表示する。anchor missing時はtabを開かず一時的な
    リンク切れchip、通信や一時的な取得失敗では区別したstatusを表示
11. tabをdragまたはpane menuで左右へ移し、通常clickでreferenceを左pane、`Cmd` / `Ctrl`+clickで
    右paneへ開く。同じfileを参照している場合も左右に一つずつ保持し、参照先paneだけを指定行へ移動する
12. repository MarkdownをSource / Previewで切り替え、Previewの文字列選択からsource行commentを作成する
13. flowchart node、class diagram class、sequence participant / actor、state、ER entity、architecture serviceの
    binding済み要素から同じlatest/fallback解決でcodeを開く。通常表示とexpanded viewのpointer、Enter / Space、
    reference peekを確認する
14. CLI更新したWalkthroughのtitle、本文、referenceを同じopen tabへpoll反映
15. Walkthroughの文字列選択へ行comment、Mermaid fenced block全体へcommentを作成し、Mermaid composerは
    入力中に同じtextarea DOMとcaretを維持して正順に入力でき、本文置換後に一意なquoteは再配置、
    一意に置けないquoteはOutdated表示
16. viewerでWalkthroughと紐づくcomment件数を確認して削除し、tabとcommentを同時に除去
17. root commentとreplyのGFM、soft line break、sanitize、repository内link、同一commit相対画像、
    表示専用Mermaid、post単位のtyped code referenceをsidebarとinline threadでrenderし、編集時は
    元Markdown sourceを表示する。referenceはrelated commitのexact sourceへ開き、壊れた参照は
    Walkthroughと共通のstatusを表示する
18. file、tab、Search result、comment、Walkthrough reference、Markdown相対／見出しlinkを辿ったbrowser
    Back / Forwardがfocused paneの文書と位置を復元し、行jump後に手動で読み進めた位置、反対paneのtab、
    現在のcommit範囲、表示mode、tree modeを維持。reloadは初期一時workspaceへ戻る
19. 左右それぞれのfocused paneで`Cmd` / `Ctrl`+`F`を開き、match case、whole word、regular expression、
    一致件数、前後移動、wrap、`Escape`後のpane focus復元を確認。片方の検索状態とhighlightが他方へ混ざらない
20. full-Walkthroughの`html-preview`をsandboxで表示し、exact source画像、`rvw-ref:`、source-mapped commentを
    確認する。composerはtarget付近へ表示し、HTML内部threadは外側Markdown inlineへ重複せず、markerから
    Comments sidebarのthreadをactivateできる。表の途中行からcommentボタンまで段階的にpointerを移動しても、
    経路上の次行へtargetが切り替わらず、保存・reload後も元のcellへanchorする。経路を離れると別cellを選べる。
    Pane Findはiframe本文を検索・highlight・前後移動できる
21. 同じPRのStructureを2件以上一覧し、片方を開いてもcodeを自動表示せず、1/2-hop / All、focus、
    Home / Back、全relation表示、Relation選択、pan / zoom / fit / drag / layout resetを操作できる。
    non-null presentationではthesisとauthorial startがcompact Guide、start-centered exact 1-hopの初期Home、exportへ反映され、optionalな
    connected exact-Edge primary backboneがある場合だけcanonical geometryをorganizeする。
    Guideはstart / thesisだけの一行まで折り畳める。Nodeのsingle clickはcameraを変更せず、
    double clickだけがclicked Nodeのexact 1-hopをmaximum scale付きでframeし、Backで復元できる。nullとstart-onlyは同じtopology
    projectionになり、どちらも全Node / Edgeを探索できる。Edgeはsource / target Nodeのvisible boundary portへ
    接続し、shared／near-coincident corridorを持つdistinct visible relationはparallel / reciprocalを含め実質的な区間を
    別laneとして追跡できる。normal detailでは全relation labelが
    Nodeおよび相互に重ならず、inline conflictはleader付きdisplaced slotへ退避する
22. StructureのNode / Edge anchorを通常clickで左、modifier-clickで右へsource-anchor共通context付きで開く。
    latest成功、source fallback、latest file action、historical rangeのlatest exact全文、HEAD更新後のstale表示と
    再解決を確認し、global commit選択を変えない。同じNode IDのanchor変更、旧anchorの別claimでの再利用、Edge ID +
    anchor indexの変更、参照元claim削除、HEADとStructureの同時更新をstable locatorで判定する。Structureへ戻った時と
    same-subject poll update後にspatial organizer adjacencyが同じならstable-ID位置とviewportを維持し、organizerが
    変わればnew canonical geometryへrebaseしつつfocusのscreen位置とscaleを維持する。parallel backbone relationだけの
    変更、null↔start-onlyと
    start-onlyのthesis / startだけの変更ではmanual geometryを維持する
23. focusなしとAllで全Node / Edgeが表示され、同じStructureを左右paneへ開いてもsessionとDOM IDが競合しない
24. repository file headerのStructure actionで0件、1件popover、複数Nodeの`+N`、Edge-only除外、rename先を確認し、
    選択時は既存Structure tabとpane sessionを再利用してtarget Nodeだけを中央へfocusする。zoom、Node位置、depth、
    source file tabを維持し、Backで元fileとscroll位置を復元する。Escapeはpopoverを閉じてtriggerへfocusを戻す
25. 旧通知設定があっても通知UI・権限要求・通知生成がなく、受付投稿から最終回答への更新がpollingで画面へ反映される。

CLI contract:

- stdout JSONのみ、stderr progress/error、exit code、stdin sizeとschema
- protocol versionとcapability
- `comment create`のtarget normalization、viewer共通validation、未解決root作成、非冪等契約
- `comment list`の未解決既定filter、resolved/all filter、最大100件のpagination、512 bytesのroot
  preview、latest placement、全replyを読み込まないbounded query
- `comment get`の最新PR metadata、PR本文の既定省略と`--include-pr-body` opt-in、service導出placement、
  bounded exact source excerpt
- resolved threadへのreplyが自動reopenしない状態契約
- cursorless watchが既存postをskipし、新規root/replyだけをDB-wide sequenceで返すこと
- watch cursorのresume、別DB拒否、削除後event、minimal payload、RFC 7464 framing
- replyとsync updateのidempotency key retry、head advance、payload conflict、result削除
- task state scriptのatomic ingest、lease recovery、batch単位status post再利用、後続replyでの新規status post、
  即時ackの自己event抑制、予約済みworker容量によるin-flight制限、同一PR後続batchとdue retryのevent非依存drain、
  acknowledgement authorのmutation前固定と再開時不一致拒否、repository write直列化、旧task DBの未完了batch
  mapping移行、status post削除後の再生成
- `comment edit`のbody完全置換、related commit維持／解除／更新、Agent socket経由write
- comment create/reply/edit/syncのpost単位reference検証、保存、完全置換、commit保持、idempotency
- `walkthrough list/get/publish/update/delete`のPR解決、pagination、bounded output、stable order、
  list→get接続、validation、同一ID更新、削除反映、shared transport、offline read、passive navigation contract
- `structure get/publish/update/delete`のschema、v5 required nullable presentation、shared transport、同一ID whole-value update、
  旧graphのnull normalization、削除preview、passive contract
- `rvw-review-compose`がPR-wide compositionを担い、必須のPR-scoped file-map Structureの存在を制約として、
  fixed 3-Artifact templateやWalkthrough / 通常Structureの常時pair、mandatory reading orderを要求せず、
  adaptiveな構成とdirect code readingを選び、overlap、terminology、missing / cross-boundary risk、
  over-fragmentationを構成全体で再確認し、永続Setや新Artifact kindを要求しないcontract
- `rvw-walkthrough` / `rvw-structure`が上位briefのsubject、scope、inclusion / exclusionをauthoring authorityとして
  一つのbounded Artifactだけを作り、`mustEstablish`、suggested origin / relation / invariantはcommit済みsourceから
  独立に検証し、PR-wide compositionを引き受けず、それぞれのrepresentation rejectionを維持するcontract
- `pr sync`のreply/head関連付けと非冪等時の再取得
- 5つのSkillの初回install、同一内容の再install、いずれかに差異がある場合の更新検知と`--force`
- Skill installerが対象Skill directory外を変更しないこと
- `skill status --json`のschema

Package smoke:

- tarballへ`dist`、migrations、Skills、CHANGELOG、README、SECURITY、LICENSEだけを必要範囲で含める
- CLIはNode built-in以外のruntime依存を`dist/cli.mjs`へbundleし、package manifestにruntime
  `dependencies`を残さない
- 空のnpm cacheを使ってtemp prefixへoffline global installし、`rvw --version`と`rvw doctor`を実行
- temp Skill rootへCodex / Claude Code向けの同じ5つのSkillをinstallし、`skill status --json`で一致を確認
- static assets、migrations、`rvw` / `rvw-review-compose` / `rvw-walkthrough` / `rvw-structure` /
  `rvw-watch-comments` Skill assetがtarballに存在することを確認

必須commands:

```bash
pnpm check
pnpm test
pnpm test:e2e
pnpm build
pnpm test:package
```

## 15. CLI / Skill配布

Phase 1 packageは`name: rvw`, `private: true`でnpm publishしなかった。Phase 2 packageは
`@a9n-shoji/rvw`としてCLI、web assets、migrations、Skillsを同梱する。npm accountまたはorganizationが
`a9n-shoji` scopeを管理できることを初回publish前のexternal gateとする。

```bash
rvw skill install codex
rvw skill install claude
rvw skill status
```

既存Skillが同一なら成功する。rvwによるinstall時に同梱digestをmarkerへ記録し、status/doctorは現在の
同梱版との差だけでなく、管理済み旧版の`updateAvailable`、`locallyModified`、markerのない
`unmanaged-difference`を区別する。差異があるinstallは`--force`を要求する。`--target`はpackage smokeと
明示的custom rootに使い、`skill status`ではplatformも必須とする。Skillはlocal DBとrepositoryへ
アクセスできるlocal Agentだけを対象とする。

Skill sourceはcwdではなく実行中CLIのpackage rootを基準に解決する。`--force`でも対象Skill
directory以外を削除しない。一度のinstallでコメント取得・返信・sync用の`rvw`と、PR全体のreview
composition用の`rvw-review-compose`、一つのWalkthroughの検証・publish・current値更新・確認付き削除用の
`rvw-walkthrough`、一つのStructureのbehavior / file-map role選択・検証・publish・current値更新・確認付き削除用の
`rvw-structure`、新規post監視用の`rvw-watch-comments`を配置する。5つのSkillの名前と内容はCodex / Claude Codeで共通とし、
platform adapterが変えるのは既定のSkill rootだけとする。Agent名はSkillへhardcodeせず、CLIの任意
`authorLabel`として実行中Agentが正確に判断できる場合だけ渡す。

`rvw-review-compose`は一つのPull Requestまたは明示review subjectを調査し、主要な理解上の難所とcouplingを
見つけ、必要な時だけsession内のboundedな理解単位へ分ける。PR全体のdefault compositionでは、少なくとも一つの
PR-scoped file-map Structureを必ず含める。実際に独立した変更領域は複数file mapへ分けられるが、同じPRという
架空relationで結ばず、実在する共有contract / dependencyも不自然に隠さない。既に同じsubjectのfile mapがあり、
current sourceに対して有効ならreuse / updateを優先し、「必須」をduplicate publicationと解釈しない。明示的に
boundedなlocal subjectのcompositionではArtifact 0件を引き続き許容する。

このfile-map constraintの中でも、最少Artifact数ではなく、各surface内部の複雑さ、
surface間のjoin、分割で隠れるcouplingを含むreviewerのtotal comprehension costを最小化する。各単位についてordered lifecycle / causalityなら
Walkthrough、どのcodeが状態を読み書きしcontractを利用するかという関係なら通常Structure、局所的な条件や実装詳細なら
直接code readingを選ぶ。意味のあるbehavior changeには原則Walkthroughを用意する一方、local changeでは直接code
readingだけを組み合わせられ、通常Structureはfile mapと別の関係質問に独立した価値がある場合だけ含める。
Walkthroughと通常Structureを常にpairにしない。file mapはoverview予習ではなく、どの入口から読んでも途中で
physical implementationへ位置付け直せる土台である。Overview / State / Flow / Error / Test / Structureの固定template、
単位ごとのArtifact作成、完全な説明set、file-map-first invocationまたはreading orderを要求せず、最小の外部表現で
mental-model loadを下げ、重要なcouplingを隠さないことをqualityとする。

最初に勧める入口は、一般的なprogrammingとstackを知るがPR固有の背景・用語・状態modelを知らない読者が、
PR本文、file map、他Artifactを読まずに開始できるものとする。最初のcode参照を開く前に、対象の仕組み、
想定状況、そのcodeで確かめることが分かる局所的な文脈を補い、巨大な導入や用語集は要求しない。
behavior / data flowが中心なら、構成段階で追う一件、初期条件、必要な受け渡し、意味のある終了点を決める。
入力から別の型、保存、後続の読取りへ変わっても同じ一件との対応を説明し、非同期の待機・競合・再試行を
説明の都合で直列化しない。例外や別patternは、その一件の条件を変えた場合の分岐点、変わる結果、合流または
終了として扱う。失敗や競合を中心のcaseにしてよく、全分岐やUIからDBへの完全経路は要求しない。
state / async / error / testという話題別の分類だけでArtifactを分けず、同じ一件を再接続する負担を判断する。
局所的変更・機械的変更・関係中心の問いは、短い比較、Structure、直接codeを使い、実行物語を強制しない。
file mapでは各fileの処理・定義と、別fileが何を呼ぶ・読む・登録するかをsourceで確認し、抽象labelだけで
説明を終えない。設計判断にも、どの呼出元・利用先が変わるか、どの判定が重複するか等の具体的根拠を求める。

composerは各producerへ渡す前に、subject、review question、scopeのinclusion / exclusion、Structureならfile mapか
通常Structureかというauthoring role、他Artifactと共有すべきfact / terminology、重複させないquestion / explanation、
`mustEstablish`、emphasisを持つ内部Artifact briefを用意する。Walkthrough briefは図が理解を助ける中心的な問いも
示し、必要ならdiagram種別候補を渡せるが、未検証のstate、order、concurrency、transitionを強制しない。
briefには必要な読者前提、入口で補う文脈、一件と条件、切れない接続、終了点、変える重要条件も引き継ぐ。
固定formや公開fieldにはせず、関係中心の問いへ不要なcase項目を埋めない。複数Artifactの用語と前提は揃え、
各入口には短い局所文脈を置く。composerのcase条件と経路もproducerが独立に検証するcandidate claimである。
このうちsubject、question、purpose / behavior boundary、scope、inclusion /
exclusion、emphasisはauthoring boundaryのauthorityであり、`mustEstablish`、suggested origin / relationship /
invariantその他の実装assertionはproducerがcommit済みsourceから独立に検証するcandidate claimである。composerの事前
分析やvalidなanchor自体をsemantic proofとして再利用しない。producerがessential claimのunsupported / contradictedを
返したらbriefやsurfaceを再検討し、結論を強制しない。このbriefと理解単位はsession-localなauthoring contextであり、
public schemaではない。production後は詳細なoverlap、terminology drift、重要なboundaryの欠落、over-fragmentation、
cross-boundary riskを構成全体で再評価し、不要なArtifactを作らないかscopeを切り直す。推奨する最初の入口は示せるが
mandatoryなreview planや完了保証にはせず、通常のAgent responseで構成理由、作成／更新URI、file mapへ含めた範囲、
意図的な除外、直接codeで確認する論点、必須file mapを用意できなかった場合の未達理由を返す。そのresponseも
永続Artifactにしない。

composerへのassess / recommend / plan / audit依頼はread-onlyで、未productionのbriefとdirect-code entrypointだけを返す。
本文のない提案はbriefに必要な入口の文脈と、振る舞いを追う場合の一件・初期条件・接続・終了点・条件変更が
引き継がれているかを確認し、本文の読みやすさは未検証と報告して終了できる。検査のためだけの内容候補生成は要求しない。
transport unavailableでもsourceのみからこの提案を返せるが、diagnosticと既存Artifact未評価を報告し、Artifactは読まない。
制作済み本文やpreflightとcontextual-read契約に従って読める既存本文があれば実物を検査する。既存本文の問題発見は
update許可ではなく、許可がなければ問題と修正案を報告する。
producerを起動してpublish / updateするのはcreate / publish / produce / updateが明示された場合だけとし、既存URIの提示は
read権限であってupdate権限ではない。production時はproducerをbatch起動せず、独立に有用で他候補を最も制約するsurfaceから
順に実行する。成功時のclaim refinementを含む各producer結果の後に、残る未publish briefのoverlap、scope、terminology、
couplingを再評価してから次へ進む。新規Structure briefは意図するrelation / backboneをsemanticに渡し、raw ID、
payload normalization、connectivity validationは`rvw-structure`に委ねる。既存Structureのraw IDはreadしたcurrent valueからのみ
参照し、retired Node / Edge IDの再利用を依頼しない。

compositionはSkill-level strategyであり、Review Set / Review Plan / Sliceの永続entity、group ID、typed Artifact link、
Artifact kind、URI、database row、migration、CLI capability、HTTP API、Viewer UIを追加しない。sibling producerの
契約を利用するためのgenericなruntime sub-Skill invocation frameworkも作らない。composerはcanonical Skill名を各hostの
native Skill mechanismへ渡してproducerの完全なcontractをloadし、`$name`や`/name`を共通runtime protocolとして
hardcodeしない。producerがcurrent sessionでunavailable / disabledならArtifact操作前にfail closedする。composer自体は
protocol capabilityを追加せず、protocol version 6から存在するWalkthrough / Structure capabilityだけを使う。既存URIがuserまたは
callerから明示された場合はmatching producerで
current値を読んでsame-subject updateを優先し、無条件の改訂版をpublishしない。URI未指定時は
`walkthrough list`を必要な全pageまで辿り、titleだけで判断せず候補を`walkthrough get`で読む。既存
`structure list`もそのcontract内で利用する。list/get間の更新・削除を許容し、成功をmutation権限とみなさず、
SQLite、内部path、会話で記憶したURIを通常のdiscoveryに使わない。

`rvw-walkthrough`は一つのcurrent `sourceOid`、exact code reference、Mermaid binding、passiveなpublishと
同一ID更新、削除の明示authorizationを規定し、一つのbounded subjectについて一つのordered orientation pathだけを
作る。上位briefを含む明示されたsubject、review question、scope、inclusion / exclusion、emphasisを優先して
未指定部分だけを既定guideで補い、PR全体のArtifact数やStructureとの役割分担を決めない。説明の見出し、順序、
粒度はrequestとsubjectへ適応し、固定の文書templateを要求しない。未指定の場合は具体的な問いとcode入口から
局所文脈、small explanation / diagram、同じ一件の変化と受け渡し、source確認、理解更新へ進むpathを作る。複数actor、state、condition、order、
branch、lifecycleをproseから再構築させる場合は問いに合うMermaid図を標準的に実際に使い、local changeで不要なら
図を作らない。diagram数やfieldは必須化せず、一図一中心質問、source claimの独立検証、binding非対応Edgeの近接
`rvw-ref:` evidenceを要求する。ordered pathが有用でなければ
Structureを提案するlocal routing判断を残す。diffやfileの一覧、網羅的なAI review、完全性の保証にはしない。
更新時は既存artifactを読んで完全置換し、改訂版を別artifactとして暗黙にpublishしない。削除は対象と件数への
明示authorizationなしに実行しない。

`rvw-structure`は「Structureは一つのbounded relation spaceを俯瞰と局所lensで往復するspatial explanation、
Walkthroughは順序とprose自体がartifact」を
routing boundaryとする。user / caller / PR本文の
明示briefに加え、上位composerからのsubject、review question、Structure role、behavior boundary、scope、inclusion / exclusion、
emphasis、requested spatial presentationをauthoring boundaryとして最優先し、entrypointやrelationなどのcandidate
claimは実際のcommit済みrepositoryで独立に検証する。一つのbounded behavior / review questionまたはfile relation
setだけを扱い、
PR全体のArtifact数、Walkthroughとの役割分担、隣接behaviorのcompanion Artifactを決めない。code-centeredな同じ
abstraction levelのNode、またはfile-map roleなら一実在file一Node、verb-based Edge label、stable claim ID、一つの
exact `sourceOid`を要求する。
concept-only Nodeはsource-establishedだが単一anchorを持たない概念またはsource-supported claimの必要な接続に限定し、
必要ならthesis、authorial start、optionalなconnected exact-Edge primary backboneからなるauthorial
`presentation`を使うが、subject authorityだけでNode / Edgeを事実化しない。backboneはthesisを理解する最小の
coherent relation setに絞り、複数route、importance layer、execution stage、全Nodeのprimary分類を作らない。
巨大graph、changed-file dump、repository-wide import graph、AI推論edge、raw座標、review conclusion、PRに接地しない
静的なarchitecture／責務inventoryを作らない。ordered prose pathやroleに合うfactual originのないgeneric inventoryを
拒否するlocal routing判断を残す。file-map roleはfile-level Node、specific Edge evidence、singleton、disconnected-area
split、rename / delete path exactnessを適用する。同じsubjectだけをsame URIへ完全置換し、明示的に別subjectを作る場合だけ
新規publishする。viewerを
開かず、削除preview後の明示authorizationなしにdeleteしない。producer品質はfixture転記ではなくAgentが
repositoryを調査して作った2〜3件のStructureでscope、granularity、concept-node使用、Edge label、anchorを
評価し、結果をdocsへ記録する。

review compositionの判断品質は、期待surfaceを伏せたfresh Agent contextでsingle-file small change、multi-file behavior、
async / race、lifecycle / state、branch-centered change、multiple diagram types、diff外dependency、independent change
areas、config / document / migration、rename / delete、recommendation-only / existing update / transport failureを同じ
Skill revisionに対してforward評価する。Artifact economy、
surface shape、central question、scope / exclusion、direct-code choice、overlap、terminology、cross-boundary coupling、
file-map presence / accuracy、briefのauthoring authorityとcandidate claimの分離を確認し、planning-only評価をhost
invocation / publish成功とは扱わない。Walkthroughはdiagram数ではなく、問いへの適合、認知負荷の低減、図法選択、
sourceとの意味整合、diagram size / label readability、文章との非重複、code確認への接続、binding accuracy、図なし判断を
評価する。読解品質は入口だけで状況と検証目的が分かるか、一件の状態・表現・非同期の受け渡しが途切れないか、code参照の
理由、条件変更時の分岐と探索先、処理・data・依存の具体性を、生成した本文で評価する。同じ対象commitと読者前提で
旧指示・新指示の内容候補を比較し、構成案や文章量だけで改善としない。可能なら成果物と明示前提だけを渡すfresh
contextで読解を先に評価し、その後sourceと照合する。Agent評価、人間の読解評価、schema / source / render検証を
区別する。内容候補はpublish済みArtifactではなく、未実施のhost連携を成功扱いしない。
結果は`docs/review-composition-evaluation.md`へ記録する。

`rvw-watch-comments`は一つの外部Agent taskをreceiverとして使い、cursorless起動で既存未解決を処理せず、
新規root/replyをPRごとのbatchへまとめる。同梱preflight、watch driver、state script、auto-ackが
prerequisite確認、cursor resume、RFC 7464 ingest、pending通知、queue、lease、retry、comment URIごとの
batch単位status post、自己event抑制をrepository外のSQLiteで管理する。watch driverはstate DBごとの
process owner lockをrvw起動前に取得し、同じtaskの二重起動を拒否する。異常終了後のlockは記録したowner
processが存在しない場合だけ回収する。検知直後に各threadを再読込して
`🔎 確認中です…`をLLM往復なしに返信し、完了またはterminal failureでは同じreplyを最終結果へ編集する。
watcher起動時に実行中Agentを正確に識別できる場合は、その名前をdriverへ渡して確認replyの
`authorLabel`へ保存し、最終結果への編集後も維持する。識別できない場合だけ省略を許す。
同じthreadへの後続replyは新しいbatchで新しいstatus postを作り、以前の最終回答を保持する。
親taskはintake、dispatch、task state、最終replyだけを所有し、batchの大きさ、mode、変更有無にかかわらず、
acknowledge済みleaseを同じscheduling turn内で一つのsubagentへ必ず委譲する。changeはPRごとの担当を再利用し、investigateは独立workerを使う。親taskによる直接調査・
実装と、複数leaseの後回しの一括委譲を認めない。親taskは起動前にsubagent slot数を予約し、driverの
`max-in-flight`は8を目標に、8枠を保証できれば8、それ未満なら保証できる最大の正数、複数枠を保証できなければ
1を指定する。予約数を超えてはならない。driverはlimit未満だけauto-ackし、task stateを短周期で再確認する。
投稿ごとの変更許可でlaneを分け、未許可の調査はchange leaseに影響されず並列委譲する。changeはPRごとに
直列化し、別PRの独立worktreeでは並行する。実際のhead branchが同じ場合と旧repository-wide reservationが
残る場合にはshared reservationで排他する。詳細は7.3を正本とする。retryable failureは`nextAttemptAt`到達後にauto-ackする。subagentを速やかに起動できない場合はleaseをretryable
failureへ戻し、親taskが代行しない。subagentごとに一leaseだけを割り当て、絶対pathのatomic JSON fileを
唯一の最終結果回収経路にする。subagentの最終結果はbody、
`relatedCommitOid`、完全なtyped reference配列、push状態を持ち、具体的なcode上の結論、実装、testには
navigation価値のあるexact rangeを既定で付ける。対象postの変更許可とlive author、起動時GitHub login、
head repository/branch/OID、push先の一致がある場合だけコード/GitHubを変更できる。rvw自身はAgent sessionやtask stateを管理しない。

Phase 2ではnpm account、scope、2FA、LICENSE、README、CHANGELOG、SECURITY、dependency license、
macOS/Linux/Windows smokeを確認してから公開する。通常CIはregistryへ書き込まない。release workflowは
手動dispatch、`npm-production` Environment、GitHub-hosted runner、`id-token: write`を使い、OIDC
Trusted Publisherには`npm stage publish`だけを許可する。version、APP_VERSION、exact release tag、
CHANGELOG、stable=`latest` / beta=`beta`のdist-tag対応を検証し、package smokeがinstallした同一tarballを
stageする。人間が内容を確認し、2FAでapproveするまで
publicにはしない。

npmは未作成packageへTrusted Publisherを設定できずstaged publishingも受け付けないため、最初の`0.1.0`
だけはcleanなtag checkoutで検証した同一tarballを2FA付きdirect publishする。長期publish tokenは作らず、
初回公開直後にstage-only Trusted Publisherを設定して従来tokenを禁止する。詳細は`docs/releasing.md`を
source of truthとする。

## 16. Phase 1 Definition of Done

Functional:

- URLまたはcurrent branchからOpen / Draft / Closed / Merged PRを開き、登録済みPRはofflineでも状態badge付きで再表示できる。
- destination commit選択、PR全体diff、複数commit range、changed/all tree、全文、検索を利用できる。
- `Pull Request.md`は常に最後に成功した同期の最新内容だけを表示する。
- Agentがsource anchor付きWalkthroughをCLIで提示し、feedback後は同じIDのcurrent値を改善でき、人間が任意の
  referenceだけを最新HEAD上の対応箇所、または明示されたanchor fallbackとして最大二ペインのtabで検証できる。
  不要なWalkthroughは件数確認後に削除できる。
- AgentがboundedなPR-relevant behavior / review questionをcode entrypointから、またはPR-scoped file mapを
  roleに合うfactual originからoptionalなauthorial presentation付きStructureとしてCLIで提示し、
  人間が1/2-hop / AllとRelation選択を
  自由に探索し、Node / Edge anchorをexact sourceで開ける。同じsubjectの更新ではstable IDに基づく空間を
  session内で維持し、別subjectは別artifactにする。不要なStructureは件数確認後に削除できる。
- Agentが`rvw-review-compose`でPR全体または明示review subjectを調査し、PR全体ではfile-map Structureを必ず
  compositionへ含め、その制約内でWalkthrough、通常Structure、直接code readingのadaptive compositionを選び、
  通常responseで推奨入口、作成／更新URI、inclusion / exclusion / direct-code boundary、未達理由を返せる。
- PR全体、PR本文、file、line/range comment、reply、post edit/delete、resolve/reopen、sidebar、Outdatedが機能し、
  postはsafe GFM、repository link／相対画像、表示専用Mermaidとしてrenderされる。
- 一件／一覧／選択comment参照をcopyし、Codex / Claude Codeへ同じ`rvw` Skillを配置してCLIで解決・返信できる。
- Agentは登録済みPRの未解決commentをCLIから発見し、個別取得後に対応できる。
- sync後のreplyをGitHub head commitへ関連付け、UIのpollで更新を表示する。
- force-push前のsource commitを保持し、resetが削除件数を示して明示確認後に再構築する。
- UTF-8、CRLF、binary、large file、symlink、submodule、empty fileを規定どおり扱う。

Quality:

- API/CLI validationとmigrationがあり、Git commandへshell interpolationを使わない。
- `pnpm install --frozen-lockfile`、check、unit/integration、E2E、build、package smokeが成功する。
- CIはquality、unit/integration、実測時間で配分した8つの独立したE2E shardを並行実行する。
  shard内は1 worker・file単位の順序を維持し、新規fileも自動検出する。required check `test` は
  quality・unit/integration・全shardの成功時のみ通す。詳細・再実行方法は`ci.md`を参照。
- Phase 1完了時点のpackageは`name: rvw`かつ`private: true`で、CIからnpm publishしない。
- README、一次仕様、decisions、CLI protocol、5つのbundled Skillが同じ利用者モデルを説明する。

Manual acceptance:

1. 実PRを開き、最新`Pull Request.md`から変更の意図を確認する。
2. 変更fileを入口に全文、all files、検索を使い、関連するdiff外fileまで辿って結果の実装を理解する。
3. AgentがPR-scoped file mapをStructureとしてpublishし、実在file一Node、具体的なfile dependency、diff外の
   必要source、正直なexclusionを確認する。singletonならfake Edgeがないこと、独立領域なら架空relationで
   連結していないことも確認する。
4. Agentが実装説明をWalkthroughとしてpublishし、具体的な問いから早くsourceへ入り、複数actor / state / branchが
   必要な箇所では問いに合う小さなMermaid図へ分担され、viewerの表示位置が勝手に変わらないことを確認する。
5. 人間が説明内の一部referenceとdiagram nodeだけを選び、説明tabを残したままexact codeを読む。binding非対応の
   message / transition / relationは近接するinline referenceから根拠を開く。
6. AgentがPR-relevant behaviorをentrypointとpresentation付き通常Structureとしてpublishし、thesis、authorial start、optionalな
   connected exact-Edge primary backboneが空間へ反映されても全Node / Edgeを自由に探索できることを
   確認する。人間がpassiveなNode selection、double clickのone-shot neighborhood focus、Home / Back、近傍、Allを往復しながらexact sourceを左右ペインへ開き、
   tab往復とcurrent値更新でorientationが保たれることを確認する。
7. diff外fileを含む具体的なsourceへline commentを作り、そのURIをAgentへ渡す。
8. Agentが対象sourceと周辺contextを調査し、authorizedな修正、test、commit、push、必要なPR本文更新を行う。
9. Agentが`rvw pr sync --stdin --json`でreplyを追加する。
10. Viewerでnew commitのrepository、任意のcommit range、最新PR本文、comment trackingを読み直してresolveする。

ここまで手動DB編集、内部ID入力、独自の版取り込み操作なしで完了する。

## 17. 変更してはいけない判断

- review version、manual capture、version summaryを再導入しない
- Walkthrough revision履歴、version selector、改訂版の自動複製を追加しない
- Structure revision履歴、generic Artifact layer、comment、raw／durable座標、AI推論graphを追加しない。
  新しいgroupingやreview findingのschemaを追加しない
- PR本文履歴やPR revision selectorを追加しない
- PR本文をcommitへ擬似的にbindingしない
- Ask/AI chat/Agent spawnを追加しない
- Agentにbrowser tabやscroll位置を操作させない
- unresolved/resolved以外のcomment stateを追加しない
- Skill-less fallback、GitHub comment syncを追加しない
- changed filesやdiffだけをrepository readingの境界にしない
- ORM、monorepo、Electron/Tauri、Dockerを導入しない
- live browser stateをAgent protocolへ入れない

変更が本当に必要な場合は、問題、代替案、選択、trade-offを`docs/decisions.md`へ記録する。

### Static artifact assets

Walkthrough remains the domain object. Migration 026 adds an owned BLOB asset table with cascading deletion; document/references/assets update atomically. Optional publish/update `assets` is bounded and MIME/signature checked. Omission preserves, explicit arrays replace; existing path bytes are immutable. The viewer obtains hash-checked assets through the existing PR security boundary, never arbitrary URLs. Standalone HTML keeps its document structure and CSS selectors. CSS-tree parses styles/declarations/resource values; only typed bundled URLs and internal SVG fragments are permitted. HTML uses full pane width and artifact-owned design, with font load layout refresh. Detailed limits, import protocol and lifecycle are in `static-artifacts.md`.

### Walkthrough reading surface

HTML中心のWalkthroughはpane幅を使い、内容の最大幅を1200pxとする。外側のpreview枠・常設toolbar・追加の内側paddingは設けない。
著者の本文layoutを保ち、HTMLを必ず独立したvisual cardへ分割することは要求しない。comment操作は小さなcontextual iconとし、
keyboard focusとtouchでも操作できる。本文textは文字選択cursor、linkはpointer cursorを使う。
`rvw-ref:`だけは著者の一般的なlink装飾に埋もれない共通chipのchromeを適用し、通常linkと周囲のstyleは保持する。
属性と疑似要素だけでcode linkを装飾し、保存したHTML comment anchorのDOM pathとtext offsetを変えない。
