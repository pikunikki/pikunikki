// キャラに合わせた色を、ページが表示される前に当てる(ちらつき防止)。
// どのキャラを選んでいるかを保存するのは app.js の applyTheme()。
//
// CSS では次の変数を使う(なければ、もとのピンクになる):
//   --theme-bg          背景
//   --theme-accent      濃い色(今日のマス・ボタンの影など)
//   --theme-accent-light 明るい色
//   --theme-accent-dark 暗い色(影・文字)
//   --theme-line        ボタンのふち
//   --theme-soft        うすい色(アイコンの背景など)
//   --theme-pale        さらにうすい色(パネルの背景など)
//   --theme-btn-light / --theme-btn-dark  右下の投稿ボタンのグラデーション
const THEMES = {
  pink: {
    bg: '#fca5b8', accent: '#e0679a', 'accent-light': '#ff9cc2', 'accent-dark': '#b84c7a',
    line: '#ffb3cf', soft: '#ffd1dc', pale: '#ffeef2', 'btn-light': '#ff8fbb', 'btn-dark': '#d63b78',
  },
  orange: {
    bg: '#ffc48a', accent: '#e8862c', 'accent-light': '#ffb36b', 'accent-dark': '#b0601a',
    line: '#ffb070', soft: '#ffdfbf', pale: '#fff1e2', 'btn-light': '#ffb066', 'btn-dark': '#e0700f',
  },
  purple: {
    bg: '#cfb0ee', accent: '#9a68d0', 'accent-light': '#c19cf0', 'accent-dark': '#6f42a3',
    line: '#bd94ee', soft: '#e5d5f7', pale: '#f4ecfc', 'btn-light': '#c39af0', 'btn-dark': '#8146c4',
  },
  blue: {
    bg: '#a8d4f5', accent: '#4a95d4', 'accent-light': '#88c3f0', 'accent-dark': '#2c6aa3',
    line: '#86c0ef', soft: '#d2e9fb', pale: '#eaf5fd', 'btn-light': '#8cc6f4', 'btn-dark': '#2c82cc',
  },
};

function setThemeVars(characterId) {
  const t = THEMES[characterId];
  if (!t) return false;
  for (const [key, value] of Object.entries(t)) {
    document.documentElement.style.setProperty('--theme-' + key, value);
  }
  return true;
}

try {
  const id = localStorage.getItem('theme.id');
  if (!id || !setThemeVars(id)) {
    // 以前の保存形式(背景色だけ)
    const bg = localStorage.getItem('theme.bg');
    if (bg) document.documentElement.style.setProperty('--theme-bg', bg);
  }
} catch { /* 保存できない環境では既定のピンクのまま */ }
