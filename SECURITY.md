# セキュリティポリシー

## 脆弱性の報告

いどばたに脆弱性を見つけたら、**公開の Issue・Pull Request・Slack には書かず**、GitHub の非公開の脆弱性報告で知らせてください。

- 報告先: [Report a vulnerability](https://github.com/digitaldemocracy2030/idobata/security/advisories/new)（リポジトリの Security タブからも開けます）
- 報告の内容は、メンテナーと報告者だけが見られます

報告には、分かる範囲で次のことを書いてください。

- 対象（いどばたビジョン `vision/` か、いどばた政策 `policy/` か。どのコンポーネント・ファイルか）
- 確かめた commit
- 再現の手順
- 想定される影響（誰が、何をできてしまうか）

## 対象

- このリポジトリの `main` ブランチの最新のコードが対象です。リリースの版は切っていないので、古い commit は修正の対象にしません
- いどばたは、各組織がそれぞれホスティングして運営しています。特定の組織が運営している環境の設定や運用の問題は、その運営者に知らせてください。コードに原因がある場合は、ここに報告してください
- fork のコードの問題は、その fork の作者に知らせてください

## 報告を受けたあと

いどばたはボランティアのメンテナーが保守しています。返信や修正までの期間は約束できませんが、報告を受け取ったら返信し、修正と公開の時期を報告者と相談します。修正を公開するときは、報告者が望めばクレジットに名前を載せます。

---

## Reporting a vulnerability (English)

Please do not report security vulnerabilities through public issues, pull requests or Slack. Use GitHub's private vulnerability reporting instead: [Report a vulnerability](https://github.com/digitaldemocracy2030/idobata/security/advisories/new). Only the latest `main` branch is supported. Reports in English are welcome.
