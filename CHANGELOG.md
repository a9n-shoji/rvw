# Changelog

公開releaseごとの利用者向け変更を記録します。package versionとAgent向けprotocol versionは独立して
管理し、machine contractのbreaking changeはprotocol versionにも明記します。

## [Unreleased]

## [0.20.0] - 2026-12-19

### Added

- コメント監視中に同じスレッドで質問を続けると、コードや参照資料、会話に変更がなく、前回の担当が空いている場合は、調査済みの内容を引き継いで短く回答します。追加のモデルAPIキーは不要です。
- 回答を待たずに次の質問を送れます。別々に受け付けた質問には、調査が終わった順にそれぞれの「確認中」の欄で回答します。

### Changed

- 同梱の `rvw-watch-comments` Skillは新しいコメントを100ミリ秒間隔で確認します。調査中に質問や参照資料が変わった場合は回答の自動投稿を止め、監視担当が再確認します。CLIとSkillの更新後、起動中のサーバーを再起動して監視を再開してください。

### Fixed

- 再試行や監視の再開時に、編集済みの投稿や保存済みの回答が「確認中」に戻る問題を修正しました。受付投稿が削除されても、ほかの質問の監視を続けます。
- 停止操作が重なったときに、監視担当が受け取り済みの調査結果を保存できないことがある問題を修正しました。

## [0.19.0] - 2026-12-19

### Removed

- Structureの閲覧、作成、ファイルからの逆引き、エクスポート、CLI・API、同梱の `rvw-structure` Skillを廃止しました。CLIプロトコルは9、内部ソケットは11です。
- サーバーが起動中の場合は、更新前に旧版の `rvw stop` で停止してください。**更新後、初めてDBを開くと保存済みのStructureがすべて削除されます。** コメントとWalkthroughは保持されます。更新後は同梱Skillを入れ替え、残った旧Skillを手動で整理してください。

### Changed

- PR全体の説明を依頼したときも、コードを直接読むだけで十分なら解説を作りません。ファイル間の依存や責務の分担は、必要に応じてWalkthroughの図表とコード参照で説明します。

## [0.18.1] - 2026-12-19

### Security

- `@hono/node-server` を2.1.13に更新しました。静的ファイルの送信開始時にエラーが起きても、ローカルサーバーがブラウザにエラーの詳細を返さないようにしました。

## [0.18.0] - 2026-12-19

### Added

- エクスプローラーのArtifactsからGitHub PRのHTML・Markdownレポートや添付を開き、文書全体にローカルコメントを残せるようにしました。
- 添付とリポジトリ内のPDFを縦スクロールで読めるようにしました。変更されたPDFは変更前後を並べて表示できます。

### Changed

- Artifactコメントの追加に伴い、公開CLIプロトコルを8、内部ソケットを10に更新しました。旧版の `rvw stop` でサーバーを停止してからCLIと利用中のSkillを更新してください。
- `rvw pr reset` の事前確認と削除結果に、ローカルに保存したGitHub Artifactの件数を加えました。

### Fixed

- GitHubのオーナー名やリポジトリ名の大文字・小文字が変わっても、既存のPRとコメントを引き継いで同期できるようにしました。
- 文書ごとに返信の下書きを保持し、PR本文が更新されたときに表示へ反映されるようにしました。
- 検索の中断時にGitの処理も停止し、結果をすべて読み取れた場合に誤って省略を表示する問題を修正しました。
- コメント監視の終了処理とサーバーの同時停止を改善しました。

### Security

- Vite、Hono、DOMPurifyなどの依存関係を更新し、既知の脆弱性に対応しました。

## [0.17.0] - 2026-11-03

### Added

- HTML Walkthroughのコメントマークから、その位置の近くでスレッドを開き、返信・編集・解決できるようにしました。閉じるボタンやEscで閉じると元のマークへフォーカスが戻ります。

## [0.16.0] - 2026-11-02

### Changed

- コメント監視で、変更許可がオフでも依頼に応じたrvw内のWalkthrough・Structure・同梱アセットの作成／更新を行えるようにしました。コードやGitHubの変更には引き続き投稿ごとの許可が必要です。

## [0.15.2] - 2026-11-02

### Fixed

