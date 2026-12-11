# backend (Express + MySQL)

## セットアップ
```sql
CREATE DATABASE pikunikki CHARACTER SET utf8mb4;
CREATE USER 'pikunikki'@'localhost' IDENTIFIED BY 'change_me';
GRANT ALL ON pikunikki.* TO 'pikunikki'@'localhost';
```
```sh
cd backend
npm install
cp .env.example .env   # DB接続情報を編集
npm run db:init        # テーブル作成 + キャラ初期データ(旧スキーマのDBは email・user_code・exchanged_with_user_id・落書きの許可の列を自動追加。既存ユーザーのIDは user<番号>)
npm start              # http://localhost:3000
```

## 見本アカウント(12月1日〜11日の、かわいいイラストつき日記)
```sh
cd backend
npm run db:init        # まだなら
npm run db:sample      # 見本アカウントを作る(何度実行しても同じ状態に作り直す)
```
- ログイン: メール `kawaii@sample.local` / パスワード `kawaii1234`(ニックネーム「かわいい見本」、ユーザーID `kawaii`)
- 2026年12月1日〜11日に1日1件、`database/sample-photos/` のイラストつきの日記が入ります。画像は `uploads/sample-*.png` にコピーされます
- もう一度実行すると、見本アカウントの投稿だけを消して入れ直します(ほかのユーザーには影響しません)

## データベースの初期化(全データを消して作り直す)
ユーザー・投稿・友達などをすべて消して、最初の状態に戻します。**元に戻せません。**

管理者権限(root など)でMySQLに入り、データベースを作り直します。
```sh
mysql -u root -p
```
```sql
DROP DATABASE pikunikki;
CREATE DATABASE pikunikki CHARACTER SET utf8mb4;
```
```sh
cd backend
npm run db:init        # テーブル作成 + キャラ初期データ
rm uploads/*           # 投稿した画像も消す場合
```
- `pikunikki` ユーザーの権限はデータベースを消しても残ります。接続できなくなったら、セットアップの `GRANT` をもう一度実行してください。
- セッションも消えるので、ブラウザは自動でログイン画面に戻ります。新規登録からやり直せます。
- GitHub Pages のデモモードのデータはブラウザの localStorage にあるため、この手順では消えません。

## API(認証は httpOnly Cookie `session`)
| メソッド | パス | 内容 |
|---|---|---|
| GET | /api/characters | キャラ一覧 |
| GET | /api/users/exists?email= | メール登録済みか(新規登録の重複チェック) |
| POST | /api/register | `{nickname,email,password,character}` 登録＋ログイン。ユーザーID(8文字の英数字)はサーバーが自動で発行し、レスポンスの `userId` で返す |
| POST | /api/login | `{email,password}` |
| POST | /api/logout | |
| GET | /api/me | 自分の情報＋投稿数(要ログイン) |
| GET | /api/posts | 自分の投稿一覧(要ログイン)。`canDoodle`: その写真に落書きできるか(交換で受け取った写真は、相手が許可したときだけ) |
| POST | /api/posts | multipart: `text`(必須), `photo`(任意, 5MBまで) |
| PUT | /api/me/character | `{character}` キャラ変更 |
| PUT | /api/me/name | `{nickname}` ニックネーム変更(1〜50文字) |
| PUT | /api/me/password | `{currentPassword,newPassword}` パスワード変更。ほかの端末のログインは切れる |
| DELETE | /api/me | `{password}` 退会。投稿・友達・申請・画像も消える |
| GET | /api/friends | 友達一覧 `[{id,username,userId,character}]` |
| DELETE | /api/friends/:id | 友達削除(お互いの一覧から消える・未返事の日記交換申請も取り消し) |
| GET | /api/users/search?userId= | IDで検索(完全一致・自分以外) |
| GET | /api/friend-requests | 自分宛ての未承認の友達申請 |
| GET | /api/friend-requests/sent | 自分が送った、まだ返事のない友達申請(送った申請先) |
| POST | /api/friend-requests | `{receiverId}` 友達申請を送る |
| POST | /api/friend-requests/:id/accept | 申請を承認(友達になる) |
| POST | /api/friend-requests/:id/reject | 申請を拒否 |
| POST | /api/posts/:id/share | `{receiverId, allowDoodle}` 自分の日記の交換申請を友達に送る。`allowDoodle`: 相手に自分の写真への落書きを許可するか(省略時は許可) |
| GET | /api/shared-post-requests | 自分宛ての未返事の交換申請(`allowDoodle`: 相手があなたに落書きを許可しているか) |
| POST | /api/shared-post-requests/:id/accept | `{myPostId, allowDoodle}` 交換を承認。`myPostId` は交換に使う同じ日の自分の日記(日記が2つ以上ある日は必須、1つなら省略可)。`allowDoodle`: 相手に自分の写真への落書きを許可するか(省略時は許可) |
| POST | /api/shared-post-requests/:id/reject | 交換を拒否 |
| GET | /api/sent-share-requests | 自分が送った日記の交換申請と状態 `status`: pending(承認待ち) / accepted(交換済み) / rejected(拒否) / cancelled(ほかの友達と交換したので取り消し) |
| DELETE | /api/sent-share-requests/:postId/:receiverId | 承認待ちの交換申請を取り消す |
| PUT | /api/posts/:id/photo | multipart: `photo` 写真を落書きしたものに差しかえる。交換で受け取った写真は、相手が許可していないと 403 |

`frontend/` を静的配信しているので、`http://localhost:3000/` で開けば同一オリジンでCookieが使えます。
