// schema.sql と seed.sql を流し込む: npm run db:init
// 事前に DB とユーザーを作成しておくこと(README 参照)
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { dbConfig } = require('../config');

// 旧スキーマ(email列なし)で作成済みのDBを新スキーマに合わせる
async function migrate(conn) {
  const [cols] = await conn.query("SHOW COLUMNS FROM users LIKE 'email'");
  if (cols.length) return;
  // 既存ユーザーにはダミーのメールを振る(旧アカウントでのログインはできないので再登録が必要)
  await conn.query('ALTER TABLE users ADD COLUMN email VARCHAR(255) NULL AFTER username');
  await conn.query("UPDATE users SET email = CONCAT('legacy-', id, '@invalid.local') WHERE email IS NULL");
  await conn.query('ALTER TABLE users MODIFY email VARCHAR(255) NOT NULL, ADD UNIQUE KEY uq_users_email (email)');
  const [idx] = await conn.query("SHOW INDEX FROM users WHERE Column_name = 'username' AND Non_unique = 0");
  for (const k of idx) await conn.query('ALTER TABLE users DROP INDEX ??', [k.Key_name]);
  console.log('migrated users: added email');
}

// user_code 列がない既存DBに追加する(既存ユーザーには user<id> を振る)
async function migrateUserCode(conn) {
  const [cols] = await conn.query("SHOW COLUMNS FROM users LIKE 'user_code'");
  if (cols.length) return;
  await conn.query('ALTER TABLE users ADD COLUMN user_code VARCHAR(20) NULL AFTER username');
  await conn.query("UPDATE users SET user_code = CONCAT('user', id) WHERE user_code IS NULL");
  await conn.query('ALTER TABLE users MODIFY user_code VARCHAR(20) NOT NULL, ADD UNIQUE KEY uq_users_code (user_code)');
  console.log('migrated users: added user_code');
}

// posts に exchanged_with_user_id 列がない既存DBに追加する。
// すでに交換済みの投稿は、承認済みの交換申請(shared_posts)から相手を割り出して埋める
async function migrateExchangedUserId(conn) {
  const [cols] = await conn.query("SHOW COLUMNS FROM posts LIKE 'exchanged_with_user_id'");
  if (cols.length) return;
  await conn.query(`ALTER TABLE posts ADD COLUMN exchanged_with_user_id INT NULL AFTER exchanged_with,
    ADD CONSTRAINT fk_posts_exchanged_user FOREIGN KEY (exchanged_with_user_id) REFERENCES users(id) ON DELETE SET NULL`);
  // 申請を送った側の投稿: 相手は受け取った人
  await conn.query(`UPDATE posts p JOIN shared_posts sp ON sp.post_id = p.id AND sp.status = 'accepted'
    SET p.exchanged_with_user_id = sp.receiver_id
    WHERE p.exchanged_with IS NOT NULL`);
  // 承認した側の投稿: 申請元の投稿と同じ日の、受け取った人の交換済み投稿。相手は送った人
  await conn.query(`UPDATE posts m
    JOIN shared_posts sp ON sp.receiver_id = m.user_id AND sp.status = 'accepted'
    JOIN posts t ON t.id = sp.post_id AND DATE(t.created_at) = DATE(m.created_at)
    JOIN users s ON s.id = sp.sender_id AND s.username = m.exchanged_with
    SET m.exchanged_with_user_id = sp.sender_id
    WHERE m.exchanged_with IS NOT NULL AND m.exchanged_with_user_id IS NULL`);
  console.log('migrated posts: added exchanged_with_user_id');
}

// 落書きの許可の列がない既存DBに追加する(今までどおり「許可」にしておく)
async function migrateDoodleAllowed(conn) {
  const [p] = await conn.query("SHOW COLUMNS FROM posts LIKE 'doodle_allowed'");
  if (!p.length) {
    await conn.query('ALTER TABLE posts ADD COLUMN doodle_allowed TINYINT(1) NOT NULL DEFAULT 1 AFTER exchanged_with_user_id');
    console.log('migrated posts: added doodle_allowed');
  }
  const [s] = await conn.query("SHOW COLUMNS FROM shared_posts LIKE 'allow_doodle'");
  if (!s.length) {
    await conn.query('ALTER TABLE shared_posts ADD COLUMN allow_doodle TINYINT(1) NOT NULL DEFAULT 1 AFTER status');
    console.log('migrated shared_posts: added allow_doodle');
  }
}

(async () => {
  const conn = await mysql.createConnection({ ...dbConfig, multipleStatements: true, charset: 'utf8mb4' });
  for (const f of ['schema.sql', 'seed.sql']) {
    await conn.query(fs.readFileSync(path.join(__dirname, f), 'utf8'));
    console.log('applied', f);
  }
  await migrate(conn);
  await migrateUserCode(conn);
  await migrateExchangedUserId(conn);
  const [sharedPostColumns] = await conn.query("SHOW COLUMNS FROM shared_posts LIKE 'status'");
  if (!sharedPostColumns.length) {
    await conn.query(
      "ALTER TABLE shared_posts ADD COLUMN status ENUM('pending', 'accepted', 'rejected') NOT NULL DEFAULT 'pending' AFTER receiver_id"
    );
    console.log('migrated shared_posts: added status');
  }
  await migrateDoodleAllowed(conn);
  await conn.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
