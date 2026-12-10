/* YuMonetize — ふたりのお金ノート
   Yuka & Yuma の共同お金ノート。Firebase Auth (Google) + Firestore 同期。
   ?demo=1 で Firebase を使わないデモモード（localStorage 保存）。 */
'use strict';

/* ================= 設定 ================= */
const firebaseConfig = {
  apiKey: "AIzaSyA1PMP5p5FcNsinaHJorrDnUuhEZZeVr8A",
  authDomain: "yumonetize.firebaseapp.com",
  projectId: "yumonetize",
  storageBucket: "yumonetize.firebasestorage.app",
  messagingSenderId: "780130374118",
  appId: "1:780130374118:web:71105ffec49454a8da8627"
};
/* 使える Google アカウント（Firestore ルール側でも同じ制限をかける） */
const ALLOWED_EMAILS = [
  '2929.yamaggguchiii@gmail.com',
  'yuka.uk.melody@gmail.com',
  'u.men0323@gmail.com'
];
const HOUSE_GOAL = 6000000;
const ALLOWANCE_MONTHLY = 50000;
const PERSONS = {
  yuka: { label: 'Yuka', theme: 'theme-yuka' },
  yuma: { label: 'Yuma', theme: 'theme-yuma' }
};
/* 項目名 → 貯金枠名 の別名（家貯金 は 家用貯金 枠へ） */
const ENVELOPE_ALIASES = { '家貯金': '家用貯金' };
const BONUS_ALLOWANCE_ITEM = 'ボーナスお小遣い';
const RESIDUAL_ENVELOPE = '特別費用貯金';

/* ================= ユーティリティ ================= */
let _uid = 0;
function uid() {
  _uid += 1;
  return Date.now().toString(36) + '-' + _uid.toString(36) + '-' +
    Math.random().toString(36).slice(2, 7);
}
function yen(n) {
  const v = Math.round(Number(n) || 0);
  return '¥' + v.toLocaleString('ja-JP');
}
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function monthKey(y, m) { return y + '-' + String(m).padStart(2, '0'); }
function parseMonth(key) {
  const p = key.split('-');
  return { y: Number(p[0]), m: Number(p[1]) };
}
function shiftMonth(key, delta) {
  const { y, m } = parseMonth(key);
  const d = new Date(y, m - 1 + delta, 1);
  return monthKey(d.getFullYear(), d.getMonth() + 1);
}
function monthLabel(key) {
  const { y, m } = parseMonth(key);
  return y + '年' + m + '月';
}
function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
    '-' + String(d.getDate()).padStart(2, '0');
}
function currentMonthKey() {
  const d = new Date();
  return monthKey(d.getFullYear(), d.getMonth() + 1);
}
function isBonusMonth(key) {
  const m = parseMonth(key).m;
  return m === 6 || m === 12;
}
function bonusRoundLabel(key) {
  const { y, m } = parseMonth(key);
  return y + '年 ' + (m === 6 ? '夏' : '冬') + 'のボーナス';
}
function num(v) {
  const n = Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, ''));
  return isNaN(n) ? 0 : n;
}

/* ================= 初期データ ================= */
function defaultIncomeItems(person) {
  if (person === 'yuka') {
    return [
      { id: uid(), name: '生活費家賃', amount: 80000 },
      { id: uid(), name: 'オルカン積立', amount: 20000 },
      { id: uid(), name: 'お小遣い', amount: 50000 },
      { id: uid(), name: 'S&P500', amount: 50000 },
      { id: uid(), name: '家貯金', amount: 40000 }
    ];
  }
  return [
    { id: uid(), name: '生活費家賃', amount: 180000 },
    { id: uid(), name: 'オルカン積立', amount: 20000 },
    { id: uid(), name: 'お小遣い', amount: 50000 },
    { id: uid(), name: '家貯金', amount: 10000 }
  ];
}
function defaultBonusItems() {
  return [
    { id: uid(), name: BONUS_ALLOWANCE_ITEM, amount: 100000 },
    { id: uid(), name: '生活費', amount: 50000 },
    { id: uid(), name: '家貯金', amount: 0 }
  ];
}
function defaultExpenseItems() {
  return ['クレジットカード', 'ホップカード', '家賃'].map(function (name) {
    return { id: uid(), name: name, amount: 0 };
  });
}
function emptyMonth() {
  return {
    income: {
      yuka: { takeHome: 240000, items: defaultIncomeItems('yuka'), done: false },
      yuma: { takeHome: 0, items: defaultIncomeItems('yuma'), done: false }
    },
    bonus: {
      yuka: { takeHome: 0, items: defaultBonusItems(), done: false },
      yuma: { takeHome: 0, items: defaultBonusItems(), done: false }
    },
    allowance: {
      yuka: { entries: [], fixed: [], fixedCopied: false },
      yuma: { entries: [], fixed: [], fixedCopied: false }
    },
    living: {
      expenses: defaultExpenseItems(),
      utilities: { water: 0, electric: 0, gas: 0 }
    }
  };
}
function seedState() {
  const state = {
    version: 1,
    months: {},
    savings: {
      envelopes: [
        { id: uid(), name: 'S&P500' },
        { id: uid(), name: '家用貯金' },
        { id: uid(), name: RESIDUAL_ENVELOPE }
      ],
      records: []
    },
    bonusWallet: {
      yuka: { spending: [] },
      yuma: { spending: [] }
    },
    advances: []
  };
  state.months[currentMonthKey()] = emptyMonth();
  return state;
}

/* 月データ取得。無ければ直近の過去月から項目を引き継いで作る */
function ensureMonth(state, key) {
  if (state.months[key]) return state.months[key];
  const month = emptyMonth();
  const prevKeys = Object.keys(state.months).filter(function (k) { return k < key; }).sort();
  if (prevKeys.length) {
    const prev = state.months[prevKeys[prevKeys.length - 1]];
    ['yuka', 'yuma'].forEach(function (p) {
      if (prev.income && prev.income[p] && prev.income[p].items.length) {
        month.income[p].items = prev.income[p].items.map(function (it) {
          return { id: uid(), name: it.name, amount: it.amount };
        });
        month.income[p].takeHome = prev.income[p].takeHome;
      }
      if (prev.bonus && prev.bonus[p] && prev.bonus[p].items.length) {
        month.bonus[p].items = prev.bonus[p].items.map(function (it) {
          return { id: uid(), name: it.name, amount: it.amount };
        });
      }
    });
    if (prev.living && prev.living.expenses && prev.living.expenses.length) {
      month.living.expenses = prev.living.expenses.map(function (it) {
        return { id: uid(), name: it.name, amount: 0 };
      });
    }
  }
  state.months[key] = month;
  return month;
}

