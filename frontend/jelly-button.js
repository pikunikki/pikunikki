// ヘッダーのボタンを、ゼリーのようにプルプルさせる。
// カーソルが近づくと、ボタンのふちがカーソルの方へ少し吸い寄せられ、動かすとその勢いで揺れる。押すとぷるんと弾む。
// しくみ: ボタンの元の背景とふちを消し、その後ろに置いた canvas に、ふちの点をばねでつないだ形を描く。
(function () {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; // 動きを減らす設定の人には何もしない

  const SELECTOR = '.site-header-btn, .mypage-btn, .logout-btn, .nav-signup-btn';
  const PAD = 24;        // ふちが外に揺れても切れないよう、canvas をボタンより大きくする余白(px)
  const REACH = 70;      // カーソルがこの距離(px)まで近づいたら反応する
  const PULL = 10;       // カーソルの方へ吸い寄せられる最大の幅(px)
  const SPRING = 0.07;   // 元の形に戻ろうとする強さ
  const DAMPING = 0.86;  // 揺れのおさまりやすさ(1に近いほど長く揺れる)
  const RIPPLE = 0.18;   // となりの点へ揺れが伝わる強さ(ゼリーらしさ)

  const mouse = { x: -9999, y: -9999, vx: 0, vy: 0 };
  const jellies = [];
  let running = false;

  // ボタンの元の見た目(背景・ふち)を読み取る
  function readStyle(btn) {
    const cs = getComputedStyle(btn);
    return {
      fill: cs.backgroundColor,
      stroke: cs.borderTopColor,
      line: parseFloat(cs.borderTopWidth) || 0,
      radius: parseFloat(cs.borderTopLeftRadius) || 0,
    };
  }

  // 角の丸い四角(ボタンの形)のふちに、点を等間隔に並べる。点ごとに外向きの向き(法線)も持つ
  function outline(w, h, r) {
    r = Math.min(r, h / 2, w / 2);
    const straightW = w - 2 * r, straightH = h - 2 * r;
    const arc = (Math.PI / 2) * r;
    const total = 2 * straightW + 2 * straightH + 4 * arc;
    const n = Math.max(24, Math.round(total / 7));
    const pts = [];
    for (let i = 0; i < n; i++) {
      let s = (i / n) * total;
      let x, y, nx, ny;
      const corner = (cx, cy, a0) => { // 角の丸い部分
        const a = a0 + (s / arc) * (Math.PI / 2);
        nx = Math.cos(a); ny = Math.sin(a); x = cx + nx * r; y = cy + ny * r;
      };
      if (s < straightW) { x = r + s; y = 0; nx = 0; ny = -1; }                       // 上
      else if ((s -= straightW) < arc) corner(w - r, r, -Math.PI / 2);                          // 右上
      else if ((s -= arc) < straightH) { x = w; y = r + s; nx = 1; ny = 0; }                   // 右
      else if ((s -= straightH) < arc) corner(w - r, h - r, 0);                                 // 右下
      else if ((s -= arc) < straightW) { x = w - r - s; y = h; nx = 0; ny = 1; }               // 下
      else if ((s -= straightW) < arc) corner(r, h - r, Math.PI / 2);                           // 左下
      else if ((s -= arc) < straightH) { x = 0; y = h - r - s; nx = -1; ny = 0; }              // 左
      else { s -= straightH; corner(r, r, Math.PI); }                                           // 左上
      pts.push({ x, y, nx, ny, d: 0, v: 0 });
    }
    return pts;
  }

  function setup(btn) {
    const canvas = document.createElement('canvas');
    canvas.className = 'jelly-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    const j = { btn, canvas, ctx: canvas.getContext('2d'), style: readStyle(btn), pts: [], w: 0, h: 0 };
    btn.classList.add('jelly-on');
    btn.prepend(canvas);
    const resize = () => {
      j.w = btn.offsetWidth; j.h = btn.offsetHeight;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = (j.w + PAD * 2) * dpr; canvas.height = (j.h + PAD * 2) * dpr;
      canvas.style.width = j.w + PAD * 2 + 'px'; canvas.style.height = j.h + PAD * 2 + 'px';
      j.ctx.setTransform(dpr, 0, 0, dpr, PAD * dpr, PAD * dpr);
      j.pts = outline(j.w, j.h, j.style.radius);
      draw(j);
    };
    new ResizeObserver(resize).observe(btn);
    resize();
    // 押したら、ふち全体が外へぷるんと弾む
    btn.addEventListener('pointerdown', () => { j.pts.forEach((p) => { p.v += 2.2; }); wake(); });
    jellies.push(j);
  }

  // ふちの点をなめらかな曲線でつないで描く
  function draw(j) {
    const { ctx, pts, style } = j;
    ctx.clearRect(-PAD, -PAD, j.w + PAD * 2, j.h + PAD * 2);
    const xy = pts.map((p) => [p.x + p.nx * p.d, p.y + p.ny * p.d]);
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    ctx.beginPath();
    let m = mid(xy[xy.length - 1], xy[0]);
    ctx.moveTo(m[0], m[1]);
    xy.forEach((p, i) => { m = mid(p, xy[(i + 1) % xy.length]); ctx.quadraticCurveTo(p[0], p[1], m[0], m[1]); });
    ctx.closePath();
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.22)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    ctx.fillStyle = style.fill; ctx.fill();
    ctx.restore();
    if (style.line) {
      ctx.lineWidth = style.line; ctx.strokeStyle = style.stroke; ctx.lineJoin = 'round';
      ctx.save(); ctx.clip(); ctx.lineWidth = style.line * 2; ctx.stroke(); ctx.restore(); // ふちは内側に描く(元の border と同じ太さに見える)
    }
  }

  // 1コマ分、ばねの動きを進める。まだ動いていれば true
  function step(j) {
    const rect = j.btn.getBoundingClientRect();
    const sx = rect.width / j.w || 1; // ホバーで拡大されていても、ボタン内の座標に直す
    const mx = (mouse.x - rect.left) / sx, my = (mouse.y - rect.top) / sx;
    const mvx = mouse.vx / sx, mvy = mouse.vy / sx;
    const pts = j.pts, n = pts.length;
    let energy = 0;
    const acc = pts.map((p, i) => {
      const dx = mx - p.x, dy = my - p.y;
      const dist = Math.hypot(dx, dy);
      let target = 0, push = 0;
      if (dist < REACH) {
        const near = 1 - dist / REACH;                      // 近いほど 1
        const toward = dx * p.nx + dy * p.ny;               // カーソルが外側にあるほど大きい
        target = Math.max(0, Math.min(PULL, toward)) * near * near;
        push = (mvx * p.nx + mvy * p.ny) * 0.12 * near;     // カーソルを動かした勢い
      }
      const prev = pts[(i - 1 + n) % n].d, next = pts[(i + 1) % n].d;
      return (target - p.d) * SPRING + (prev + next - 2 * p.d) * RIPPLE + push;
    });
    pts.forEach((p, i) => {
      p.v = (p.v + acc[i]) * DAMPING;
      p.d += p.v;
      energy += Math.abs(p.v) + Math.abs(p.d) * 0.02;
    });
    const near = mx > -REACH && my > -REACH && mx < j.w + REACH && my < j.h + REACH;
    return near || energy > 0.02;
  }

  function frame() {
    let active = false;
    jellies.forEach((j) => { if (step(j)) active = true; draw(j); });
    mouse.vx *= 0.6; mouse.vy *= 0.6; // カーソルが止まったら勢いもなくす
    if (active) requestAnimationFrame(frame);
    else { running = false; jellies.forEach((j) => j.pts.forEach((p) => { p.d = 0; p.v = 0; })); jellies.forEach(draw); }
  }

  function wake() {
    if (running) return;
    running = true;
    requestAnimationFrame(frame);
  }

  window.addEventListener('pointermove', (e) => {
    if (mouse.x > -9999) { mouse.vx = e.clientX - mouse.x; mouse.vy = e.clientY - mouse.y; }
    mouse.x = e.clientX; mouse.y = e.clientY;
    wake();
  }, { passive: true });
  document.addEventListener('pointerleave', () => { mouse.x = mouse.y = -9999; });

  // ボタンの元の背景・ふち・影を消して、後ろの canvas に描いた形を見せる
  const css = document.createElement('style');
  css.textContent = `
    .jelly-on { position: relative; isolation: isolate; overflow: visible;
      background: transparent !important; border-color: transparent !important; box-shadow: none !important; }
    .jelly-canvas { position: absolute; left: ${-PAD}px; top: ${-PAD}px; z-index: -1; pointer-events: none; }`;

  function start() {
    const buttons = document.querySelectorAll(SELECTOR);
    if (!buttons.length) return;
    document.head.appendChild(css);
    buttons.forEach(setup);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
