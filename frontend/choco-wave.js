// ヘッダーの垂れるチョコ(svg.choco-drip)を動かす。
//   1. いつも: 横に流れる波に合わせて、垂れた先がゆっくり伸び縮みする
//   2. カーソルが近づくと: 粘り気のあるチョコが、カーソルの方へとろーっと太く伸び、離すとねばりながらゆっくり戻る
// どちらも、パスの形(d)の点を少しずつずらして作る。上の帯に近い点はほとんど動かさず、垂れた先ほど大きく動かす。
(function () {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; // 動きを減らす設定の人には動かさない

  // ---- 1. いつもの波 ----
  const AMP = 18;         // 垂れた先の上下の揺れ幅(viewBox 160 のうちの単位)
  const PERIOD = 4200;    // 波が1周する時間(ミリ秒)
  const WAVELENGTH = 260; // 波の横の長さ(viewBox 1200 のうちの単位)

  // ---- 2. カーソルに反応する、ねっとりしたチョコ ----
  // 粘り気(粘度)の高いチョコに見せるため、
  //   ・ばねの力を弱く、抵抗を強くして、プルプル往復しないようにする
  //   ・のびるときより、戻るときをさらにゆっくりにする(ねばって、なかなか戻らない)
  //   ・となりの点と形をならして、先が細くとがらず、太くまとまって垂れる
  const REACH_X = 150;    // カーソルの左右この幅(px)のチョコが反応する
  const REACH_Y = 90;     // チョコの先からこの距離(px)下までカーソルが来たら反応する
  const PULL = 52;        // カーソルの方へ伸びる最大の長さ(viewBox の単位)
  const SPRING = 0.022;   // カーソルの方へのびる強さ(小さいほど、ゆっくりとろーっとのびる)
  const RETRACT = 0.010;  // 元の形に戻る強さ(のびるときより弱く、ねばってゆっくり戻る)
  const DAMPING = 0.72;   // 動きの抵抗(小さいほどねっとり。0.8 より下だと往復しない)
  const VISCOSITY = 0.22; // となりの点と形をならす強さ(大きいほど、太くまとまって垂れる)
  const NODE_GAP = 15;    // 揺れを計算する点の間隔(viewBox の単位)

  const VIEW_W = 1200, VIEW_H = 160;
  const DRIP_BOTTOM = 125; // チョコの先のいちばん下(viewBox の単位)

  // d を「コマンド」と「数字」に分け、数字は x, y の組として覚える(M/L/C の絶対座標だけ使っている前提)
  function parse(d) {
    const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) || [];
    const parts = [];
    let pending = null;
    tokens.forEach((t) => {
      if (/[A-Za-z]/.test(t)) { parts.push(t); return; }
      const n = Number(t);
      if (pending === null) { pending = n; return; }
      parts.push({ x: pending, y: n });
      pending = null;
    });
    return parts;
  }

  // 帯のすぐ下(y≈30)は動かさず、垂れるほど大きく動かす
  const weight = (y) => Math.max(0, Math.min(1, (y - 30) / 80));

  // 横に並べたばねの点。チョコの各点は、自分の x に近い点の揺れを受け取る(1つの svg の中のパスは同じ揺れを共有する)
  function makeNodes() {
    const n = Math.ceil(VIEW_W / NODE_GAP) + 1;
    return Array.from({ length: n }, () => ({ dx: 0, dy: 0, vx: 0, vy: 0 }));
  }

  function nodeAt(nodes, x) {
    const f = Math.max(0, Math.min(nodes.length - 1, x / NODE_GAP));
    const i = Math.floor(f), t = f - i, a = nodes[i], b = nodes[Math.min(i + 1, nodes.length - 1)];
    return { dx: a.dx + (b.dx - a.dx) * t, dy: a.dy + (b.dy - a.dy) * t };
  }

  const mouse = { x: -9999, y: -9999, vx: 0, vy: 0 };
  window.addEventListener('pointermove', (e) => {
    if (mouse.x > -9999) { mouse.vx = e.clientX - mouse.x; mouse.vy = e.clientY - mouse.y; }
    mouse.x = e.clientX; mouse.y = e.clientY;
  }, { passive: true });
  document.addEventListener('pointerleave', () => { mouse.x = mouse.y = -9999; });

  // 1コマ分、ばねを進める
  function stepNodes(svg) {
    const { nodes } = svg;
    const rect = svg.el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ux = rect.width / VIEW_W, uy = rect.height / VIEW_H; // viewBox 1単位が何px か
    const bottomPx = rect.top + DRIP_BOTTOM * uy;

    // カーソルが、チョコの上か、チョコの先の少し下にあるときだけ反応する
    let fy = 0;
    if (mouse.y > rect.top - 40 && mouse.y < bottomPx + REACH_Y) {
      fy = mouse.y <= bottomPx ? 1 : 1 - (mouse.y - bottomPx) / REACH_Y;
    }
    // チョコの先からカーソルまでの距離(viewBox の単位)。この分だけ、カーソルの方へ伸びる
    const stretch = Math.max(0, Math.min(PULL, (mouse.y - bottomPx) / uy + PULL * 0.6));

    nodes.forEach((p, i) => {
      const nx = (i * NODE_GAP) * ux + rect.left;
      const fx = Math.max(0, 1 - Math.abs(mouse.x - nx) / REACH_X);
      const f = fx * (2 - fx) * fy; // 真ん中ほど強く、ふちはなめらかに弱く
      const targetY = stretch * f;
      // のびるときは SPRING、戻るときは RETRACT(ねばって、ゆっくり戻る)
      const ky = targetY > p.dy ? SPRING : RETRACT;
      p.vy += (targetY - p.dy) * ky + (mouse.vy / uy) * 0.1 * f;   // 振っても、重たくて少ししかついてこない
      p.vx += (0 - p.dx) * RETRACT + (mouse.vx / ux) * 0.05 * f;
      p.vy *= DAMPING; p.vx *= DAMPING;
    });
    nodes.forEach((p) => {
      p.dy = Math.max(-PULL, Math.min(PULL * 1.6, p.dy + p.vy));
      p.dx = Math.max(-PULL, Math.min(PULL, p.dx + p.vx));
    });
    // 粘り: となりの点となだらかにならして、のびたところを太く丸くまとめる
    const sy = nodes.map((p) => p.dy), sx = nodes.map((p) => p.dx);
    nodes.forEach((p, i) => {
      const a = Math.max(0, i - 1), b = Math.min(nodes.length - 1, i + 1);
      p.dy += ((sy[a] + sy[b]) / 2 - sy[i]) * VISCOSITY;
      p.dx += ((sx[a] + sx[b]) / 2 - sx[i]) * VISCOSITY;
    });
  }

  function build(parts, nodes, t) {
    const phase = (t / PERIOD) * Math.PI * 2;
    return parts.map((p) => {
      if (typeof p === 'string') return p;
      const w = weight(p.y);
      if (!w) return `${p.x},${p.y}`;
      const k = (p.x / WAVELENGTH) * Math.PI * 2;
      // 2つの波を重ねて、機械っぽくない揺れにする
      const wave = Math.sin(phase - k) * 0.7 + Math.sin(phase * 0.6 - k * 0.45 + 1.3) * 0.3;
      const j = nodeAt(nodes, p.x);
      const x = p.x + j.dx * w;
      const y = p.y + wave * AMP * w + j.dy * w;
      return `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
    }).join(' ');
  }

  function start() {
    const svgs = [...document.querySelectorAll('svg.choco-drip')].map((el) => ({
      el,
      nodes: makeNodes(),
      paths: [...el.querySelectorAll('path[d]')].map((path) => ({ path, parts: parse(path.getAttribute('d')) })),
    }));
    if (!svgs.length) return;
    // 伸びたチョコが svg の枠(viewBox の高さ160)より下まで届いても、切れずに見えるようにする
    svgs.forEach(({ el }) => { el.style.overflow = 'visible'; });
    const frame = (t) => {
      svgs.forEach((svg) => {
        stepNodes(svg);
        svg.paths.forEach(({ path, parts }) => path.setAttribute('d', build(parts, svg.nodes, t)));
      });
      mouse.vx *= 0.6; mouse.vy *= 0.6; // カーソルが止まったら勢いもなくす
      requestAnimationFrame(frame); // タブが裏にあるあいだはブラウザが自動で止める
    };
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
