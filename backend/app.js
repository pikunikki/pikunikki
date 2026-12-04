const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { pool, port, SESSION_DAYS } = require('./config');

const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + EXT[file.mimetype]),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, file.mimetype in EXT),
});

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use('/uploads', express.static(UPLOAD_DIR));
// 同一オリジンで配信するとCookieがそのまま使える(frontendは読み取りのみ)
app.use(express.static(path.join(__dirname, '..', 'frontend')));

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// ユーザーIDはサーバーが自動で決める(8文字・紛らわしい文字を除いた小文字英数字。検索は大文字小文字を区別しない)
const ID_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const generateUserId = () => Array.from({ length: 8 }, () => ID_CHARS[crypto.randomInt(ID_CHARS.length)]).join('');
const normalizeUserId = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

async function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query(
    'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))',
    [token, userId, SESSION_DAYS]
  );
  res.cookie('session', token, { httpOnly: true, sameSite: 'lax', maxAge: SESSION_DAYS * 864e5 });
}

const auth = wrap(async (req, res, next) => {
  const token = req.cookies.session;
  if (token) {
    const [rows] = await pool.query(
      `SELECT u.id, u.username, u.user_code, u.character_id FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > NOW()`, [token]);
    if (rows[0]) { req.user = rows[0]; return next(); }
  }
  res.status(401).json({ error: 'ログインが必要です' });
});

// 投稿を取り出すときは、交換相手の今のニックネーム(partner_name)も一緒に引く
const SELECT_POSTS = `SELECT p.*, x.username AS partner_name
  FROM posts p LEFT JOIN users x ON x.id = p.exchanged_with_user_id`;

// exchanged / fromName: 友達と内容を交換した投稿かどうかと、交換相手の名前。
// 名前は相手の今のニックネーム。相手が退会していたら、交換したときに保存した名前(exchanged_with)を使う
// canDoodle: この写真に落書きできるか(自分の写真はいつでも。交換で受け取った写真は、相手が許可したときだけ)
const canDoodlePost = (p) => !p.exchanged_with || !!p.doodle_allowed;
const toPost = (p) => ({
  id: p.id,
  text: p.text,
  photo: p.photo_path ? '/uploads/' + p.photo_path : null,
  date: p.created_at,
  exchanged: !!p.exchanged_with,
  fromName: p.exchanged_with ? (p.partner_name || p.exchanged_with) : null,
  canDoodle: !!p.photo_path && canDoodlePost(p),
});

// 落書きの許可。送られてこなければ、今までどおり「許可」
const allowDoodleOf = (body) => (body?.allowDoodle === false ? 0 : 1);

app.get('/api/characters', wrap(async (req, res) => {
  const [rows] = await pool.query('SELECT id, emoji, name FROM characters ORDER BY id');
  res.json(rows);
}));

// 新規登録画面の重複チェック用
app.get('/api/users/exists', wrap(async (req, res) => {
  const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
  const [rows] = await pool.query('SELECT 1 FROM users WHERE email = ?', [email]);
  res.json({ exists: rows.length > 0 });
}));

// 新規登録(キャラ選択まで終えた後に呼ぶ)
app.post('/api/register', wrap(async (req, res) => {
  const { nickname, email, password, character } = req.body || {};
  if ([nickname, email, password, character].some((v) => typeof v !== 'string'))
    return res.status(400).json({ error: '入力が不正です' });
  const name = nickname.trim();
  const mail = email.trim().toLowerCase();
  if (!name || name.length > 50) return res.status(400).json({ error: 'ニックネームは1〜50文字です' });
  if (!EMAIL_RE.test(mail) || mail.length > 255) return res.status(400).json({ error: 'メールアドレスが不正です' });
  if (password.length < 4 || password.length > 72) return res.status(400).json({ error: 'パスワードが不正です' });
  const [chars] = await pool.query('SELECT id FROM characters WHERE id = ?', [character]);
  if (!chars[0]) return res.status(400).json({ error: 'キャラクターが不正です' });
  const hash = await bcrypt.hash(password, 10);
  // IDが偶然重複したら作り直す
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateUserId();
    try {
      const [r] = await pool.query('INSERT INTO users (username, user_code, email, password_hash, character_id) VALUES (?, ?, ?, ?, ?)',
        [name, code, mail, hash, character]);
      await createSession(res, r.insertId);
      return res.status(201).json({ username: name, userId: code, character });
    } catch (e) {
      if (e.code !== 'ER_DUP_ENTRY') throw e;
      if (!String(e.message).includes('uq_users_code')) return res.status(409).json({ error: 'このメールアドレスは登録済みです' });
    }
  }
  throw new Error('user id generation failed');
}));