- ウォークスルーへのコメントを `rvw comment get` で取得する際、`assets` が未認識キーとして拒否される不具合を修正しました。
- 「この依頼に伴う変更を許可」は新規投稿・返信の送信前だけ表示し、投稿後と編集時には表示しないようにしました。

## [0.15.1] - 2026-11-01

### Security

- ローカルViewerの画面埋め込みを拒否し、CSPで外部通信とインラインスクリプトなどを制限しました。HTML・Mermaidと同梱画像・フォントの表示は維持しています。
- HTTP APIのリクエスト本文をJSON解析前に8 MiBへ制限し、コメント参照配列にも200件の上限を適用しました。

## [0.15.0] - 2026-11-01

### Added

- 画像やWOFF2フォントを同梱した静的HTMLウォークスルーの作成と、本文・図の位置を指定したコメントに対応しました。
- コメントや返信ごとに、その依頼に伴うコードやArtifactの変更を許可できるようにしました。許可は既定でオフです。
- Closed / MergedのPull Requestも新規登録できるようにしました。

### Changed

- コメント監視で変更を伴う処理をPRごとに直列化し、別PRの処理や調査を並行できるようにしました。公開Agent protocolは7へ更新されています。Skillの再インストールと旧runtimeの再起動が必要です。
- HTMLウォークスルーの読み幅、コード参照、コメント操作、文字選択時の可読性を改善しました。

## [0.14.1] - 2026-10-31

### Fixed

- 複数の `rvw stop` を同時に実行した際、別の停止要求が先にサーバーを閉じると終了確認エラーになる競合を修正しました。応答を受け取れなかった場合は、元の owner と socket が消えたことを確認して正常終了します。

## [0.14.0] - 2026-10-31（公開前検証で停止・npm 未公開）

### Added

- 起動中のローカルサーバーを明示的に停止する `rvw stop` / `rvw stop --json` を追加。同じ保存先のサーバーだけを対象とし、既に停止していれば正常終了します。

### Changed

- `rvw` / `rvw open` で起動したサーバーは、ブラウザのタブをすべて閉じても動き続けるように変更。再びコマンドを実行すると同じサーバーとURLを再利用します。
- 通常起動はサーバーの準備とブラウザ起動の成功後に端末へ戻り、ブラウザからの最初の接続を待たなくなりました。
- `--no-open` で既存サーバーを使う場合はURLを表示して終了します。新規サーバーを起動する場合は引き続き端末に接続し、Ctrl+Cまたは `rvw stop` で停止します。

### Fixed

- 同梱依存関係の DOMPurify、KaTeX、Zod、Hono Node adapter を更新し、既知のセキュリティアドバイザリに対応しました。

## [0.13.0] - 2026-10-18

### Added

- 引数なしの`rvw`で登録済みPull Requestの一覧をブラウザで開けるようにしました。リポジトリ外や未登録の環境からも起動できます。

### Changed

- 一覧起動時はPRの検出やGit/GitHubへの問い合わせを行わず、既存の`rvw open [PR]`は従来どおり利用できます。
- 内部のviewer起動protocolを7へ更新しました。公開Agent protocolは6のままです。

## [0.12.0] - 2026-10-05

### Added

- 複数のPull Requestを横断するコメント一覧を追加。コメントの本文、対象PR、解決状態をまとめて確認できます。
- コメント一覧から返信し、対象のコード位置へ移動できるようにしました。

## [0.11.0] - 2026-10-02

### Added

- PR一覧にアーカイブ・解除と、既定ONの「アーカイブ済みを非表示」を追加。Closed / Mergedの絞り込みと独立して利用できます。
- 独自Skillから操作できる`rvw pr archive`、`rvw pr unarchive`、`rvw pr list`と対応APIを追加。Machine protocolは6を維持し、`pullRequest.archive`と`pullRequest.list`を追加。

### Changed

- アーカイブ状態はローカルDBへ保存し、同期・reset後も維持。アーカイブ済みでも直接閲覧・コメントを継続できます。同梱Skillによる自動アーカイブは行いません。
- 最終ページが空になった場合の自動補正はブラウザ履歴を置き換え、「戻る」がループしないようにしました。

## [0.10.0] - 2026-09-23

### Added

- レビュー中のcode参照から、TypeScript、TSX、JavaScript、Rubyの定義・参照候補をcommit固定で探索できるcode navigationを追加。

