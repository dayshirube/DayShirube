```diagram
title 予約管理システム
layout flow
web "Webアプリ" @browser
api "予約 API" @azure.app-service : 空き枠を再確認し、予約を登録して通知を依頼する。
db "予約 DB" @azure.sql
mail "メール配信" @mail
group "CLIENT" web
group "CLOUD" api db mail
scene 予約成功
  web -> api : 予約申請
  api -> db : 登録
  api -> mail : 通知
```