app.post('/api/login', wrap(async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string')
    return res.status(400).json({ error: '入力が不正です' });
  const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email.trim().toLowerCase()]);
  const u = rows[0];
  if (!u || !(await bcrypt.compare(password, u.password_hash)))
    return res.status(401).json({ error: 'メールアドレスまたはパスワードが違います' });
  await createSession(res, u.id);
  res.json({ username: u.username, character: u.character_id });
}));

app.post('/api/logout', wrap(async (req, res) => {
  if (req.cookies.session) await pool.query('DELETE FROM sessions WHERE token = ?', [req.cookies.session]);
  res.clearCookie('session');
  res.json({ ok: true });
}));

// マイページ・ホーム用: ユーザー情報と投稿数
app.get('/api/me', auth, wrap(async (req, res) => {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM posts WHERE user_id = ?', [req.user.id]);
  res.json({ username: req.user.username, userId: req.user.user_code, character: req.user.character_id, postCount: n });
}));

// キャラ変更(マイページ)
app.put('/api/me/character', auth, wrap(async (req, res) => {
  const character = typeof req.body?.character === 'string' ? req.body.character : '';
  const [chars] = await pool.query('SELECT id FROM characters WHERE id = ?', [character]);
  if (!chars[0]) return res.status(400).json({ error: 'キャラクターが不正です' });
  await pool.query('UPDATE users SET character_id = ? WHERE id = ?', [character, req.user.id]);
  res.json({ character });
}));

// パスワードが本人のものか確かめる(プロフィール編集の確認用)
async function checkPassword(userId, password) {
  if (typeof password !== 'string') return false;
  const [[u]] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [userId]);
  if (!u) return false;
  return bcrypt.compare(password, u.password_hash);
}

// ニックネーム変更(マイページ)
app.put('/api/me/name', auth, wrap(async (req, res) => {
  const name = typeof req.body?.nickname === 'string' ? req.body.nickname.trim() : '';
  if (!name || name.length > 50) return res.status(400).json({ error: 'ニックネームは1〜50文字です' });
  await pool.query('UPDATE users SET username = ? WHERE id = ?', [name, req.user.id]);
  res.json({ username: name });
}));

// パスワード変更(マイページ)。今のパスワードで本人確認し、ほかの端末のログインは切る
app.put('/api/me/password', auth, wrap(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof newPassword !== 'string' || newPassword.length < 4 || newPassword.length > 72)
    return res.status(400).json({ error: '新しいパスワードが不正です' });
  if (!(await checkPassword(req.user.id, currentPassword)))
    return res.status(403).json({ error: '今のパスワードが違います' });
  const hash = await bcrypt.hash(newPassword, 10);
  await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [hash, req.user.id]);
  await pool.query('DELETE FROM sessions WHERE user_id = ? AND token <> ?', [req.user.id, req.cookies.session]);
  res.json({ ok: true });
}));

// 退会(マイページ)。パスワードで本人確認してから、ユーザーを消す。
// 投稿・セッション・友達・申請は外部キーの ON DELETE CASCADE で一緒に消える
app.delete('/api/me', auth, wrap(async (req, res) => {
  if (!(await checkPassword(req.user.id, req.body?.password)))
    return res.status(403).json({ error: 'パスワードが違います' });
  const [photos] = await pool.query('SELECT photo_path FROM posts WHERE user_id = ? AND photo_path IS NOT NULL', [req.user.id]);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // 交換した相手の日記には、退会したとわかる名前を残す(ユーザー番号は外部キーで NULL になる)
    await conn.query(
      `UPDATE posts SET exchanged_with = CONCAT(LEFT(?, 44), '(退会済み)') WHERE exchanged_with_user_id = ?`,
      [req.user.username, req.user.id]
    );
    await conn.query('DELETE FROM users WHERE id = ?', [req.user.id]);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  // 自分の投稿の画像ファイルも消す(消せなくても退会は完了しているので無視)
  for (const { photo_path } of photos) fs.unlink(path.join(UPLOAD_DIR, path.basename(photo_path)), () => {});
  res.clearCookie('session');
  res.json({ ok: true });
}));

