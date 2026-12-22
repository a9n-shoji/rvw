# 0.x compatibility

`rvw`は0.xの間も、外部ユーザーとAgentが依存する境界を理由なく壊さないことを目標にします。一方で、
初期設計を固定するためのstable 1.0 APIを宣言するものではありません。

互換性を意識するsurfaceは次です。

- `rvw` CLIのcommand、flag、exit status
- `rvw://comment/<uuid>`、`rvw://walkthrough/<uuid>`
- `--json` responseと`rvw protocol --json`が公開するmachine protocol version / capability
- bundled `rvw` / `rvw-review-compose` / `rvw-walkthrough` /
  `rvw-watch-comments` SkillとCLI protocolの組み合わせ
- user dataを新しいversionへ引き継ぐforward migration

machine-readable contractへbreaking changeが必要な場合はprotocol versionを進め、同梱Skillと文書を同じ
releaseで更新します。0.x releaseではCLIやschemaが変わる可能性があるため、自動化側はprotocol versionと
capabilityを確認してください。

最初のpublic compatibility contractはprotocol version 1です。公開前に使用した内部version番号は
互換性保証の対象外であり、現在のschemaを過去のversion 1へ戻すことを意味しません。public release後は
version番号を再利用せず、breaking changeのたびに単調増加させます。

次はpublic APIではありません。

- `src/`内moduleの直接import
- SQLite table、column、migration fileを直接操作すること
- OS user data directory内の内部layout
- `refs/rvw/`を利用者が直接編集すること

SQLiteとGit refはrvwが管理します。downgrade互換や、手作業で変更したDB/refの修復は保証しません。
正式な復旧経路は[利用ガイド](usage.md#最後の復旧手段prをリセットする)とCLIが案内する`rvw pr reset`です。

## Protocol 9 への更新

サーバーが起動中の場合は、更新前に旧版の `rvw stop` で停止してください。
**更新後、初めてデータベースを開くと、保存済みの Structure はすべて削除されます。**
`rvw doctor` でも migration 031 が実行され、専用テーブルと更新カウンターが削除されます。
Walkthrough への自動変換はありません。登録済みの PR、コメント、Walkthrough と同梱アセット、
保持済みの Git 参照は残ります。

`rvw structure`、`structure.*` capability、`rvw://structure/<uuid>`、PR 一覧の `structureCount`、
リセット件数の `structures` は廃止しました。自動化ではこれらの操作と出力への依存を外してください。
責務や依存関係を説明したい場合は、Walkthrough 内にコード参照付きの表や図を置けます。

公開 protocol は 9、内部 socket protocol は 12 です。CLI と同梱の 4 つの Skill を
更新してから `rvw open` で起動してください。異なる socket protocol の組み合わせは処理前に
`STALE_PROTOCOL` で拒否します。新しい installer は、以前にインストールした `rvw-structure` を
自動削除しません。独自の変更を確認したうえで、必要に応じて Skill の配置先から取り除いてください。

migration 032 で GitHub Artifact のコメント対象に任意の `selection` を追加しました。
既存の全体コメントは変更されません。旧版の CLI は選択コメントを読み取れないため、
内部 socket protocol を 11 から 12 に更新しました。

## 過去の変更

### Runtime lifecycle: private socket protocol 8

`rvw` / `rvw open`は、tabをすべて閉じても動き続けるruntimeを起動し、停止には`rvw stop`を使います。
このlifecycle変更では公開Agent protocol 6とcapabilityを維持し、内部socket contractだけを7から8へ進めます。
新CLIは旧browser管理runtimeを再利用せず、protocol不一致として拒否します。更新前に起動していたruntimeは、
従来どおり全tabを閉じるか、起動端末でCtrl+Cを使って停止してから新しいrvwを起動してください。
新しい`rvw stop`は旧runtimeのPIDを強制終了しません。DBの手動削除やresetは不要です。

### Protocol 7: 投稿ごとの変更許可

comment post出力へ`allowChanges`を追加し、watch eventは投稿だけでなくpermission変更も通知する。
`comment.changePermission` capabilityを追加し、当時の全5 Skillはprotocol 7を要求した。旧Skillがtask-wideの
編集許可を投稿単位の許可として扱わないよう、旧protocolとの混在を拒否する。
内部socketは9へ進め、旧runtimeは停止・再起動する。既存postの変更許可はmigration 027でfalseにする。
watch cursorのsequenceは保持する。旧watch task stateは回収・予約解放に使えるが、新規claimは拒否する。
新規watch taskはmode指定を受け付けず、投稿ごとの許可だけを使う。

### Protocol 8 での GitHub Artifact コメント

`comment get` と `comment list` が返す `comment.target.kind` に `github-artifact` が加わります。
既存のコメントを読むだけでもこの値を受け取るため、従来の対象だけを許可するクライアントは更新が必要です。
当時の全5 Skill は公開 protocol 8 を要求していました。対象の詳細は [CLI protocol](cli-protocol.md) を参照してください。

内部 socket protocol は 10 に更新されました。migration 029 と 030 は既存のコメント、
HTML の位置情報、投稿ごとの変更許可を保持します。
