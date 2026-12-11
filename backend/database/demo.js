// お試しアカウントを作る: npm run db:demo
// 今月1日から今日まで、毎日1枚ずつかわいい写真つきの日記が入ったアカウントを作る。
// 何度実行しても安全(お試しアカウントの投稿と写真は作り直す)。先に npm run db:init を済ませておくこと
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const { dbConfig } = require('../config');

const DEMO = {
  email: 'demo@pikunikki.local',
  password: 'demo1234',
  nickname: 'おためし',
  userCode: 'demo_user',
  character: 'pink',
};

const PHOTO_DIR = path.join(__dirname, 'demo-photos');
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

// 写真のファイル名(番号-名前.jpg)と日記の文。日数が多いときは順番にくり返す
const DIARY = {
  cat: 'おとなりのしろねこさんが、ひなたぼっこしてた。ほっぺがピンクでかわいい！',
  dog: '公園でふわふわのわんこに会えた。しっぽをぶんぶんふってくれたよ',
  cake: 'いちごのショートケーキを食べた。いちごが3つものってて大満足',
  snowman: '今年はじめての雪！小さなゆきだるまを作ったよ',
  tree: 'お部屋にクリスマスツリーをかざった。てっぺんの星がキラキラ',
  bunny: 'ふれあいコーナーでうさぎさんをなでなで。耳がやわらかかった',
  cocoa: '寒い日はマシュマロ入りのホットココア。あったまる〜',
  penguin: '水族館でペンギンのおさんぽを見た。よちよち歩きがかわいすぎる',
  donut: 'ピンクのドーナツを買ったよ。カラフルなトッピングがうれしい',
  bear: 'くまのぬいぐるみに、リボンをつけてあげた',
  gift: '友だちへのプレゼントを選んだ。よろこんでくれるかな？',
  chick: 'ひよこのマグカップを見つけた。まんまるでかわいい',
};

// パスワードはブラウザが SHA-256 にしてから送るので、それに合わせて bcrypt する(frontend/app.js の sha256 と同じ)
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const pad = (n) => String(n).padStart(2, '0');

(async () => {
  const photos = fs.readdirSync(PHOTO_DIR).filter((f) => f.endsWith('.jpg')).sort();
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const conn = await mysql.createConnection({ ...dbConfig, charset: 'utf8mb4' });
  try {
    const hash = await bcrypt.hash(sha256(DEMO.password), 10);
    const [[found]] = await conn.query('SELECT id FROM users WHERE email = ?', [DEMO.email]);
    let userId;
    if (found) {
      userId = found.id;
      await conn.query('UPDATE users SET password_hash = ? WHERE id = ?', [hash, userId]);
      // 前回作った投稿と写真を消して作り直す
      const [old] = await conn.query('SELECT photo_path FROM posts WHERE user_id = ? AND photo_path IS NOT NULL', [userId]);
      for (const { photo_path } of old) fs.rmSync(path.join(UPLOAD_DIR, path.basename(photo_path)), { force: true });
      await conn.query('DELETE FROM posts WHERE user_id = ?', [userId]);
    } else {
      const [r] = await conn.query(
        'INSERT INTO users (username, user_code, email, password_hash, character_id) VALUES (?, ?, ?, ?, ?)',
        [DEMO.nickname, DEMO.userCode, DEMO.email, hash, DEMO.character]
      );
      userId = r.insertId;
    }

    const today = new Date();
    const y = today.getFullYear();
    const m = today.getMonth() + 1;
    for (let d = 1; d <= today.getDate(); d++) {
      const file = photos[(d - 1) % photos.length];
      const key = file.replace(/^\d+-|\.jpg$/g, '');
      const saved = crypto.randomBytes(16).toString('hex') + '.jpg';
      fs.copyFileSync(path.join(PHOTO_DIR, file), path.join(UPLOAD_DIR, saved));
      await conn.query('INSERT INTO posts (user_id, text, photo_path, created_at) VALUES (?, ?, ?, ?)',
        [userId, DIARY[key] || 'きょうもいい日だった', saved, `${y}-${pad(m)}-${pad(d)} 19:00:00`]);
    }

    console.log(`お試しアカウントに ${m}月1日〜${m}月${today.getDate()}日の日記を入れました`);
    console.log(`  メールアドレス: ${DEMO.email}`);
    console.log(`  パスワード    : ${DEMO.password}`);
  } finally {
    await conn.end();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