/* ================= 計算ロジック（純粋関数） ================= */
function itemsTotal(items) {
  return items.reduce(function (s, it) { return s + num(it.amount); }, 0);
}
function residualOf(block) {
  return num(block.takeHome) - itemsTotal(block.items);
}
function envelopeByName(state, name) {
  return state.savings.envelopes.find(function (e) { return e.name === name; }) || null;
}
/* 項目名から対応する貯金枠名を引く（無ければ null） */
function envelopeNameForItem(state, itemName) {
  const name = String(itemName || '').trim();
  if (!name) return null;
  if (envelopeByName(state, name)) return name;
  const alias = ENVELOPE_ALIASES[name];
  if (alias && envelopeByName(state, alias)) return alias;
  return null;
}
/* 「貯金を記録」の内容を計算する（プレビューと実記録で共用） */
function planRecord(state, person, key, source) {
  const month = ensureMonth(state, key);
  const block = source === 'bonus' ? month.bonus[person] : month.income[person];
  const planned = [];   /* {envelope, amount, label} envelope=null はボーナスお小遣い枠 */
  const skipped = [];   /* 枠が無くて記録されない項目名 */
  block.items.forEach(function (it) {
    const amount = num(it.amount);
    const name = String(it.name || '').trim();
    if (source === 'bonus' && name === BONUS_ALLOWANCE_ITEM) {
      if (amount !== 0) planned.push({ envelope: null, amount: amount, label: name });
      return;
    }
    const env = envelopeNameForItem(state, name);
    if (env) {
      if (amount !== 0) planned.push({ envelope: env, amount: amount, label: name });
    } else if (amount !== 0 && name) {
      skipped.push(name);
    }
  });
  const residual = residualOf(block);
  if (residual !== 0) {
    planned.push({ envelope: RESIDUAL_ENVELOPE, amount: residual, label: '残（特別費用貯金）' });
  }
  return { planned: planned, skipped: skipped, residual: residual, takeHome: num(block.takeHome) };
}
/* 記録を実行（同じ person/month/source の旧記録は置き換え＝二重計上しない） */
function applyRecord(state, person, key, source) {
  const plan = planRecord(state, person, key, source);
  const recKey = person + '|' + key + '|' + source;
  state.savings.records = state.savings.records.filter(function (r) {
    return r.key !== recKey;
  });
  plan.planned.forEach(function (p) {
    state.savings.records.push({
      id: uid(),
      key: recKey,
      person: person,
      month: key,
      source: source,
      envelope: p.envelope,          /* null = ボーナスお小遣い枠 */
      amount: p.amount,
      label: p.label,
      recordedAt: new Date().toISOString()
    });
  });
  return plan;
}
function hasRecorded(state, person, key, source) {
  const recKey = person + '|' + key + '|' + source;
  return state.savings.records.some(function (r) { return r.key === recKey; });
}
function envelopeBalance(state, name) {
  return state.savings.records.reduce(function (s, r) {
    return r.envelope === name ? s + num(r.amount) : s;
  }, 0);
}
function houseSavingsTotal(state) {
  return envelopeBalance(state, 'S&P500') + envelopeBalance(state, '家用貯金');
}
function bonusAdditions(state, person) {
  return state.savings.records.filter(function (r) {
    return r.envelope === null && r.person === person;
  });
}
function bonusBalance(state, person) {
  const added = bonusAdditions(state, person).reduce(function (s, r) {
    return s + num(r.amount);
  }, 0);
  const spent = state.bonusWallet[person].spending.reduce(function (s, e) {
    return s + num(e.amount);
  }, 0);
  return added - spent;
}
function allowanceUsed(month, person) {
  const a = month.allowance[person];
  const entries = a.entries.reduce(function (s, e) { return s + num(e.amount); }, 0);
  const fixed = a.fixed.reduce(function (s, f) { return s + num(f.amount); }, 0);
  return { entries: entries, fixed: fixed, total: entries + fixed };
}
function utilityValue(state, key, kind) {
  const m = state.months[key];
  if (!m || !m.living || !m.living.utilities) return 0;
  return num(m.living.utilities[kind]);
}
function compareText(current, base) {
  if (!base) return '—';
  const diff = current - base;
  const pct = Math.round((diff / base) * 100);
  const sign = diff > 0 ? '+' : '';
  return sign + yen(diff).replace('¥', '¥') + '（' + sign + pct + '%）';
}

/* ================= UI 状態 ================= */
const ui = {
  tab: 'income',
  month: currentMonthKey(),
  person: 'yuka',
  selectedDay: null,      /* お小遣いカレンダーで選んだ日（YYYY-MM-DD） */
  user: null,
  demo: false,
  ready: false
};
let state = null;

const TABS = [
  { id: 'income', label: '月収', icon: '<circle cx="12" cy="8" r="3.2"/><path d="M5 20c1.2-3.4 3.8-5 7-5s5.8 1.6 7 5"/>' },
  { id: 'allowance', label: 'お小遣い', icon: '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18"/>' },
  { id: 'bonus', label: 'ボーナス', icon: '<path d="M12 3l2.2 4.6L19 8.3l-3.5 3.4.8 4.8L12 14.3l-4.3 2.2.8-4.8L5 8.3l4.8-.7z"/>' },
  { id: 'savings', label: '貯金', icon: '<path d="M4 10a8 6 0 0 1 16 0 8 6 0 0 1-16 0z"/><path d="M12 4v3M9 20h6"/>' },
  { id: 'living', label: '生活費', icon: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/>' },
  { id: 'advances', label: '立て替え', icon: '<path d="M7 4h11v16l-2.5-1.8L13 20l-2.5-1.8L8 20l-2.5-1.8L3 20V6z" transform="translate(2 0)"/>' }
];
const MONTH_TABS = ['income', 'allowance', 'living'];
const PERSON_TABS = ['income', 'allowance', 'bonus'];

function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(function () { el.classList.remove('show'); }, 2600);
}
function setSaveStatus(msg) {
  const el = document.getElementById('save-status');
  if (el) el.textContent = msg || '';
}