app.get('/api/friends', auth, wrap(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT u.id, u.username, u.user_code AS userId, u.character_id AS \`character\`
     FROM friendships f
     JOIN users u ON u.id = f.friend_id
     JOIN friendships reciprocal
       ON reciprocal.user_id = f.friend_id
      AND reciprocal.friend_id = f.user_id
     WHERE f.user_id = ?
     ORDER BY u.username`,
    [req.user.id]
  );

  res.json(rows);
}));

// 友達削除(マイページ)。お互いの友達一覧から消える。
//   ・友達申請の記録も消す(残っていると、もう一度申請したときに「申請済み」になるため)
//   ・2人の間の、まだ返事をしていない日記の交換申請も取り消す(交換済みの日記はそのまま)
app.delete('/api/friends/:id', auth, wrap(async (req, res) => {
  const friendId = Number(req.params.id);
  if (!Number.isInteger(friendId) || friendId <= 0) return res.status(400).json({ error: '入力が不正です' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.query(
      `DELETE FROM friendships
       WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)`,
      [req.user.id, friendId, friendId, req.user.id]
    );
    if (!r.affectedRows) {
      await conn.rollback();
      return res.status(404).json({ error: '友達が見つかりません' });
    }
    await conn.query(
      `DELETE FROM friend_requests
       WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)`,
      [req.user.id, friendId, friendId, req.user.id]
    );
    await conn.query(
      `DELETE FROM shared_posts
       WHERE status = 'pending'
         AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))`,
      [req.user.id, friendId, friendId, req.user.id]
    );
    await conn.commit();
    res.json({ ok: true });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

// IDで友達検索(完全一致・大文字小文字は区別しない)
app.get('/api/users/search', auth, wrap(async (req, res) => {
  const code = normalizeUserId(req.query.userId);
  if (!code) return res.json([]);
  const [rows] = await pool.query(
    `SELECT id, username, user_code AS userId, character_id AS \`character\`
     FROM users
     WHERE id <> ? AND user_code = ?`,
    [req.user.id, code]
  );
  res.json(rows);
}));

// 自分宛ての未承認の友達申請
app.get('/api/friend-requests', auth, wrap(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT fr.id, u.username, u.user_code AS userId, u.character_id AS \`character\`
     FROM friend_requests fr
     JOIN users u ON u.id = fr.sender_id
     WHERE fr.receiver_id = ? AND fr.status = 'pending'
     ORDER BY fr.created_at DESC, fr.id DESC`,
    [req.user.id]
  );
  res.json(rows);
}));

// 自分が送った、まだ返事のない友達申請(送った申請先)
app.get('/api/friend-requests/sent', auth, wrap(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT fr.id, u.username, u.user_code AS userId, u.character_id AS \`character\`
     FROM friend_requests fr
     JOIN users u ON u.id = fr.receiver_id
     WHERE fr.sender_id = ? AND fr.status = 'pending'
     ORDER BY fr.created_at DESC, fr.id DESC`,
    [req.user.id]
  );
  res.json(rows);
}));

app.post('/api/friend-requests/:id/reject', auth, wrap(async (req, res) => {
  const [r] = await pool.query(
    `UPDATE friend_requests SET status = 'rejected'
     WHERE id = ? AND receiver_id = ? AND status = 'pending'`,
    [Number(req.params.id), req.user.id]
  );
  if (!r.affectedRows) return res.status(404).json({ error: '申請が見つかりません' });
  res.json({ ok: true });
}));

app.post('/api/friend-requests', auth, wrap(async (req, res) => {
  const receiverId = Number(req.body?.receiverId);

  if (!Number.isInteger(receiverId) || receiverId <= 0) {
    return res.status(400).json({ error: '送信先が不正です' });
  }

  if (receiverId === req.user.id) {
    return res.status(400).json({ error: '自分自身には申請できません' });
  }

  const [users] = await pool.query(
    'SELECT id FROM users WHERE id = ?',
    [receiverId]
  );

  if (!users[0]) {
    return res.status(404).json({ error: 'ユーザーが見つかりません' });
  }

  const [friends] = await pool.query(
    `SELECT 1
     FROM friendships
     WHERE user_id = ? AND friend_id = ?`,
    [req.user.id, receiverId]
  );

  if (friends.length) {
    return res.status(409).json({ error: 'すでに友達です' });
  }

  try {
    await pool.query(
      `INSERT INTO friend_requests
       (sender_id, receiver_id)
       VALUES (?, ?)`,
      [req.user.id, receiverId]
    );
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: '申請済みです' });
    }
    throw error;
  }

  res.status(201).json({ ok: true });
}));