### Removed

- ブラウザ通知の設定・権限要求・テスト通知・Agent投稿の通知処理を撤去。コメントのpollingとwatch／Monitor連携は維持。
- StructureのRegions表示・所属・配置・export・生成指示を撤去。通常Graph、Guide、thesis／start／backboneは維持。

### Changed

- Machine protocolを6へ更新。旧`presentation.regions`入力は拒否し、既存保存データはmigration 023でGraphを保ったまま移行。

## [0.9.0] - 2026-09-20

### Changed

- Agentが修正をpushした後にGitHub上のPull Requestを同期し、push済みcommitが最新headへ含まれることを確認してから完了を報告するようにした
- review compositionとWalkthroughで、入口の前提、追跡する一件、重要な受け渡し、終了点を保った説明を作るguidanceへ改善
- `rvw-watch-comments`をClaude Codeで使う場合、background shellやpollingではなくMonitor toolで継続監視する手順へ変更
- READMEと利用ガイドを初回利用者向けに再構成し、実画面の操作例を追加

### Fixed

- 外部Agentからreplyが届いた際、Markdown Preview内で編集中のcomment editorが再マウントされ、未保存内容とfocusが失われる問題を修正

## [0.8.1] - 2026-09-14

### Changed

- コメント対象とコメント内のcode参照を、現在選択中のcommitへ安全に配置できる場合はその比較documentで直接開き、変更・削除・曖昧な場合は投稿時点のsourceへfallbackするようにした

### Fixed

- 承認後にコメントのみのreviewが追加されたPull Requestで、GitHub上の現在の承認数が0件として表示される問題を修正

## [0.8.0] - 2026-09-13

### Added

- 保存済みWalkthroughをCLIから一覧・取得し、対象の説明を再発見できる操作を追加
- Pull Request一覧に承認数を表示し、review状況を一覧上で確認できるようにした

### Changed

- Walkthroughヘッダーに最終更新日時を表示
- code参照を開いた後、元の選択範囲へ戻れる導線を追加
- Honoを4.13.7、Vitestを4.1.11へ更新し、該当する依存関係のsecurity advisoryを解消

## [0.7.1] - 2026-09-09

### Changed

- Structure Node右下の近傍フォーカスbuttonを、マウス操作ではNode hover中だけ表示するよう変更。
  Nodeのdouble-click、keyboard、touchによる近傍移動は維持

## [0.7.0] - 2026-09-08

### Changed

- PR全体の`rvw-review-compose` defaultを、実在fileを1 Nodeずつsource anchorへ結ぶ必須の
  file-map Structureと、必要に応じたWalkthrough・通常Structure・直接code readingのadaptive compositionへ変更
- `rvw-walkthrough`を具体的な問いからcode確認とmental-model更新を繰り返す読解pathとして明確化し、
  interaction、state、branch等を文章から再構築させる場合は問いに合うMermaid図を標準的に選ぶauthoring guidanceを追加
- `rvw-structure`に、bounded behavior mapとは別のPR-scoped file responsibility / dependency map用途を追加。
  generic architecture inventory、新しいArtifact kind、schema、Viewer modeは追加しない

## [0.6.0] - 2026-09-07

### Added

- 通知permissionの状態表示と、Agentのcomment更新経路を介さずbrowser / OS通知を確認できるテスト通知
- PR全体または明示されたreview subjectを調査し、Walkthrough、Structure、直接code readingから必要最小限の
  構成を選ぶCodex / Claude Code共通のbundled `rvw-review-compose` Skill
- Structureへthesis、attention start、optionalなconnected exact-Edge primary backbone、stable IDとresponsibility
  summaryを持つunorderedなnamed comprehension regionからなるoptionalなauthorial `presentation`を追加。raw座標を保存せず、spatial organizerが
  ある時だけcanonical配置をauthoringし、start-onlyではtopology配置のままGuide、focus、visual cue、exportへ
  説明意図を伝えられる
- Structure Viewerへ折り畳み可能なGuide、Home / Backによるfocus navigation、clickableなRegion framing、
  backbone salienceとfocus-hop attentionの分離、complete extentを保つsemantic zoomを追加
- protocol version 5と`structure.presentation` capability

### Changed