/* ================= 描画：共通 ================= */
function render() {
  const root = document.getElementById('app');
  if (!ui.user) { root.innerHTML = loginHtml(); return; }
  if (!ui.ready || !state) {
    root.innerHTML = '<div class="login-wrap"><div class="login-card">' +
      '<div class="login-logo"><span class="yu">Yu</span><span class="mo">Monetize</span></div>' +
      '<p class="login-sub">読み込み中…</p></div></div>';
    return;
  }
  const month = ensureMonth(state, ui.month);
  let body = '';
  if (ui.tab === 'income') body = incomeHtml(month);
  else if (ui.tab === 'allowance') body = allowanceHtml(month);
  else if (ui.tab === 'bonus') body = bonusHtml();
  else if (ui.tab === 'savings') body = savingsHtml();
  else if (ui.tab === 'living') body = livingHtml(month);
  else if (ui.tab === 'advances') body = advancesHtml();

  root.innerHTML =
    headerHtml() +
    '<main class="' + PERSONS[ui.person].theme + '">' +
    (PERSON_TABS.indexOf(ui.tab) >= 0 ? personSwitchHtml() : '') +
    body +
    '</main>' +
    tabBarHtml() +
    '<div id="toast" class="toast"></div>';
}
function headerHtml() {
  const showMonth = MONTH_TABS.indexOf(ui.tab) >= 0;
  return '<header class="app-head">' +
    '<div class="head-row">' +
      '<div class="app-title">ふたりのお金ノート' +
        '<span class="sub">YuMonetize' + (ui.demo ? ' ・ デモモード' : '') + '</span></div>' +
      (ui.demo ? '' : '<button class="signout-btn" data-action="signout">ログアウト</button>') +
    '</div>' +
    (showMonth
      ? '<div class="month-nav">' +
          '<button data-action="month-prev" aria-label="前の月">‹</button>' +
          '<div class="month-label">' + monthLabel(ui.month) + '</div>' +
          '<button data-action="month-next" aria-label="次の月">›</button>' +
        '</div>'
      : '') +
    '<div class="save-status" id="save-status"></div>' +
  '</header>';
}
function personSwitchHtml() {
  return '<div class="person-switch">' +
    ['yuka', 'yuma'].map(function (p) {
      const active = ui.person === p ? ' class="active-' + p + '"' : '';
      return '<button' + active + ' data-action="person" data-person="' + p + '">' +
        PERSONS[p].label + '</button>';
    }).join('') +
  '</div>';
}
function tabBarHtml() {
  return '<nav class="tab-bar">' + TABS.map(function (t) {
    return '<button class="' + (ui.tab === t.id ? 'active' : '') +
      '" data-action="tab" data-tab="' + t.id + '">' +
      '<svg viewBox="0 0 24 24">' + t.icon + '</svg>' + t.label + '</button>';
  }).join('') + '</nav>';
}
function loginHtml() {
  return '<div class="login-wrap"><div class="login-card">' +
    '<div class="login-logo"><span class="yu">Yu</span><span class="mo">Monetize</span></div>' +
    '<p class="login-sub">ふたりのお金ノート</p>' +
    '<button class="google-btn" data-action="login"><span class="g">G</span>Googleでログイン</button>' +
    '<p class="login-error" id="login-error"></p>' +
    '<p class="note">Yuka と Yuma の2人専用です</p>' +
  '</div></div><div id="toast" class="toast"></div>';
}

/* 項目リスト（名前＋金額、編集可能） */
function itemsHtml(items, scope) {
  return items.map(function (it) {
    return '<div class="row">' +
      '<div class="grow"><input class="name-input" data-field="item-name" data-scope="' + scope +
        '" data-id="' + it.id + '" value="' + esc(it.name) + '" placeholder="項目名"></div>' +
      '<span class="yen">¥</span>' +
      '<input class="amount-input" type="number" inputmode="numeric" data-field="item-amount" ' +
        'data-scope="' + scope + '" data-id="' + it.id + '" value="' + (num(it.amount) || '') +
        '" placeholder="0">' +
      '<button class="del-btn" data-action="item-delete" data-scope="' + scope +
        '" data-id="' + it.id + '" aria-label="削除">×</button>' +
    '</div>';
  }).join('');
}

/* ================= 描画：月収 ================= */
function incomeBlockHtml(block, scope, title) {
  const residual = residualOf(block);
  const recorded = hasRecorded(state, ui.person, ui.month, scope);
  return '<div class="card">' +
    '<h2>' + title + '</h2>' +
    '<div class="row"><div class="grow"><strong>手取り</strong></div>' +
      '<span class="yen">¥</span>' +
      '<input class="amount-input" type="number" inputmode="numeric" data-field="takehome" ' +
        'data-scope="' + scope + '" value="' + (num(block.takeHome) || '') + '" placeholder="0">' +
    '</div>' +
    itemsHtml(block.items, scope) +
    '<div class="btn-row"><button class="btn secondary small" data-action="item-add" ' +
      'data-scope="' + scope + '">＋ 項目を追加</button></div>' +
    '<div class="residual-row"><span>残（特別費用貯金）</span>' +
      '<span class="big-amount' + (residual < 0 ? ' negative' : '') + '">' + yen(residual) + '</span></div>' +
    '<label class="done-check"><input type="checkbox" data-field="done" data-scope="' + scope + '"' +
      (block.done ? ' checked' : '') + '>入力できた</label>' +
    '<div class="btn-row"><button class="btn" data-action="record-savings" data-scope="' + scope + '">' +
      (recorded ? '貯金を記録し直す' : '貯金を記録') + '</button></div>' +
    (recorded ? '<p class="note center">この分は記録済み。押し直すと上書きされます</p>' : '') +
  '</div>';
}
function incomeHtml(month) {
  const p = ui.person;
  let html = incomeBlockHtml(month.income[p], 'monthly',
    '<span class="accent-name">' + PERSONS[p].label + '</span> の月収');
  if (isBonusMonth(ui.month)) {
    html += incomeBlockHtml(month.bonus[p], 'bonus',
      '<span class="accent-name">' + PERSONS[p].label + '</span> のボーナス');
  }
  return html;
}

