# セキュリティポリシー

## 脆弱性の報告

いどばたに脆弱性を見つけたら、**公開の Issue・Pull Request・Slack には書かず**、GitHub の非公開の脆弱性報告で知らせてください。

- 報告先: [Report a vulnerability](https://github.com/digitaldemocracy2030/idobata/security/advisories/new)（リポジトリの Security タブからも開けます）
- 報告の内容は、メンテナーと報告者だけが見られます

報告には、分かる範囲で次のことを書いてください。

- 対象（いどばたビジョン `vision/` か、いどばた政策 `policy/` か。どのコンポーネント・ファイルか）
- 確かめた版か commit
- 再現の手順
- 想定される影響（誰が、何をできてしまうか）

## 対象

- `main` ブランチの最新のコードと、[v2.0 の最新の版](https://github.com/digitaldemocracy2030/idobata/releases)が対象です。**v1.0 への修正は、v2.0 で終わりました。** v1.0 を含む、それより古い版や commit は修正の対象にしません
- いどばた政策は [idobata-policy](https://github.com/digitaldemocracy2030/idobata-policy) に分けました。その脆弱性は、[idobata-policy の報告先](https://github.com/digitaldemocracy2030/idobata-policy/security/advisories/new)に知らせてください
- いどばたは、各組織がそれぞれホスティングして運営しています。特定の組織が運営している環境の設定や運用の問題は、その運営者に知らせてください。コードに原因がある場合は、ここに報告してください
- fork のコードの問題は、その fork の作者に知らせてください

## 報告を受けたあと

いどばたはボランティアのメンテナーが保守しています。返信や修正までの期間は約束できませんが、報告を受け取ったら返信し、修正と公開の時期を報告者と相談します。修正を公開するときは、報告者が望めばクレジットに名前を載せます。

---

## Reporting a vulnerability (English)

Please do not report security vulnerabilities through public issues, pull requests or Slack. Use GitHub's private vulnerability reporting instead: [Report a vulnerability](https://github.com/digitaldemocracy2030/idobata/security/advisories/new). Only the latest `main` branch and the latest v2.0.x release are supported (v2.0.x until the next version is released). v1.0.x is no longer supported. Reports in English are welcome.