- `rvw open`の新規runtimeを既定で`127.0.0.1:43117`へ固定し、起動をまたいでorigin-scopedな通知permissionと
  設定を維持。空きportの自動選択は明示的な`--port 0`へ変更
- comment watcherのauthorityをshared rvw database上のgenerationとしてdurable化し、
  `comment.watchOwnership` capabilityでpreflightする。repository単位のwriter reservationで異なるtask / processの
  Git writerを直列化し、generationを持たないlegacy task stateは再初期化と明示的なactivateを必須に変更
- `rvw-walkthrough`と`rvw-structure`を一つのbounded Artifactを作るproducerとして明確化し、上位composerの
  subject、review question、scope、inclusion / exclusionを優先しながら、`mustEstablish`、suggested origin / relation /
  invariantはcommit済みsourceで独立に検証し、各representationの拒否境界を維持
- review composerからproducerをcanonical名と各hostのnative Skill mechanismでloadし、Codex / Claude Code固有の
  user-facing invocation記法を共有runtime contractにしないfail-closedな委譲へ変更
- Structure preview / publish / updateはrequired nullableな`presentation`を受け取る。旧`graph_json`はread時に
  `null`へnormalizeし、content rewriteは不要。migration 020は削除済みRegion IDのtombstoneだけを追加する
- Viewer / exportで共有するdeterministicなobstacle-aware relation routeとstable label placementへ変更し、
  exact endpointのvisible boundary portへ接続する。non-endpoint NodeへのEdge貫通とfocus変更によるlabel jumpを防ぎ、
  shared / near-coincident corridorを持つdistinct visible relation（parallel / reciprocalを含む）の実質的lane分離と
  normal-detail labelの相互非重複を保証
- Structure presentationのRegion配列と各`nodeIds`を順序を持たないsetとして扱い、stable IDでcanonical化する
- Regionを持つGraphのcanonical projectionはRegion全体をcompound chunkとして先に配置し、direct factual
  adjacency、internal crossing、boundary affinityを使って全体extentとEdge routeを抑える。backbone-onlyの
  projectionは従来のderived bandを維持する
- partial Region membershipで残るneutral Contextをfactual connected component単位のrenderer-owned compoundとして
  boundedに折り畳み、chain / bridge / fan-outをauthored Regionの全周へglobal packingすることで、12〜50 Nodeでも
  一方向へ伸びず、Regionとexact boundary relationの近くへ配置される
- Structure内のNode / Region / Context / exact Relation / source移動をbrowser historyへ統合し、Back / Forwardで
  view mode、focus、hop depth、lens、cameraを復元する
- Region frameをpane-localなchunk lensとして保持し、focusを変えずmember / internal relationをfull relevanceで
  表示。Home / Node focus / depth変更で解除し、Backでfocus / depth / cameraと一緒に復元
- 長いprimary backboneのderived bandをdeterministicなserpentine複数行へ折り返し、region envelopeの衝突を
  避けながらcanonical mapの縦方向を活用。row / layerを新しいprotocol semanticsにはしない
- bundled Skillsのprotocol preflightをversion 5へ更新

### Fixed

- 最後のviewerを閉じて再起動した際、random portによるorigin変更でAgentコメント通知が事実上リセットされる問題
- superseded watcherがauthorityを再取得できるrace、resolved / missing threadのhistorical eventがactionable workとして
  再処理される問題、別task / processのrepository writerが重複実行される問題
- Structureのfile逆引きをCmd / Ctrl+Clickした際に修飾キーが失われ、右ペインではなく左ペインへ開く問題
- 2-hop表示で遠距離のbackbone Node / Edgeだけが強いopacityを保ち、focusからの距離層を判別できない問題

## [0.5.0] - 2026-09-03

### Added

- Structure contentを保存せずcanonical projection、layout diagnostics、authoring warningsを確認できる
  `rvw structure preview --stdin --json`と`structure.preview` protocol capability
- Structure publish / update成功時に、保存済みgraphから導出したlayout authoring warningを返すfeedback loop

### Changed

- Structureのinitial projectionをpair-level topologyとSCC layeringを共有する実装へ整理し、terminal / hub originの
  predecessorをnegative rankへ展開。入力順やpresentation contentに依存しないdeterministicなrefinement、diagnostics、
  initial viewportを導入