/* ================= 描画：お小遣い ================= */
function calendarHtml(month, person) {
  const { y, m } = parseMonth(ui.month);
  const first = new Date(y, m - 1, 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  const startDow = first.getDay();
  const sums = {};
  month.allowance[person].entries.forEach(function (e) {
    sums[e.date] = (sums[e.date] || 0) + num(e.amount);
  });
  let html = '<div class="calendar">' +
    ['日', '月', '火', '水', '木', '金', '土'].map(function (d) {
      return '<div class="dow">' + d + '</div>';
    }).join('');
  for (let i = 0; i < startDow; i++) html += '<div class="day blank"></div>';
  const today = todayStr();
  for (let d = 1; d <= daysInMonth; d++) {
    const date = ui.month + '-' + String(d).padStart(2, '0');
    const cls = 'day' + (date === today ? ' today' : '') +
      (date === ui.selectedDay ? ' selected' : '');
    html += '<button class="' + cls + '" data-action="day-select" data-date="' + date + '">' +
      d + (sums[date] ? '<span class="sum">' + yen(sums[date]) + '</span>' : '') +
    '</button>';
  }
  return html + '</div>';
}
function allowanceHtml(month) {
  const p = ui.person;
  const a = month.allowance[p];
  const used = allowanceUsed(month, p);
  const remain = ALLOWANCE_MONTHLY - used.total;
  const pct = Math.min(100, Math.max(0, (used.total / ALLOWANCE_MONTHLY) * 100));
  const entries = a.entries.slice().sort(function (x, y) {
    return x.date < y.date ? 1 : -1;
  });
  const defaultDate = ui.selectedDay && ui.selectedDay.indexOf(ui.month) === 0
    ? ui.selectedDay : (ui.month === currentMonthKey() ? todayStr() : ui.month + '-01');

  return '<div class="card">' +
    '<div class="balance-hero"><div class="label">' + PERSONS[p].label +
      ' のお小遣い残り（' + monthLabel(ui.month) + '）</div>' +
      '<div class="value' + (remain < 0 ? ' negative' : '') + '">' + yen(remain) + '</div>' +
      '<div class="note">使った分 ' + yen(used.total) + ' / ' + yen(ALLOWANCE_MONTHLY) +
      '（固定費 ' + yen(used.fixed) + ' 含む）</div></div>' +
    '<div class="progress"><div style="width:' + pct + '%"></div></div>' +
    calendarHtml(month, p) +
    '<h3>使った分を追加</h3>' +
    '<form class="add-form" data-form="allowance-add">' +
      '<input type="date" name="date" value="' + defaultDate + '" required>' +
      '<input class="text-input" name="memo" placeholder="メモ（例：ランチ）">' +
      '<input class="amount-input" type="number" inputmode="numeric" name="amount" placeholder="金額" required>' +
      '<button class="btn small" type="submit">追加</button>' +
    '</form>' +
    (entries.length
      ? '<h3>記録</h3>' + entries.map(function (e) {
          return '<div class="entry-row"><span class="entry-date">' + esc(e.date.slice(5)) + '</span>' +
            '<span class="entry-memo">' + esc(e.memo || '（メモなし）') + '</span>' +
            '<span class="entry-amount">' + yen(e.amount) + '</span>' +
            '<button class="del-btn" data-action="allowance-delete" data-id="' + e.id + '">×</button></div>';
        }).join('')
      : '<p class="note" style="margin-top:10px">まだ記録がありません</p>') +
  '</div>' +
  '<div class="card"><h2>固定費</h2>' +
    (a.fixed.length ? a.fixed.map(function (f) {
      return '<div class="row"><div class="grow">' +
        '<input class="name-input" data-field="fixed-name" data-id="' + f.id +
          '" value="' + esc(f.name) + '" placeholder="項目名（例：スマホ代）"></div>' +
        '<span class="yen">¥</span>' +
        '<input class="amount-input" type="number" inputmode="numeric" data-field="fixed-amount" ' +
          'data-id="' + f.id + '" value="' + (num(f.amount) || '') + '" placeholder="0">' +
        '<button class="del-btn" data-action="fixed-delete" data-id="' + f.id + '">×</button></div>';
    }).join('') : '<p class="note">固定費はまだありません</p>') +
    '<div class="total-row"><span>固定費 合計</span><span>' + yen(used.fixed) + '</span></div>' +
    '<div class="btn-row">' +
      '<button class="btn secondary small" data-action="fixed-add">＋ 固定費を追加</button>' +
      '<button class="btn secondary small" data-action="fixed-copy"' +
        (a.fixedCopied ? ' disabled' : '') + '>先月の固定費をコピー</button>' +
    '</div>' +
    (a.fixedCopied ? '<p class="note center">先月分コピー済み</p>' : '') +
  '</div>';
}

/* ================= 描画：ボーナス ================= */
function bonusHtml() {
  const p = ui.person;
  const balance = bonusBalance(state, p);
  const additions = bonusAdditions(state, p).slice().sort(function (x, y) {
    return x.month < y.month ? 1 : -1;
  });
  const spending = state.bonusWallet[p].spending.slice().sort(function (x, y) {
    return x.date < y.date ? 1 : -1;
  });
  return '<div class="card">' +
    '<div class="balance-hero"><div class="label">' + PERSONS[p].label +
      ' のボーナスお小遣い残高</div>' +
      '<div class="value' + (balance < 0 ? ' negative' : '') + '">' + yen(balance) + '</div>' +
      '<div class="note">月をまたいで繰り越しされます</div></div>' +
    '<h3>使った分を追加</h3>' +
    '<form class="add-form" data-form="bonus-add">' +
      '<input type="date" name="date" value="' + todayStr() + '" required>' +
      '<input class="text-input" name="memo" placeholder="メモ">' +
      '<input class="amount-input" type="number" inputmode="numeric" name="amount" placeholder="金額" required>' +
      '<button class="btn small" type="submit">追加</button>' +
    '</form>' +
    (spending.length
      ? '<h3>使った記録</h3>' + spending.map(function (e) {
          return '<div class="entry-row"><span class="entry-date">' + esc(e.date) + '</span>' +
            '<span class="entry-memo">' + esc(e.memo || '（メモなし）') + '</span>' +
            '<span class="entry-amount">' + yen(e.amount) + '</span>' +
            '<button class="del-btn" data-action="bonus-delete" data-id="' + e.id + '">×</button></div>';
        }).join('')
      : '<p class="note" style="margin-top:10px">まだ使っていません</p>') +
  '</div>' +
  '<div class="card"><h2>ボーナスの履歴</h2>' +
    (additions.length
      ? additions.map(function (r) {
          return '<div class="entry-row"><span class="entry-memo">' +
            esc(bonusRoundLabel(r.month)) + '</span>' +
            '<span class="entry-amount">+' + yen(r.amount) + '</span></div>';
        }).join('')
      : '<p class="note">月収タブのボーナス欄で「貯金を記録」すると、ここに入ります</p>') +
  '</div>';
}

/* ================= 描画：貯金 ================= */
function savingsHtml() {
  const total = houseSavingsTotal(state);
  const pct = Math.min(100, Math.max(0, (total / HOUSE_GOAL) * 100));
  const records = state.savings.records.slice().sort(function (x, y) {
    return (x.recordedAt || '') < (y.recordedAt || '') ? 1 : -1;
  });
  return '<div class="card"><h2>家づくりの貯金</h2>' +
    '<div class="balance-hero"><div class="value" style="color:var(--pink-deep)">' + yen(total) + '</div>' +
    '<div class="note">目標 ' + yen(HOUSE_GOAL) + ' まで あと ' + yen(Math.max(0, HOUSE_GOAL - total)) +
    '（' + pct.toFixed(1) + '%）</div></div>' +
    '<div class="goal-bar"><div style="width:' + pct + '%"></div></div>' +
    '<p class="note center">S&amp;P500 ＋ 家用貯金 の合計です</p>' +
  '</div>' +
  '<div class="card"><h2>貯金の枠</h2>' +
    state.savings.envelopes.map(function (env) {
      return '<div class="envelope"><div class="envelope-head"><div class="grow" style="flex:1">' +
        '<input class="name-input" data-field="envelope-name" data-id="' + env.id +
          '" value="' + esc(env.name) + '"></div>' +
        '<button class="del-btn" data-action="envelope-delete" data-id="' + env.id + '">×</button></div>' +
        '<div class="envelope-balance">' + yen(envelopeBalance(state, env.name)) + '</div></div>';
    }).join('') +
    '<form class="add-form" data-form="envelope-add">' +
      '<input class="text-input" name="name" placeholder="新しい枠の名前（例：旅行貯金）" required>' +
      '<button class="btn secondary small" type="submit">＋ 枠を追加</button>' +
    '</form>' +
    '<p class="note">月収の項目と同名の枠に「貯金を記録」で金額が入ります</p>' +
  '</div>' +
  '<div class="card"><h2>記録の履歴</h2>' +
    (records.length ? records.slice(0, 60).map(function (r) {
      const who = r.person === 'manual'
        ? '<span class="tag tag-manual">手動</span>'
        : '<span class="tag tag-' + r.person + '">' + PERSONS[r.person].label + '</span>';
      const where = r.envelope === null ? 'ボーナスお小遣い' : r.envelope;
      return '<div class="history-row">' + who +
        '<span class="entry-memo">' + esc(monthLabel(r.month)) + ' ' + esc(where) +
        (r.label && r.label !== where ? '（' + esc(r.label) + '）' : '') + '</span>' +
        '<span class="entry-amount">' + yen(r.amount) + '</span>' +
        '<button class="del-btn" data-action="record-delete" data-id="' + r.id + '">×</button></div>';
    }).join('') : '<p class="note">まだ記録がありません</p>') +
    '<h3>手動で記録を追加</h3>' +
    '<form class="add-form" data-form="record-add">' +
      '<select name="envelope" class="name-input" style="width:auto;flex:1">' +
        state.savings.envelopes.map(function (e) {
          return '<option value="' + esc(e.name) + '">' + esc(e.name) + '</option>';
        }).join('') +
      '</select>' +
      '<input class="amount-input" type="number" inputmode="numeric" name="amount" placeholder="金額" required>' +
      '<button class="btn secondary small" type="submit">追加</button>' +
    '</form>' +
    '<p class="note">今までの貯金の繰り越しなどに使えます</p>' +
  '</div>';
}

/* ================= 描画：生活費 ================= */
const UTILITIES = [
  { kind: 'water', label: '水道' },
  { kind: 'electric', label: '電気' },
  { kind: 'gas', label: 'ガス' }
];
function chartHtml(kind) {
  const keys = [];
  for (let i = 11; i >= 0; i--) keys.push(shiftMonth(ui.month, -i));
  const values = keys.map(function (k) { return utilityValue(state, k, kind); });
  const max = Math.max.apply(null, values.concat([1]));
  const bars = keys.map(function (k, i) {
    const v = values[i];
    const h = v > 0 ? Math.max(4, Math.round((v / max) * 100)) : 0;
    const cls = 'bar' + (k === ui.month ? ' current' : '') + (v > 0 ? '' : ' empty');
    return '<div class="bar-wrap"><div class="' + cls + '" style="height:' + h + '%"></div></div>';
  }).join('');
  const labels = keys.map(function (k) {
    return '<span>' + parseMonth(k).m + '</span>';
  }).join('');
  return '<div class="chart">' + bars + '</div><div class="chart-labels">' + labels + '</div>';
}
function livingHtml(month) {
  const expenses = month.living.expenses;
  const total = itemsTotal(expenses);
  return '<div class="card"><h2>支出（' + monthLabel(ui.month) + '）</h2>' +
    expenses.map(function (it) {
      return '<div class="row"><div class="grow">' +
        '<input class="name-input" data-field="expense-name" data-id="' + it.id +
          '" value="' + esc(it.name) + '" placeholder="項目名"></div>' +
        '<span class="yen">¥</span>' +
        '<input class="amount-input" type="number" inputmode="numeric" data-field="expense-amount" ' +
          'data-id="' + it.id + '" value="' + (num(it.amount) || '') + '" placeholder="0">' +
        '<button class="del-btn" data-action="expense-delete" data-id="' + it.id + '">×</button></div>';
    }).join('') +
    '<div class="total-row"><span>合計</span><span>' + yen(total) + '</span></div>' +
    '<div class="btn-row"><button class="btn secondary small" data-action="expense-add">＋ 項目を追加</button></div>' +
  '</div>' +
  '<div class="card"><h2>光熱費</h2>' +
    UTILITIES.map(function (u) {
      const cur = utilityValue(state, ui.month, u.kind);
      const prev = utilityValue(state, shiftMonth(ui.month, -1), u.kind);
      const lastYear = utilityValue(state, shiftMonth(ui.month, -12), u.kind);
      function cmp(label, base) {
        if (!base) return '<span>' + label + ' —</span>';
        const diff = cur - base;
        const cls = diff > 0 ? 'up' : (diff < 0 ? 'down' : '');
        return '<span>' + label + ' <span class="' + cls + '">' + compareText(cur, base) + '</span></span>';
      }
      return '<div class="util-block">' +
        '<div class="util-head"><span class="util-name">' + u.label + '</span>' +
          '<span class="yen">¥</span>' +
          '<input class="amount-input" type="number" inputmode="numeric" data-field="utility" ' +
            'data-kind="' + u.kind + '" value="' + (cur || '') + '" placeholder="0"></div>' +
        '<div class="compare">' + cmp('先月比', prev) + cmp('前年同月比', lastYear) + '</div>' +
        chartHtml(u.kind) +
      '</div>';
    }).join('') +
  '</div>';
}

/* ================= 描画：立て替え ================= */
function advancesHtml() {
  const list = state.advances.slice().sort(function (x, y) {
    if (x.settled !== y.settled) return x.settled ? 1 : -1;
    return x.date < y.date ? 1 : -1;
  });
  function unsettledTotal(p) {
    return state.advances.reduce(function (s, a) {
      return (!a.settled && a.person === p) ? s + num(a.amount) : s;
    }, 0);
  }
  return '<div class="card"><h2>立て替え</h2>' +
    '<p class="note">共有のお金から払うはずのものを、個人で立て替えた記録です</p>' +
    '<div class="compare" style="font-size:13px;margin:8px 0">' +
      '<span><span class="tag tag-yuka">Yuka</span> 未精算 ' + yen(unsettledTotal('yuka')) + '</span>' +
      '<span><span class="tag tag-yuma">Yuma</span> 未精算 ' + yen(unsettledTotal('yuma')) + '</span>' +
    '</div>' +
    '<form class="add-form" data-form="advance-add">' +
      '<select name="person" class="name-input" style="width:auto">' +
        '<option value="yuka">Yuka</option><option value="yuma">Yuma</option></select>' +
      '<input type="date" name="date" value="' + todayStr() + '" required>' +
      '<input class="text-input" name="memo" placeholder="メモ（例：洗剤）">' +
      '<input class="amount-input" type="number" inputmode="numeric" name="amount" placeholder="金額" required>' +
      '<button class="btn small" type="submit">追加</button>' +
    '</form>' +
    (list.length ? list.map(function (a) {
      return '<div class="advance-row' + (a.settled ? ' settled' : '') + '">' +
        '<input type="checkbox" class="advance-check ' + a.person + '" data-field="advance-settled" ' +
          'data-id="' + a.id + '"' + (a.settled ? ' checked' : '') + '>' +
        '<span class="tag tag-' + a.person + '">' + PERSONS[a.person].label + '</span>' +
        '<span class="entry-memo">' + esc(a.memo || '（メモなし）') +
          '<span class="note"> ' + esc(a.date) + '</span></span>' +
        '<span class="entry-amount">' + yen(a.amount) + '</span>' +
        '<button class="del-btn" data-action="advance-delete" data-id="' + a.id + '">×</button></div>';
    }).join('') : '<p class="note" style="margin-top:10px">立て替えはありません</p>') +
    '<p class="note">精算したらチェックを入れてね</p>' +
  '</div>';
}

/* ================= 保存・同期 ================= */
let saveTimer = null;
let lastSavedJson = '';
let firestore = null;   /* {db, docRef, setDoc} */
let pendingRemote = null;

function persist() {
  if (ui.demo) {
    try { localStorage.setItem('yumonetize-demo', JSON.stringify(state)); } catch (e) {}
    return;
  }
  if (!firestore) return;
  setSaveStatus('保存中…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(function () {
    const json = JSON.stringify(state);
    lastSavedJson = json;
    firestore.setDoc(firestore.docRef, {
      state: JSON.parse(json),
      updatedAt: new Date().toISOString(),
      updatedBy: ui.user ? ui.user.email : ''
    }).then(function () {
      setSaveStatus('保存しました');
      setTimeout(function () { setSaveStatus(''); }, 1800);
    }).catch(function (err) {
      console.error(err);
      setSaveStatus('保存に失敗しました。通信を確認してね');
    });
  }, 600);
}
function update(mutator, rerender) {
  mutator(state);
  persist();
  if (rerender !== false) render();
}

