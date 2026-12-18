# 0.x compatibility

`rvw`は0.xの間も、外部ユーザーとAgentが依存する境界を理由なく壊さないことを目標にします。一方で、
初期設計を固定するためのstable 1.0 APIを宣言するものではありません。

互換性を意識するsurfaceは次です。

- `rvw` CLIのcommand、flag、exit status
- `rvw://comment/<uuid>`、`rvw://walkthrough/<uuid>`、`rvw://structure/<uuid>`
- `--json` responseと`rvw protocol --json`が公開するmachine protocol version / capability
- bundled `rvw` / `rvw-review-compose` / `rvw-walkthrough` / `rvw-structure` /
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

## Protocol 6: Structure Regionsの撤去

protocol 5の`presentation.regions`を公開入出力から削除します。旧CLI入力は空配列でもstrict validationで拒否し、
当時の全5 Skillはprotocol 6を要求していました。`presentation: null`、start-only、backboneあり、単一Nodeの図は有効です。
既存DBはforward migration 023で`structures.graph_json`内の当該fieldだけを除去し、専用のretired Region ID tableを
削除します。URI、sourceOid、Node／Edge／anchor、残るpresentation、コメントとWalkthroughは保持します。
Node／Edgeのtombstoneとpublish冪等性台帳も保持します。台帳はhashとStructure IDのみを持ち、旧responseは保存していません。
以前のpublish keyを異なるprotocol payloadで再送しても成功へ読み替えず、既存URIを取得して更新してください。
内部socket contractも6へ進め、旧viewerとの混在は再起動を求める既存エラーで拒否します。

## Runtime lifecycle: private socket protocol 8

`rvw` / `rvw open`は、tabをすべて閉じても動き続けるruntimeを起動し、停止には`rvw stop`を使います。
このlifecycle変更では公開Agent protocol 6とcapabilityを維持し、内部socket contractだけを7から8へ進めます。
新CLIは旧browser管理runtimeを再利用せず、protocol不一致として拒否します。更新前に起動していたruntimeは、
従来どおり全tabを閉じるか、起動端末でCtrl+Cを使って停止してから新しいrvwを起動してください。
新しい`rvw stop`は旧runtimeのPIDを強制終了しません。DBの手動削除やresetは不要です。

## Protocol 7: 投稿ごとの変更許可

comment post出力へ`allowChanges`を追加し、watch eventは投稿だけでなくpermission変更も通知する。
`comment.changePermission` capabilityを追加し、当時の全5 Skillはprotocol 7を要求した。旧Skillがtask-wideの
編集許可を投稿単位の許可として扱わないよう、旧protocolとの混在を拒否する。
内部socketは9へ進め、旧runtimeは停止・再起動する。既存postの変更許可はmigration 027でfalseにする。
watch cursorのsequenceは保持する。旧watch task stateは回収・予約解放に使えるが、新規claimは拒否する。
新規watch taskはmode指定を受け付けず、投稿ごとの許可だけを使う。

## Protocol 8 での GitHub Artifact コメント

`comment get` と `comment list` が返す `comment.target.kind` に `github-artifact` が加わります。
既存のコメントを読むだけでもこの値を受け取るため、従来の対象だけを許可するクライアントは更新が必要です。
全5 Skill は公開 protocol 8 を要求します。対象の詳細は [CLI protocol](cli-protocol.md) を参照してください。

内部 socket protocol は10です。旧クライアントと新しい runtime、またはその逆の組み合わせでは、
処理を始める前に `STALE_PROTOCOL` を返します。更新前の CLI で `rvw stop` を実行し、CLI と
Skill を更新してから `rvw open` で起動してください。migration 029 と 030 は既存のコメント、
HTML の位置情報、投稿ごとの変更許可を保持します。