- Structure Skillにpublish / update前のcanonical preview、factual entrypointとしてのorigin選択、短いEdge predicate、
  overlapping / nested Node anchorの再検討手順を追加
- ViewerのEdge labelをgeometryと一致する最大2行へ制限し、SVG / PNG exportでは全文を省略せずwrapして保持

### Fixed

- terminal originへ入る多数のpredecessorがoriginと同じ左端columnへ潰れ、non-forward relationと縦積みが増える問題
- Viewer向けEdge labelのellipsisがSVG / PNG exportにも流用され、standalone artifactからrelation全文が失われる回帰

## [0.4.3] - 2026-09-02

### Fixed

- 初回revision snapshotの取得中やPull Request取得中に、commitが存在するPRでも一時的に
  `PR commitがありません。`と表示される回帰
- 初回revision snapshotの取得失敗をcommitなしとして扱わず、APIの実エラーを表示するよう修正
- Pull Requestのcommit取得完了後、latest headの選択が初期化されるまでempty stateへ遷移する問題

## [0.4.2] - 2026-09-02

### Changed

- comment placementをpane／sidebar単位のbatchへ集約し、100 commentsでもrequest数とGit subprocess数を
  destination数に応じた一定量へ削減
- Pull Request本文、comment、Walkthrough、Structureのcache更新をdomainごとに分離し、無関係な更新や
  window focusでdocument、search、placement、Git commit列挙を再実行しないよう改善
- Structureのfile逆引きをrequestごとのindexへ集約し、同じsource／targetのGit処理を共有

### Fixed

- Pull Request本文更新、comment mutation、poll、repository location変更が競合した場合に、古い本文、
  comment、annotation、Git object availabilityがcacheへ残る問題
- Comments欄を閉じた際のPR全体comment draft消失、mutation直後の並び順の乱れ、500 comments超の
  placement失敗、部分的なplacement失敗から再試行できない問題

## [0.4.1] - 2026-09-01

### Added

- repository fileから、そのfileをNode sourceとして参照するStructureをrename-awareに逆引きし、対応Nodeへ
  閲覧状態を維持したまま移動できる機能
- Structure全体を現在のNode配置のままSVGまたは2倍基準のPNGへエクスポートする機能。focus、近傍、
  viewportにかかわらず全Node、全Relation、全Edge labelを含み、画面の閲覧状態を変更しない

## [0.4.0] - 2026-09-01

### Added

- 一つの具体的なbehavior / processing flowをsource-anchored origin、stable Node / Edge ID、exact source
  anchorで提示し、1/2-hop / All、focus、pan / zoom / dragから探索できるproduction `Structure` document
- Structureのpublish / get / whole-value update / confirmation付きdeleteを行うCLI、Agent socket capability、
  SQLite migration、HTTP API、Codex / Claude Code共通の`rvw-structure` Skill
- 変更表示の原文と行番号を保ちながら、追加・削除fileを除く空白だけの変更を`…`メニューから非表示にする
  `Hide Whitespace`設定

### Changed

- 固定サイズのStructure Node内をscroll可能にし、表記ごとの余白、canvasのpan / zoom感度、source anchorの
  fallback、stale判定、明示的な再解決を改善
- light / dark themeのdiff canvas、文字、追加・削除行、gutter、inline emphasisの配色をGitHubへ合わせる
- Hide Whitespace切替時に現在のsource lineをviewportへ保持し、空白差分がすべて隠れた場合は解除方法を表示

## [0.4.0-beta.0] - 2026-08-31

### Added

- 一つの具体的なbehavior / processing flowをsource-anchored origin、stable Node / Edge ID、exact source
  anchorで提示し、1/2-hop / All、focus、pan / zoom / dragから探索できるproduction `Structure` document
- Structureのpublish / get / whole-value update / confirmation付きdeleteを行うCLI、Agent socket capability、
  SQLite migration、HTTP API、Codex / Claude Code共通の`rvw-structure` Skill

## [0.3.2] - 2026-08-31

### Added

- Markdown、comment、WalkthroughのMermaid図をviewportサイズのreview workspaceへ展開し、Fit・zoom・
  scroll、resizableなcomment rail、code referenceのpeekとreview画面へのnavigationを利用できる機能