/* ================= イベント ================= */
function currentBlock(scope) {
  const month = ensureMonth(state, ui.month);
  return scope === 'bonus' ? month.bonus[ui.person] : month.income[ui.person];
}

function onClick(ev) {
  const btn = ev.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;

  if (action === 'login') { login(); return; }
  if (action === 'signout') { signOut(); return; }
  if (action === 'tab') { ui.tab = btn.dataset.tab; render(); window.scrollTo(0, 0); return; }
  if (action === 'person') { ui.person = btn.dataset.person; render(); return; }
  if (action === 'month-prev') { ui.month = shiftMonth(ui.month, -1); ui.selectedDay = null; ensureMonth(state, ui.month); render(); return; }
  if (action === 'month-next') { ui.month = shiftMonth(ui.month, 1); ui.selectedDay = null; ensureMonth(state, ui.month); render(); return; }
  if (action === 'day-select') { ui.selectedDay = btn.dataset.date; render(); return; }

  if (action === 'item-add') {
    const scope = btn.dataset.scope;
    update(function () { currentBlock(scope).items.push({ id: uid(), name: '', amount: 0 }); });
    return;
  }
  if (action === 'item-delete') {
    const scope = btn.dataset.scope, id = btn.dataset.id;
    update(function () {
      const b = currentBlock(scope);
      b.items = b.items.filter(function (it) { return it.id !== id; });
    });
    return;
  }
  if (action === 'record-savings') {
    const scope = btn.dataset.scope;
    const plan = planRecord(state, ui.person, ui.month, scope);
    if (plan.takeHome <= 0) { toast('先に手取りを入力してね'); return; }
    if (!plan.planned.length) { toast('記録できる貯金がありません'); return; }
    const lines = plan.planned.map(function (p) {
      return '・' + (p.envelope === null ? 'ボーナスお小遣い' : p.envelope) + ' ' + yen(p.amount);
    });
    let msg = PERSONS[ui.person].label + ' の' + (scope === 'bonus' ? 'ボーナス' : '月収') +
      'を貯金に記録します。\n\n' + lines.join('\n');
    if (plan.skipped.length) {
      msg += '\n\n※ 同名の貯金枠が無い項目（' + plan.skipped.join('、') + '）は記録されません';
    }
    if (hasRecorded(state, ui.person, ui.month, scope)) {
      msg += '\n\n※ 前回の記録は上書きされます';
    }
    if (!window.confirm(msg)) return;
    update(function () { applyRecord(state, ui.person, ui.month, scope); });
    toast('貯金に記録しました');
    return;
  }
  if (action === 'allowance-delete') {
    const id = btn.dataset.id;
    update(function () {
      const a = ensureMonth(state, ui.month).allowance[ui.person];
      a.entries = a.entries.filter(function (e) { return e.id !== id; });
    });
    return;
  }
  if (action === 'fixed-add') {
    update(function () {
      ensureMonth(state, ui.month).allowance[ui.person].fixed
        .push({ id: uid(), name: '', amount: 0 });
    });
    return;
  }
  if (action === 'fixed-delete') {
    const id = btn.dataset.id;
    update(function () {
      const a = ensureMonth(state, ui.month).allowance[ui.person];
      a.fixed = a.fixed.filter(function (f) { return f.id !== id; });
    });
    return;
  }
  if (action === 'fixed-copy') {
    const prevKey = shiftMonth(ui.month, -1);
    const prev = state.months[prevKey];
    const prevFixed = prev && prev.allowance[ui.person] ? prev.allowance[ui.person].fixed : [];
    if (!prevFixed.length) { toast('先月の固定費がありません'); return; }
    update(function () {
      const a = ensureMonth(state, ui.month).allowance[ui.person];
      if (a.fixedCopied) return;
      prevFixed.forEach(function (f) {
        a.fixed.push({ id: uid(), name: f.name, amount: f.amount });
      });
      a.fixedCopied = true;
    });
    toast('先月の固定費をコピーしました');
    return;
  }
  if (action === 'bonus-delete') {
    const id = btn.dataset.id;
    update(function () {
      state.bonusWallet[ui.person].spending =
        state.bonusWallet[ui.person].spending.filter(function (e) { return e.id !== id; });
    });
    return;
  }
  if (action === 'envelope-delete') {
    const id = btn.dataset.id;
    const env = state.savings.envelopes.find(function (e) { return e.id === id; });
    if (!env) return;
    if (envelopeBalance(state, env.name) !== 0 &&
        !window.confirm('「' + env.name + '」には残高があります。枠だけ削除しますか？（記録は残ります）')) return;
    update(function () {
      state.savings.envelopes = state.savings.envelopes.filter(function (e) { return e.id !== id; });
    });
    return;
  }
  if (action === 'record-delete') {
    const id = btn.dataset.id;
    if (!window.confirm('この記録を削除しますか？')) return;
    update(function () {
      state.savings.records = state.savings.records.filter(function (r) { return r.id !== id; });
    });
    return;
  }
  if (action === 'expense-add') {
    update(function () {
      ensureMonth(state, ui.month).living.expenses.push({ id: uid(), name: '', amount: 0 });
    });
    return;
  }
  if (action === 'expense-delete') {
    const id = btn.dataset.id;
    update(function () {
      const l = ensureMonth(state, ui.month).living;
      l.expenses = l.expenses.filter(function (it) { return it.id !== id; });
    });
    return;
  }
  if (action === 'advance-delete') {
    const id = btn.dataset.id;
    update(function () {
      state.advances = state.advances.filter(function (a) { return a.id !== id; });
    });
    return;
  }
}