app.post('/api/friend-requests/:id/accept', auth, wrap(async (req, res) => {
  const requestId = Number(req.params.id);

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [requests] = await conn.query(
      `SELECT sender_id, receiver_id
       FROM friend_requests
       WHERE id = ?
         AND receiver_id = ?
         AND status = 'pending'
       FOR UPDATE`,
      [requestId, req.user.id]
    );

    const request = requests[0];

    if (!request) {
      await conn.rollback();
      return res.status(404).json({ error: '申請が見つかりません' });
    }

    await conn.query(
      `UPDATE friend_requests
       SET status = 'accepted'
       WHERE id = ?`,
      [requestId]
    );

    // 相手からも申請していた場合は、そちらも承認済みにする
    await conn.query(
      `UPDATE friend_requests
       SET status = 'accepted'
       WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'`,
      [request.receiver_id, request.sender_id]
    );

    await conn.query(
      `INSERT IGNORE INTO friendships
       (user_id, friend_id)
       VALUES (?, ?), (?, ?)`,
      [
        request.sender_id,
        request.receiver_id,
        request.receiver_id,
        request.sender_id,
      ]
    );

    await conn.commit();
    res.json({ ok: true });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

// 交換申請を送る(自分の未交換の投稿を、友達に)。allowDoodle: 相手に自分の写真への落書きを許可するか
app.post('/api/posts/:id/share', auth, wrap(async (req, res) => {
  const postId = Number(req.params.id);
  const receiverId = Number(req.body?.receiverId);

  if (!Number.isInteger(postId) || !Number.isInteger(receiverId)) {
    return res.status(400).json({ error: '入力が不正です' });
  }

  if (receiverId === req.user.id) {
    return res.status(400).json({ error: '自分自身には送れません' });
  }

  const [posts] = await pool.query(
    `SELECT id
     FROM posts
     WHERE id = ? AND user_id = ? AND exchanged_with IS NULL`,
    [postId, req.user.id]
  );

  if (!posts[0]) {
    return res.status(404).json({ error: '自分の投稿ではないか、すでに交換済みです' });
  }

  const [friends] = await pool.query(
    `SELECT 1
     FROM friendships f
     JOIN friendships reciprocal
       ON reciprocal.user_id = f.friend_id
      AND reciprocal.friend_id = f.user_id
     WHERE f.user_id = ? AND f.friend_id = ?`,
    [req.user.id, receiverId]
  );

  if (!friends.length) {
    return res.status(403).json({ error: '相手が友達申請を承認していないため送信できません' });
  }

  try {
    await pool.query(
      `INSERT INTO shared_posts
       (post_id, sender_id, receiver_id, status, allow_doodle)
       VALUES (?, ?, ?, 'pending', ?)`,
      [postId, req.user.id, receiverId, allowDoodleOf(req.body)]
    );
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'すでに送信済みです' });
    }
    throw error;
  }

  res.status(201).json({ ok: true });
}));

// 自分宛ての未承認の交換申請(id は申請元の投稿ID)
app.get('/api/shared-post-requests', auth, wrap(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT sp.post_id AS id, sp.sender_id AS senderId, sp.allow_doodle AS allowDoodle,
            u.username AS senderName, p.created_at AS postDate
     FROM shared_posts sp
     JOIN users u ON u.id = sp.sender_id
     JOIN posts p ON p.id = sp.post_id
     WHERE sp.receiver_id = ? AND sp.status = 'pending'
     ORDER BY p.created_at DESC, sp.post_id DESC`,
    [req.user.id]
  );
  res.json(rows.map((row) => ({
    id: row.id,
    text: '',
    photo: null,
    date: row.postDate, // 交換に出された投稿の日(同じ日の自分の投稿と交換する)
    senderId: row.senderId,
    senderName: row.senderName,
    allowDoodle: !!row.allowDoodle, // 相手が、あなたに落書きを許可しているか
    isShareRequest: true,
  })));
}));

// 自分が送った交換申請と、その後の状態(新しい順)
//   status: 'pending'(承認待ち) | 'accepted'(交換済み) | 'rejected'(拒否された)
//   ほかの友達と先に交換が成立して自動で取り消されたものは 'cancelled' として返す
app.get('/api/sent-share-requests', auth, wrap(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT sp.post_id AS postId, sp.receiver_id AS receiverId, sp.status, sp.created_at AS sentAt, sp.allow_doodle AS allowDoodle,
            p.created_at AS postDate, p.exchanged_with IS NOT NULL AS postExchanged,
            u.username AS receiverName, u.user_code AS receiverUserId, u.character_id AS receiverCharacter
     FROM shared_posts sp
     JOIN posts p ON p.id = sp.post_id
     JOIN users u ON u.id = sp.receiver_id
     WHERE sp.sender_id = ?
     ORDER BY sp.created_at DESC, sp.post_id DESC, sp.receiver_id`,
    [req.user.id]
  );
  res.json(rows.map(({ postExchanged, ...r }) => ({
    ...r,
    allowDoodle: !!r.allowDoodle,
    status: r.status === 'rejected' && postExchanged ? 'cancelled' : r.status,
  })));
}));

