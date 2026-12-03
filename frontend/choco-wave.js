// ヘッダーの垂れるチョコ(svg.choco-drip)を、波打つようにゆらゆら動かす。
// パスの形(d)の点を、横に流れる波に合わせて少しずつ上下させる。
// 上の帯に近い点はほとんど動かさず、垂れた先ほど大きく動かすので、チョコがとろっと伸び縮みして見える。
(function () {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; // 動きを減らす設定の人には動かさない

  const AMP = 9;          // 垂れた先の上下の揺れ幅(viewBox 160 のうちの単位)
  const PERIOD = 4200;    // 波が1周する時間(ミリ秒)
  const WAVELENGTH = 260; // 波の横の長さ(viewBox 1200 のうちの単位)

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

  function build(parts, t) {
    const phase = (t / PERIOD) * Math.PI * 2;
    return parts.map((p) => {
      if (typeof p === 'string') return p;
      const k = (p.x / WAVELENGTH) * Math.PI * 2;
      // 2つの波を重ねて、機械っぽくない揺れにする
      const wave = Math.sin(phase - k) * 0.7 + Math.sin(phase * 0.6 - k * 0.45 + 1.3) * 0.3;
      const y = p.y + wave * AMP * weight(p.y);
      return `${p.x},${Math.round(y * 10) / 10}`;
    }).join(' ');
  }

  function start() {
    const paths = [...document.querySelectorAll('svg.choco-drip path[d]')]
      .map((el) => ({ el, parts: parse(el.getAttribute('d')) }));
    if (!paths.length) return;
    const frame = (t) => {
      paths.forEach(({ el, parts }) => el.setAttribute('d', build(parts, t)));
      requestAnimationFrame(frame); // タブが裏にあるあいだはブラウザが自動で止める
    };
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