/* 入力欄の変更（フォーカスを失った時／チェック時） */
function onChange(ev) {
  const el = ev.target;
  const field = el.dataset && el.dataset.field;
  if (!field) return;
  const month = ensureMonth(state, ui.month);

  if (field === 'takehome') {
    currentBlock(el.dataset.scope).takeHome = num(el.value);
    persist(); render(); return;
  }
  if (field === 'item-name' || field === 'item-amount') {
    const it = currentBlock(el.dataset.scope).items
      .find(function (x) { return x.id === el.dataset.id; });
    if (!it) return;
    if (field === 'item-name') it.name = el.value.trim(); else it.amount = num(el.value);
    persist(); render(); return;
  }
  if (field === 'done') {
    currentBlock(el.dataset.scope).done = el.checked;
    persist(); return;
  }
  if (field === 'fixed-name' || field === 'fixed-amount') {
    const f = month.allowance[ui.person].fixed
      .find(function (x) { return x.id === el.dataset.id; });
    if (!f) return;
    if (field === 'fixed-name') f.name = el.value.trim(); else f.amount = num(el.value);
    persist(); render(); return;
  }
  if (field === 'envelope-name') {
    const env = state.savings.envelopes.find(function (e) { return e.id === el.dataset.id; });
    if (!env) return;
    const newName = el.value.trim();
    if (!newName || newName === env.name) { render(); return; }
    const oldName = env.name;
    env.name = newName;
    state.savings.records.forEach(function (r) {
      if (r.envelope === oldName) r.envelope = newName;
    });
    persist(); render(); return;
  }
  if (field === 'expense-name' || field === 'expense-amount') {
    const it = month.living.expenses.find(function (x) { return x.id === el.dataset.id; });
    if (!it) return;
    if (field === 'expense-name') it.name = el.value.trim(); else it.amount = num(el.value);
    persist(); render(); return;
  }
  if (field === 'utility') {
    month.living.utilities[el.dataset.kind] = num(el.value);
    persist(); render(); return;
  }
  if (field === 'advance-settled') {
    const a = state.advances.find(function (x) { return x.id === el.dataset.id; });
    if (!a) return;
    a.settled = el.checked;
    persist(); render(); return;
  }
}