// 自分が送った、承認待ちの交換申請を取り消す
app.delete('/api/sent-share-requests/:postId/:receiverId', auth, wrap(async (req, res) => {
  const [r] = await pool.query(
    `DELETE FROM shared_posts
     WHERE post_id = ? AND receiver_id = ? AND sender_id = ? AND status = 'pending'`,
    [Number(req.params.postId), Number(req.params.receiverId), req.user.id]
  );
  if (!r.affectedRows) return res.status(404).json({ error: '取り消せる交換申請が見つかりません(すでに返事が来ているかもしれません)' });
  res.json({ ok: true });
}));

// 交換申請への返事。
//   reject: 拒否するだけ
//   accept: 申請元の投稿と同じ日の自分の投稿と、「日記の文章」と「写真」を入れ替える
//           body の myPostId で、交換に使う自分の投稿を選べる。
//           選ばなかった場合、同じ日の未交換の投稿が1件だけならそれを使い、2件以上なら選ぶよう求める(409)
//           入れ替え後は、お互い自分の元の内容は見えなくなる
//           body の allowDoodle で、相手に自分の写真への落書きを許可するか選べる(申請した側は申請のときに選んでいる)
app.post('/api/shared-post-requests/:id/:action', auth, wrap(async (req, res) => {
  const { action } = req.params;
  const senderPostId = Number(req.params.id);

  if (action === 'reject') {
    const [result] = await pool.query(
      `UPDATE shared_posts SET status = 'rejected'
       WHERE post_id = ? AND receiver_id = ? AND status = 'pending'`,
      [senderPostId, req.user.id]
    );
    if (!result.affectedRows) return res.status(404).json({ error: '交換申請が見つかりません' });
    return res.json({ ok: true });
  }

  if (action !== 'accept') return res.status(400).json({ error: '処理が不正です' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 自分宛ての未承認の申請か確認
    const [reqs] = await conn.query(
      `SELECT allow_doodle FROM shared_posts
       WHERE post_id = ? AND receiver_id = ? AND status = 'pending' FOR UPDATE`,
      [senderPostId, req.user.id]
    );
    if (!reqs[0]) {
      await conn.rollback();
      return res.status(404).json({ error: '交換申請が見つかりません' });
    }

    // 申請元の投稿と同じ日の、自分の未交換の投稿(交換に使える候補)
    const [sameDay] = await conn.query(
      `SELECT m.id FROM posts m
       JOIN posts t ON t.id = ?
       WHERE m.user_id = ? AND m.exchanged_with IS NULL
         AND DATE(m.created_at) = DATE(t.created_at)
       ORDER BY m.created_at DESC, m.id DESC`,
      [senderPostId, req.user.id]
    );
    if (!sameDay.length) {
      await conn.rollback();
      return res.status(409).json({ error: '同じ日にあなたの投稿がないため、承認できません' });
    }
    let myPostId;
    if (req.body?.myPostId != null) {
      myPostId = Number(req.body.myPostId);
      if (!sameDay.some((p) => p.id === myPostId)) {
        await conn.rollback();
        return res.status(400).json({ error: '交換に使えるのは、同じ日のまだ交換していないあなたの日記だけです' });
      }
    } else if (sameDay.length === 1) {
      myPostId = sameDay[0].id;
    } else {
      await conn.rollback();
      return res.status(409).json({ error: '同じ日に日記が2つ以上あります。交換に使う日記を選んでください' });
    }

    // 2つの投稿をIDの小さい順にロック(デッドロック防止)
    const [posts] = await conn.query(
      `SELECT p.id, p.user_id, p.text, p.photo_path, p.exchanged_with, u.username, u.id AS owner_id
       FROM posts p JOIN users u ON u.id = p.user_id
       WHERE p.id IN (?, ?) ORDER BY p.id FOR UPDATE`,
      [senderPostId, myPostId]
    );
    const theirs = posts.find((p) => p.id === senderPostId);
    const mine = posts.find((p) => p.id === myPostId);

    if (!theirs || !mine || mine.user_id !== req.user.id || theirs.user_id === req.user.id) {
      await conn.rollback();
      return res.status(403).json({ error: '自分の投稿を選んでください' });
    }
    if (theirs.exchanged_with || mine.exchanged_with) {
      await conn.rollback();
      return res.status(409).json({ error: 'すでに交換済みの投稿です' });
    }

    // 入れ替え: 相手の投稿には自分の内容、自分の投稿には相手の内容。
    // 落書きしてよいかは、写真の元の持ち主が決めたとおりにする
    await conn.query(
      `UPDATE posts SET text = ?, photo_path = ?, exchanged_with = ?, exchanged_with_user_id = ?, doodle_allowed = ? WHERE id = ?`,
      [mine.text, mine.photo_path, mine.username, mine.owner_id, allowDoodleOf(req.body), theirs.id]
    );
    await conn.query(
      `UPDATE posts SET text = ?, photo_path = ?, exchanged_with = ?, exchanged_with_user_id = ?, doodle_allowed = ? WHERE id = ?`,
      [theirs.text, theirs.photo_path, theirs.username, theirs.owner_id, reqs[0].allow_doodle ? 1 : 0, mine.id]
    );

    // この申請を承認済みに。内容が変わるので、2つの投稿に残っている他の保留中の申請は拒否にする
    await conn.query(
      `UPDATE shared_posts SET status = 'accepted'
       WHERE post_id = ? AND receiver_id = ? AND status = 'pending'`,
      [senderPostId, req.user.id]
    );
    await conn.query(
      `UPDATE shared_posts SET status = 'rejected'
       WHERE post_id IN (?, ?) AND status = 'pending'`,
      [senderPostId, myPostId]
    );

    await conn.commit();
    res.json({ ok: true });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

// 自分の投稿だけを返す(交換した日は、相手の内容に入れ替わった状態で返る)
app.get('/api/posts', auth, wrap(async (req, res) => {
  const [rows] = await pool.query(
    `${SELECT_POSTS}
     WHERE p.user_id = ?
     ORDER BY p.created_at DESC, p.id DESC`,
    [req.user.id]
  );

  res.json(rows.map(toPost));
}));

// 写真(任意, フィールド名 photo) + 日記本文(text)
app.post('/api/posts', auth, upload.single('photo'), wrap(async (req, res) => {
  const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
  if (!text) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: '日記を入力してください' });
  }
  const [r] = await pool.query('INSERT INTO posts (user_id, text, photo_path) VALUES (?, ?, ?)',
    [req.user.id, text, req.file ? req.file.filename : null]);
  const [[row]] = await pool.query(`${SELECT_POSTS} WHERE p.id = ?`, [r.insertId]);
  res.status(201).json(toPost(row));
}));

// 落書きした写真で、自分の投稿の写真を置き換える(フィールド名 photo)
app.put('/api/posts/:id/photo', auth, upload.single('photo'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '画像を送ってください' });
  const [[row]] = await pool.query('SELECT * FROM posts WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!row) {
    fs.unlink(req.file.path, () => {});
    return res.status(404).json({ error: '投稿が見つかりません' });
  }
  if (!canDoodlePost(row)) {
    fs.unlink(req.file.path, () => {});
    return res.status(403).json({ error: '交換した相手が、この写真への落書きを許可していません' });
  }
  await pool.query('UPDATE posts SET photo_path = ? WHERE id = ?', [req.file.filename, row.id]);
  const [[updated]] = await pool.query(`${SELECT_POSTS} WHERE p.id = ?`, [row.id]);
  res.json(toPost(updated));
}));

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ error: '画像は5MB以下にしてください' });
  console.error(err);
  res.status(500).json({ error: 'サーバーエラー' });
});

if (require.main === module) app.listen(port, () => console.log(`http://localhost:${port}`));
module.exports = app;