// 見本アカウント(12月1日〜11日に毎日かわいいイラストつきの日記を投稿)を作る: npm run db:sample
// 先に npm run db:init を済ませておくこと。何度実行しても同じ状態に作り直す(見本アカウントの投稿だけを消して入れ直す)
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const { dbConfig } = require('../config');

const SAMPLE = {
  nickname: 'かわいい見本',
  userCode: 'kawaii',
  email: 'kawaii@sample.local',
  password: 'kawaii1234',
  character: 'pink',
};
const MONTH = '2026-12';
const PHOTO_DIR = path.join(__dirname, 'sample-photos');
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

// [日, 画像, 日記]
const POSTS = [
  [1, '01-snowman.png', '12月がはじまった!朝起きたら雪がつもってて、ちいさな雪だるまをつくったよ⛄ マフラーもまいてあげた。'],
  [2, '02-cat-knit-hat.png', 'ねこちゃんにニット帽をかぶせてみたら、まんまるでかわいすぎた🐱💜 ずっとなでてたい。'],
  [3, '03-strawberry-shortcake.png', 'ごほうびにいちごのショートケーキ🍓 生クリームふわふわで、しあわせの味がした。'],
  [4, '04-bunny-scarf.png', '赤いマフラーのうさぎさんに会えた🐰 寒いけど、ほっぺがぽかぽかになった日。'],
  [5, '05-hot-cocoa.png', 'マシュマロたっぷりのココアをいれたよ☕ 湯気を見てるだけでほっとする〜。'],
  [6, '06-penguin-earmuffs.png', 'イヤーマフのペンギンさん🐧 ぴょこぴょこ歩くのがかわいくて、ずっと見てた。'],
  [7, '07-dango.png', '三色だんごを買ったよ🍡 ピンク・しろ・みどり、どれから食べるかまよっちゃう。'],
  [8, '08-christmas-tree.png', 'クリスマスツリーをかざりつけ🎄 てっぺんの星をつけたら、ぐっとクリスマスっぽくなった!'],
  [9, '09-bear-present.png', 'くまさんがプレゼントをかかえてた🎁 中身はなにかな?わくわく。'],
  [10, '10-gingerbread.png', 'ジンジャーブレッドクッキーを焼いたよ🍪 アイシングで蝶ネクタイもかいてあげた。'],
  [11, '11-hamster-mandarin.png', 'ハムスターがみかんをぎゅっ🍊 自分よりおおきいのに、はなさないのがかわいい。'],
];

(async () => {
  const conn = await mysql.createConnection({ ...dbConfig, charset: 'utf8mb4' });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  try {
    await conn.beginTransaction();
    const hash = await bcrypt.hash(SAMPLE.password, 10);
    const [[found]] = await conn.query('SELECT id FROM users WHERE email = ? OR user_code = ?', [SAMPLE.email, SAMPLE.userCode]);
    let userId;
    if (found) {
      userId = found.id;
      await conn.query('UPDATE users SET username = ?, user_code = ?, email = ?, password_hash = ?, character_id = ? WHERE id = ?',
        [SAMPLE.nickname, SAMPLE.userCode, SAMPLE.email, hash, SAMPLE.character, userId]);
      const [old] = await conn.query('SELECT photo_path FROM posts WHERE user_id = ? AND photo_path IS NOT NULL', [userId]);
      await conn.query('DELETE FROM posts WHERE user_id = ?', [userId]);
      for (const { photo_path } of old) {
        if (photo_path.startsWith('sample-')) fs.rmSync(path.join(UPLOAD_DIR, path.basename(photo_path)), { force: true });
      }
    } else {
      const [r] = await conn.query('INSERT INTO users (username, user_code, email, password_hash, character_id) VALUES (?, ?, ?, ?, ?)',
        [SAMPLE.nickname, SAMPLE.userCode, SAMPLE.email, hash, SAMPLE.character]);
      userId = r.insertId;
    }
    for (const [day, file, text] of POSTS) {
      const photo = 'sample-' + file;
      fs.copyFileSync(path.join(PHOTO_DIR, file), path.join(UPLOAD_DIR, photo));
      const date = `${MONTH}-${String(day).padStart(2, '0')} 20:00:00`;
      await conn.query('INSERT INTO posts (user_id, text, photo_path, created_at) VALUES (?, ?, ?, ?)', [userId, text, photo, date]);
    }
    await conn.commit();
    console.log(`見本アカウントを作りました: ${SAMPLE.email} / ${SAMPLE.password}(ユーザーID ${SAMPLE.userCode}・投稿 ${POSTS.length}件)`);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    await conn.end();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