- WalkthroughのMermaid bindingをflowchartとclassDiagramに加え、sequenceDiagramのparticipant / actor、
  stateDiagram-v2のstate、erDiagramのentity、architecture-betaのserviceへ拡張

### Changed

- Walkthroughのcode referenceを保存済みの最新PR headへ遅延解決し、fileが不変ならexact range、変更時は
  sourceとdestinationで一意な未変更rangeだけを対応付け。安全に特定できない場合はimmutableなsource commitへ
  fallbackし、rename / copyも一意な直接successorだけを追跡

## [0.3.1] - 2026-08-28

### Added

- Pull Request一覧を表示しただけではGitHubへ問い合わせず、Open、Draft、状態未取得の登録済みPRだけを
  明示的なbutton操作で一括status更新する機能

### Changed

- 同じdatabaseを使う通常の`rvw open`は既存runtimeへPRを追加し、同じHTTP originを再利用。並行起動でも
  owner lockをRuntime / HTTP serverより先に確定し、一つのdatabaseにつき一つのactive processへ限定
- 一括status更新のGitHub認証を操作ごとに一度だけ行い、最大4件並列・部分失敗許容で処理。Closed / Mergedを
  継続追跡対象から除外し、保存済みPRの累積件数ではなく現在のworking setに問い合わせ量を限定
- 一覧のPR titleを省略せず複数行で全文表示し、review画面のロゴをCmd / Ctrl / 中クリックで一覧を
  別tabに開けるnative linkへ変更

### Fixed

- status更新によって現在のoffsetが無効になった場合、最後の有効な一覧pageへ戻して誤ったempty stateを防止
- runtime停止時にHTTP / SQLiteを閉じるまでdatabase owner lockを保持し、新旧runtimeが一時的に重複するraceを防止
- 終了猶予中の`rvw open`をpending viewer leaseで保護し、`--no-open`で再利用したruntimeをCtrl+Cまで維持
- runtime停止中に到着した`rvw open`がowner解放後にownershipを再取得できずtimeoutするhandoff raceを防止
- `viewer.open`のPR解決中はoperation reservationを維持し、解決後からbrowser接続待ちtimeoutを開始

## [0.3.0] - 2026-08-28

### Added

- 登録済みPull RequestをGitHub更新日時順に一覧できるworkspace入口。未解決／解決済みcomment数、
  Walkthrough数、cached Open / Draft / Closed / Merged statusをofflineでも確認でき、Closed / Mergedだけを
  既定で非表示にする
- Walkthroughの`html-preview` fenced blockを、sanitized HTML / CSS / SVG、exact repository画像、theme、
  source navigation、comment、Pane Findに対応したsandboxed interactive previewとして表示

### Changed

- code referenceやcomment rangeへ移動したとき、changes viewの折りたたまれたhunkをまとめて展開し、
  長いrangeでも対象全体を表示

## [0.2.5] - 2026-08-26

### Added

- focus中のdocument paneで`Cmd/Ctrl+F`を押すと、code、Markdown、Walkthroughの描画内容を
  case-sensitive、whole-word、regular expressionの切り替え付きで検索できるVS Code風find widget
- PR本文とrepository Markdown preview内の`mermaid` fenced blockを、themeとsource-line mappingを
  保ったstrict Mermaid surfaceで描画
- final Agent commentをnative browser notificationで通知し、human post、acknowledgement、初回load、
  idempotent retryは通知対象から除外

### Changed

- expanded Comments sidebarの上端をpointerまたはkeyboardでresize可能にし、double-clickで自動配分へreset

### Fixed

- dual-pane表示でcomment / reply draftをpaneごとに分離し、refresh時も選択中のcommit rangeを保持
- watcher postのAgent provenanceを保持し、comment notificationを投稿種別に応じて正しく判定
- compound template extensionのsyntax highlightと、Markdown preview内code referenceのrange highlightを改善

## [0.2.4] - 2026-08-24

### Changed

- `rvw-watch-comments`のinvestigate-and-reply専用taskで、同じPR／repositoryの後続batchもworker capacity内で
  並列に調査・返信。保証できる場合は`max-in-flight=8`を目標とし、fix-and-pushを許可したtaskだけ従来の
  writer排他を維持