function onSubmit(ev) {
  const form = ev.target.closest('[data-form]');
  if (!form) return;
  ev.preventDefault();
  const kind = form.dataset.form;
  const fd = new FormData(form);
  const amount = num(fd.get('amount'));

  if (kind === 'allowance-add') {
    if (amount <= 0) { toast('金額を入力してね'); return; }
    update(function () {
      ensureMonth(state, ui.month).allowance[ui.person].entries.push({
        id: uid(), date: fd.get('date'), memo: String(fd.get('memo') || '').trim(), amount: amount
      });
    });
    toast('追加しました');
  } else if (kind === 'bonus-add') {
    if (amount <= 0) { toast('金額を入力してね'); return; }
    update(function () {
      state.bonusWallet[ui.person].spending.push({
        id: uid(), date: fd.get('date'), memo: String(fd.get('memo') || '').trim(), amount: amount
      });
    });
    toast('追加しました');
  } else if (kind === 'envelope-add') {
    const name = String(fd.get('name') || '').trim();
    if (!name) return;
    if (envelopeByName(state, name)) { toast('同じ名前の枠があります'); return; }
    update(function () { state.savings.envelopes.push({ id: uid(), name: name }); });
    toast('枠を追加しました');
  } else if (kind === 'record-add') {
    if (amount === 0) { toast('金額を入力してね'); return; }
    update(function () {
      state.savings.records.push({
        id: uid(), key: 'manual|' + uid(), person: 'manual', month: ui.month,
        source: 'manual', envelope: String(fd.get('envelope')), amount: amount,
        label: '手動', recordedAt: new Date().toISOString()
      });
    });
    toast('記録しました');
  } else if (kind === 'advance-add') {
    if (amount <= 0) { toast('金額を入力してね'); return; }
    update(function () {
      state.advances.push({
        id: uid(), person: fd.get('person'), date: fd.get('date'),
        memo: String(fd.get('memo') || '').trim(), amount: amount, settled: false
      });
    });
    toast('追加しました');
  }
}

