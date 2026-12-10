// 画面に降ってくるマーク(.heart-container の .heart)を、選んだマークに入れかえる。
// 選んだマークは、この端末のブラウザ(localStorage の 'falling.mark')に保存する。マイページで選べる。
//
// HTML には ♥(ぬりつぶし)と ♡(ふちだけ)が書いてあるので、
// それぞれ、選んだマークのぬりつぶし / ふちだけの形に置きかえる。
// (雪のマークの後ろには、スマホで絵文字にならず文字のまま色がつくようにする、見えない印 U+FE0E が付いている)
const FALLING_MARKS = [
  { id: 'heart',   name: 'ハート',   filled: '♥',         outline: '♡' },
  { id: 'star',    name: '星',       filled: '★',         outline: '☆' },
  { id: 'note',    name: '音符',     filled: '♪',         outline: '♫' },
  { id: 'flower',  name: 'お花',     filled: '✿',         outline: '❀' },
  { id: 'sparkle', name: 'キラキラ', filled: '✦',         outline: '✧' },
  { id: 'snow',    name: '雪',       filled: '❄︎',   outline: '❅︎' },
  { id: 'mix',     name: 'ミックス', mix: true },              // 上のマークを全部まぜて降らせる
  { id: 'none',    name: 'なし',     none: true },             // 何も降らせない
];

// ミックスでまぜるマーク(ハート〜雪。「ミックス」「なし」はのぞく)
const MIXABLE_MARKS = FALLING_MARKS.filter((m) => !m.mix && !m.none);

function getFallingMark() {
  try { return localStorage.getItem('falling.mark') || 'heart'; } catch { return 'heart'; }
}

// 降ってくるマークを入れかえる(保存もする)
function setFallingMark(id) {
  const mark = FALLING_MARKS.find((m) => m.id === id) || FALLING_MARKS[0];
  try { localStorage.setItem('falling.mark', mark.id); } catch { /* 保存できなくても今のページには反映する */ }
  // 「なし」のときは、降ってくるマークをまるごと隠す
  document.querySelectorAll('.heart-container').forEach((box) => { box.hidden = Boolean(mark.none); });
  if (mark.none) return mark;
  document.querySelectorAll('.heart-container .heart').forEach((el, i) => {
    // もとの形(ぬりつぶし or ふちだけ)を最初に覚えておく
    if (!el.dataset.shape) el.dataset.shape = el.textContent.trim() === '♥' ? 'filled' : 'outline';
    // ミックスのときは、1つずつ順番にちがうマークにする(ハート→星→音符→お花→キラキラ→雪→ハート…)
    const m = mark.mix ? MIXABLE_MARKS[i % MIXABLE_MARKS.length] : mark;
    el.textContent = m[el.dataset.shape];
  });
  return mark;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setFallingMark(getFallingMark()));
} else {
  setFallingMark(getFallingMark());
}