## [0.2.3] - 2026-08-21

### Added

- PR本文へ貼り付けたmodern GitHub user attachment画像を、public/private共通のlocalhost proxyで表示
- repositoryのPNG、JPEG、GIF、WebP、AVIF、SVGをexact commit固定の全文表示とold/new Split表示で閲覧
- 画像ファイルのadded、deleted、renamed、画像・非画像間の変更表示とfile-level comment

### Fixed

- 同じtask stateで`rvw-watch-comments`のwatch driverを複数起動できないようにし、二重監視と重複処理を防止

### Security

- GitHub attachment proxyを厳密な`https://github.com/user-attachments/assets/<uuid>`だけへ限定し、
  同一origin request、GitHub CLIの既存認証、10 MiB上限、magic-byte判定、`nosniff`、SVG sandbox CSPを適用
- arbitrary external image、legacy GitHub image host、unknown binary、HTML/JSON error responseは引き続き自動取得しない

## [0.2.2] - 2026-08-21

### Changed

- `rvw`と`rvw-watch-comments` Skillが具体的なcode上の結論、実装、testを投稿するとき、navigation価値のあるtyped code referenceを既定で付けるよう改善

### Fixed

- `rvw-watch-comments`が同じthreadの後続replyを処理するとき、以前の回答を確認中へ戻さず、新しい確認中replyを最終回答へ更新するよう修正
- Markdown Previewで別commentへの返信が同期されても、入力中の未送信replyとfocusを保持するよう修正

## [0.2.1] - 2026-08-20

### Added

- Agentが作成・返信・編集・同期するcomment postへ、exact commitに固定したinline code referenceを付与できるprotocol v3
- `rvw-watch-comments`向けの一括preflight、cursor-resume watch driver、pending待機、即時auto-ack

### Changed

- Walkthroughとcomment postがcode referenceのschema、検証、表示、navigationを共有
- 小規模batchの直接調査と、絶対pathのJSON fileによるworker結果回収をSkill契約へ明記
- comment / replyの64 KiB超過errorへ実際のUTF-8 byte上限を明記
- review sidebarをExplorerとCommentsの二階層へ整理し、PR本文、Walkthrough、repository fileを一つの
  file treeとして扱うよう変更
- Explorerと全文検索の切り替え時に、各viewの展開状態、検索語、scroll位置を保持

### Fixed

- Markdown previewの再描画後もtableの横scroll位置を保持
- Markdownのinline codeとcode blockでfont sizeが不揃いになる表示を修正

## [0.2.0] - 2026-08-20

### Added

- Agentが新しい未解決threadを安全なMarkdownで記録できる`comment.create` CLI capability
- Agentが既存post本文と関連commitを置き換えられる`comment.edit` CLI capability
- browserの戻る／進むで、review scopeやworkspace layoutを変えずに辿れるreading history
- PR commentを継続監視し、重複なく返信できる`rvw-watch-comments` Skill

### Changed

- reviewerの目的とrepository固有の指示に合わせて説明を組み立てるWalkthrough authoring guide
- `rvw-watch-comments`がclaim直後に確認中replyを追加し、同じreplyを最終結果へ更新するよう改善

### Fixed

- 不正なMermaidを含むcommentを表示すると、一時的なerror SVGがcomment外へ残りviewer下部を覆う問題

## [0.1.1] - 2026-08-17

### Fixed

- 大規模repositoryでファイルを開閉した際に、非表示のQuick Open候補を二乗時間で再計算してUIが停止する問題

## [0.1.0] - 2026-08-17

### Added

- GitHub Pull Requestのcommit履歴、変更箇所、repository全体を読むローカルWeb viewer
- PR本文、file、code line、Walkthroughへのローカルcommentと未解決／解決済みthread
- Git commitへ固定したMarkdown、code reference、Mermaid bindingのWalkthrough
- Codex / Claude Codeで共通利用する`rvw`と`rvw-walkthrough` Skill installer
- `rvw://`参照を扱うversioned JSON CLI protocol
- CLI、Web assets、database migrations、bundled Skillsを含むglobal-install package

### Security

- localhost限定server、Host / Origin検証、sanitized Markdown / Mermaid rendering
- runtime依存をCLIへbundleし、install時に追加のruntime dependency treeを解決しない配布形式