/* ================= Firebase ================= */
let auth = null;
let googleProvider = null;
let fb = null; /* SDK モジュール */

async function loadFirebase() {
  const v = '10.14.1';
  const base = 'https://www.gstatic.com/firebasejs/' + v + '/';
  const appMod = await import(base + 'firebase-app.js');
  const authMod = await import(base + 'firebase-auth.js');
  const fsMod = await import(base + 'firebase-firestore.js');
  fb = { appMod: appMod, authMod: authMod, fsMod: fsMod };
  const app = appMod.initializeApp(firebaseConfig);
  auth = authMod.getAuth(app);
  googleProvider = new authMod.GoogleAuthProvider();
  const db = fsMod.getFirestore(app);
  firestore = {
    db: db,
    docRef: fsMod.doc(db, 'notebook', 'main'),
    setDoc: fsMod.setDoc
  };
  try { await authMod.getRedirectResult(auth); } catch (e) { console.warn(e); }
  authMod.onAuthStateChanged(auth, function (user) {
    if (user && ALLOWED_EMAILS.indexOf(user.email) < 0) {
      ui.user = null;
      render();
      const err = document.getElementById('login-error');
      if (err) err.textContent = 'このGoogleアカウント（' + user.email + '）では使えません。Yuka か Yuma のアカウントでログインしてね。';
      authMod.signOut(auth);
      return;
    }
    ui.user = user;
    if (user) {
      if (user.email === 'u.men0323@gmail.com') ui.person = 'yuma';
      subscribe();
    } else {
      ui.ready = false;
      render();
    }
  });
}
let unsub = null;
function subscribe() {
  if (unsub) unsub();
  unsub = fb.fsMod.onSnapshot(firestore.docRef, function (snap) {
    if (!snap.exists()) {
      state = seedState();
      ui.ready = true;
      lastSavedJson = JSON.stringify(state);
      firestore.setDoc(firestore.docRef, {
        state: state, updatedAt: new Date().toISOString(),
        updatedBy: ui.user ? ui.user.email : ''
      }).catch(function (e) { console.error(e); });
      render();
      return;
    }
    const remote = snap.data().state;
    const remoteJson = JSON.stringify(remote);
    if (remoteJson === lastSavedJson) { ui.ready = true; return; }
    const editing = document.activeElement &&
      /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (editing && ui.ready) { pendingRemote = remote; return; }
    state = remote;
    lastSavedJson = remoteJson;
    ui.ready = true;
    render();
  }, function (err) {
    console.error(err);
    setSaveStatus('データの読み込みに失敗しました');
  });
}
async function login() {
  const err = document.getElementById('login-error');
  try {
    await fb.authMod.signInWithPopup(auth, googleProvider);
  } catch (e) {
    console.warn(e);
    /* iOS Safari 等でポップアップが使えない場合はリダイレクト方式へ */
    if (e && (e.code === 'auth/popup-blocked' ||
              e.code === 'auth/popup-closed-by-user' ||
              e.code === 'auth/cancelled-popup-request' ||
              e.code === 'auth/operation-not-supported-in-this-environment')) {
      try {
        await fb.authMod.signInWithRedirect(auth, googleProvider);
        return;
      } catch (e2) { console.error(e2); }
    }
    if (err) err.textContent = 'ログインできませんでした。もう一度試してね。';
  }
}
function signOut() {
  if (fb && auth) fb.authMod.signOut(auth);
}

/* ================= デモモード ================= */
function demoSeed() {
  const s = seedState();
  const cur = currentMonthKey();
  const m = s.months[cur];
  m.income.yuma.takeHome = 300000;
  m.allowance.yuka.entries.push(
    { id: uid(), date: cur + '-03', memo: 'ランチ', amount: 1200 },
    { id: uid(), date: cur + '-05', memo: 'カフェ', amount: 800 }
  );
  m.allowance.yuka.fixed.push({ id: uid(), name: 'スマホ代', amount: 4500 });
  /* 光熱費のサンプル履歴（グラフ確認用） */
  const samples = [8200, 9100, 8600, 7400, 6900, 7800, 10200, 11800, 10900, 8800, 8400, 9300];
  for (let i = 11; i >= 0; i--) {
    const k = shiftMonth(cur, -i);
    const mm = ensureMonth(s, k);
    mm.living.utilities = {
      water: 3200 + (i % 3) * 200,
      electric: samples[11 - i],
      gas: 4100 + ((11 - i) % 4) * 350
    };
  }
  m.living.expenses[0].amount = 86400;
  m.living.expenses[1].amount = 12300;
  m.living.expenses[2].amount = 98000;
  s.advances.push({
    id: uid(), person: 'yuma', date: todayStr(), memo: '洗剤とティッシュ',
    amount: 1480, settled: false
  });
  return s;
}
function initDemo() {
  ui.demo = true;
  ui.user = { email: 'demo@example.com' };
  try {
    const saved = localStorage.getItem('yumonetize-demo');
    state = saved ? JSON.parse(saved) : demoSeed();
  } catch (e) {
    state = demoSeed();
  }
  ui.ready = true;
  render();
}

/* ================= 起動 ================= */
function init() {
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('submit', onSubmit);
  document.addEventListener('focusout', function () {
    if (pendingRemote) {
      state = pendingRemote;
      pendingRemote = null;
      lastSavedJson = JSON.stringify(state);
      render();
    }
  });
  const params = new URLSearchParams(window.location.search);
  if (params.get('demo') === '1') {
    initDemo();
  } else {
    render();
    loadFirebase().catch(function (e) {
      console.error(e);
      const err = document.getElementById('login-error');
      if (err) err.textContent = '読み込みに失敗しました。通信を確認して再読み込みしてね。';
    });
  }
}
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
/* Node テスト用エクスポート（ブラウザでは無効） */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    seedState: seedState, ensureMonth: ensureMonth, residualOf: residualOf,
    planRecord: planRecord, applyRecord: applyRecord, hasRecorded: hasRecorded,
    envelopeBalance: envelopeBalance, houseSavingsTotal: houseSavingsTotal,
    bonusBalance: bonusBalance, allowanceUsed: allowanceUsed,
    utilityValue: utilityValue, shiftMonth: shiftMonth, isBonusMonth: isBonusMonth,
    demoSeed: demoSeed
  };
}
