/* SplitEase — حساب الشلة
   One file, no build step. Sections:
   data (IndexedDB) → cloud/auth → helpers → money maths → pages → sheets →
   settings → app shell (routing, theme, install, offline) → init. */
(function() {
'use strict';

const DB_NAME = 'SplitEaseDB';
const DB_VER = 4;            // v4 adds the "savings" store (savings goals)
const APP_VERSION = '2.0.0';

/* ── IndexedDB ── */
const db = {
  _db: null,
  async init() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = e => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains('groups')) {
          const gs = d.createObjectStore('groups', { keyPath: 'id' });
          gs.createIndex('name', 'name', { unique: false });
        }
        if (!d.objectStoreNames.contains('expenses')) {
          const es = d.createObjectStore('expenses', { keyPath: 'id', autoIncrement: true });
          es.createIndex('groupId', 'groupId', { unique: false });
          es.createIndex('date', 'date', { unique: false });
        }
        if (!d.objectStoreNames.contains('settlements')) {
          const ss = d.createObjectStore('settlements', { keyPath: 'id', autoIncrement: true });
          ss.createIndex('groupId', 'groupId', { unique: false });
        }
        if (!d.objectStoreNames.contains('budgets')) {
          d.createObjectStore('budgets', { keyPath: 'id' });
        }
        if (!d.objectStoreNames.contains('budgetTransactions')) {
          const bt = d.createObjectStore('budgetTransactions', { keyPath: 'id', autoIncrement: true });
          bt.createIndex('budgetId', 'budgetId', { unique: false });
          bt.createIndex('categoryId', 'categoryId', { unique: false });
        }
        if (!d.objectStoreNames.contains('personalTxs')) {
          const pt = d.createObjectStore('personalTxs', { keyPath: 'id', autoIncrement: true });
          pt.createIndex('date', 'date', { unique: false });
          pt.createIndex('category', 'category', { unique: false });
        }
        if (!d.objectStoreNames.contains('savings')) {
          d.createObjectStore('savings', { keyPath: 'id' });
        }
      };
      req.onsuccess = e => { this._db = e.target.result; resolve(); };
      req.onerror = e => reject(e.target.error);
    });
  },
  _tx(store, mode) { return this._db.transaction(store, mode).objectStore(store); },
  _req(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  getAll(store) { return this._req(this._tx(store, 'readonly').getAll()).then(r => r || []); },
  get(store, id) { return this._req(this._tx(store, 'readonly').get(id)); },
  getAllByIndex(store, index, value) {
    return this._req(this._tx(store, 'readonly').index(index).getAll(value)).then(r => r || []);
  },
  put(store, data) { return this._req(this._tx(store, 'readwrite').put(data)); },
  delete(store, id) { return this._req(this._tx(store, 'readwrite').delete(id)); },
  clear(store) { return this._req(this._tx(store, 'readwrite').clear()); }
};

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ── Supabase (optional: the app is fully usable without it) ── */
let supabaseClient = null;
try {
  if (typeof SUPABASE_CONFIG !== 'undefined' && SUPABASE_CONFIG.url && SUPABASE_CONFIG.url.includes('YOUR_PROJECT') === false) {
    supabaseClient = supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey);
  }
} catch (e) { /* not configured: local mode only */ }
if (supabaseClient) window.supabaseClient = supabaseClient;   // shared with cloud.js

const LOCAL_MODE_KEY = 'splitease-local-mode';
const authState = { user: null, session: null, initialized: false };

async function initAuth() {
  if (!supabaseClient) { authState.initialized = true; return; }
  try {
    const { data: { session }, error } = await supabaseClient.auth.getSession();
    if (!error && session) { authState.session = session; authState.user = session.user; }
  } catch (e) { console.warn('auth session read failed', e); }
  supabaseClient.auth.onAuthStateChange((event, session) => {
    authState.session = session;
    authState.user = session?.user || null;
    if (window.Cloud && window.Cloud.enabled && typeof Cloud.setUser === 'function') {
      Cloud.setUser(authState.user);
    }
    if (event === 'SIGNED_IN') { toast('دخلت على حسابك', 'success'); handleRoute(); }
    if (event === 'SIGNED_OUT') { handleRoute(); }
  });
  authState.initialized = true;
}

function isLoggedIn() { return !!(supabaseClient && authState.user); }
function usesLocalMode() { return localStorage.getItem(LOCAL_MODE_KEY) === '1'; }
/* The sign-in screen only stands in the way when an account is possible
   and the person has not already chosen to carry on without one. */
function needsAuthScreen() { return !!supabaseClient && !authState.user && !usesLocalMode(); }

/* ── Small helpers ── */
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function pad2(n) { return String(n).padStart(2, '0'); }
/* Local dates. toISOString() is UTC, which put late-evening entries on the
   next day and built month lists one month behind east of Greenwich. */
function dateKey(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function today() { return dateKey(new Date()); }
function monthOf(dateStr) { return (dateStr || '').slice(0, 7); }
function thisMonth() { return today().slice(0, 7); }
function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}
const MONTH_NAMES = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
function monthLabel(month) {
  if (!month) return '';
  const [y, m] = month.split('-').map(Number);
  return `${MONTH_NAMES[m - 1] || ''} ${y}`;
}
function dayLabel(dateStr) {
  if (!dateStr) return '';
  if (dateStr === today()) return 'اليوم';
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (dateStr === dateKey(y)) return 'مبارح';
  const [yy, mm, dd] = dateStr.split('-').map(Number);
  const d = new Date(yy, mm - 1, dd);
  return `${DAY_NAMES[d.getDay()]} ${dd} ${MONTH_NAMES[mm - 1]}`;
}
/* A date inside the month being viewed: today for the current month,
   otherwise the month's last day, so entries land where the user is looking. */
function defaultDateFor(month) {
  if (!month || month === thisMonth()) return today();
  const [y, m] = month.split('-').map(Number);
  return dateKey(new Date(y, m, 0));
}
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function num(v) { const n = parseFloat(String(v == null ? '' : v).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(',', '.')); return isFinite(n) ? n : 0; }
function ico(name, cls) { return `<svg class="icon${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#${name}"/></svg>`; }
const CHEVRON = ico('i-chevron-fwd', 'row-chevron');

/* ── Categories, drawn as coloured tiles with line icons ── */
const CATEGORIES = [
  { id: 'food',          name: 'أكل',       icon: 'i-food',     color: 'var(--sys-orange)' },
  { id: 'transport',     name: 'مواصلات',   icon: 'i-car',      color: 'var(--sys-blue)' },
  { id: 'shopping',      name: 'مشتريات',   icon: 'i-bag',      color: 'var(--sys-indigo)' },
  { id: 'bills',         name: 'فواتير',    icon: 'i-receipt',  color: 'var(--sys-pink)' },
  { id: 'housing',       name: 'البيت',     icon: 'i-house',    color: 'var(--sys-teal)' },
  { id: 'rent',          name: 'إيجار',     icon: 'i-building', color: 'var(--sys-brown)' },
  { id: 'health',        name: 'صحة',       icon: 'i-heart',    color: 'var(--sys-red)' },
  { id: 'entertainment', name: 'طلعات',     icon: 'i-game',     color: 'var(--sys-purple)' },
  { id: 'kids',          name: 'الأولاد',   icon: 'i-kids',     color: 'var(--sys-pink)' },
  { id: 'electricity',   name: 'كهربا',     icon: 'i-bolt',     color: 'var(--sys-yellow)' },
  { id: 'water',         name: 'مي',        icon: 'i-drop',     color: 'var(--sys-cyan)' },
  { id: 'internet',      name: 'إنترنت',    icon: 'i-wifi',     color: 'var(--sys-blue)' },
  { id: 'gas',           name: 'بنزين وغاز', icon: 'i-fuel',    color: 'var(--sys-orange)' },
  { id: 'maintenance',   name: 'تصليحات',   icon: 'i-wrench',   color: 'var(--sys-gray)' },
  { id: 'other',         name: 'غير',       icon: 'i-tag',      color: 'var(--sys-gray)' }
];
function category(id) {
  const c = CATEGORIES.find(x => x.id === (id === 'general' ? 'other' : id));
  if (c) return c;
  /* "custom" or free text typed in older versions */
  const text = id && id !== 'custom' ? String(id) : 'غير';
  return { id: id || 'other', name: text, icon: 'i-tag', color: 'var(--sys-gray)' };
}
function catTile(id, size) {
  const c = category(id);
  return `<span class="row-icon${size ? ' ' + size : ''}" style="background:${c.color}">${ico(c.icon)}</span>`;
}

/* Group icons: new groups store a sprite id, older ones an emoji. */
const GROUP_ICONS = ['i-house', 'i-plane', 'i-people', 'i-briefcase', 'i-graduation', 'i-heart', 'i-sparkles', 'i-umbrella', 'i-music', 'i-ball', 'i-gift', 'i-paw'];
const EMOJI_TO_ICON = { '🏡': 'i-house', '✈️': 'i-plane', '🎓': 'i-graduation', '👥': 'i-people', '💞': 'i-heart', '💼': 'i-briefcase', '🎉': 'i-sparkles', '🏝️': 'i-umbrella', '🎵': 'i-music', '⚽': 'i-ball', '🎂': 'i-gift', '🐾': 'i-paw' };
const GROUP_COLORS = ['#0A8F78', '#007AFF', '#FF9500', '#AF52DE', '#FF2D55', '#30B0C7', '#FF3B30', '#5856D6'];
function groupIcon(g) {
  const ic = g?.icon || '';
  if (ic.startsWith('i-')) return ic;
  return EMOJI_TO_ICON[ic] || 'i-people';
}
function groupTile(g, size) {
  return `<span class="row-icon${size ? ' ' + size : ''}" style="background:${esc(g?.color || GROUP_COLORS[0])}">${ico(groupIcon(g))}</span>`;
}

const CURRENCIES = ['ILS', 'USD', 'EUR', 'JOD', 'EGP', 'SAR', 'AED', 'KWD', 'QAR'];
const CURRENCY_SYMBOLS = { ILS: '₪', USD: '$', EUR: '€', JOD: 'د.أ', EGP: 'ج.م', SAR: 'ر.س', AED: 'د.إ', KWD: 'د.ك', QAR: 'ر.ق' };
const CURRENCY_NAMES = { ILS: 'شيكل', USD: 'دولار', EUR: 'يورو', JOD: 'دينار أردني', EGP: 'جنيه مصري', SAR: 'ريال سعودي', AED: 'درهم إماراتي', KWD: 'دينار كويتي', QAR: 'ريال قطري' };

function fmt(n, cur) {
  const v = round2(n);
  const sym = CURRENCY_SYMBOLS[cur || state.currency] || cur || '₪';
  const whole = Number.isInteger(v);
  return v.toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }) + ' ' + sym;
}
function fmtShort(n, cur) {
  const v = Math.round(Number(n) || 0);
  const sym = CURRENCY_SYMBOLS[cur || state.currency] || '₪';
  return (Math.abs(v) >= 10000 ? (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : v.toLocaleString('en-US')) + ' ' + sym;
}

/* ── Local profile (the person's own name, kept on this device) ── */
const LOCAL_PROFILE_KEY = 'splitease-local-profile';
function loadLocalProfile() {
  try { const raw = localStorage.getItem(LOCAL_PROFILE_KEY); return raw ? JSON.parse(raw) : null; }
  catch { return null; }
}
function storeLocalProfile(profile) {
  try { localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify(profile)); } catch { /* private mode */ }
}
function getLocalUserName() { return loadLocalProfile()?.name || ''; }
function setLocalUserName(name) {
  const p = loadLocalProfile() || {};
  p.name = String(name || '').trim();
  storeLocalProfile(p);
  state.localUserName = p.name;
  return p.name;
}
function getLocalUserInitials() {
  const name = getLocalUserName();
  return name ? name.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() : '؟';
}
function initials(name) {
  return String(name || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';
}

/* ── State ── */
function initialTheme() {
  const saved = localStorage.getItem('splitease-theme');
  if (saved) return saved;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
const state = {
  groups: [],
  currentPage: 'home',
  currentGroupId: null,
  theme: initialTheme(),
  currency: localStorage.getItem('splitease-currency') || 'ILS',
  pushEnabled: localStorage.getItem('splitease-push') === '1',
  countGroupShare: localStorage.getItem('splitease-count-group-share') !== '0',
  localUserName: getLocalUserName(),
  expensesMonth: null,
  groupTab: 'expenses'
};

async function loadState() {
  state.groups = await db.getAll('groups');
  applyTheme(state.theme);
}

/* ── Money maths ── */
function payersOf(ex) {
  if (Array.isArray(ex.paidBy)) return ex.paidBy;
  if (ex.paidBy) return [{ memberId: ex.paidBy, amount: ex.amount }];
  return [];
}

function calcBalances(groupId, expenses, settlements) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) return {};
  const balances = {};
  (group.members || []).forEach(m => { balances[m.id] = 0; });
  (expenses || []).forEach(ex => {
    payersOf(ex).forEach(p => { if (balances[p.memberId] !== undefined) balances[p.memberId] += Number(p.amount) || 0; });
    (ex.shares || []).forEach(sh => { if (balances[sh.memberId] !== undefined) balances[sh.memberId] -= Number(sh.amount) || 0; });
  });
  /* A payment from A to B: A's debt shrinks, B is owed less. */
  (settlements || []).forEach(s => {
    if (s.status && s.status !== 'paid') return;
    if (balances[s.from] !== undefined) balances[s.from] += Number(s.amount) || 0;
    if (balances[s.to] !== undefined) balances[s.to] -= Number(s.amount) || 0;
  });
  Object.keys(balances).forEach(k => { balances[k] = round2(balances[k]); });
  return balances;
}

function simplifyDebts(balances) {
  const debtors = [], creditors = [];
  for (const [id, bal] of Object.entries(balances)) {
    if (bal < -0.01) debtors.push({ id, amount: -bal });
    else if (bal > 0.01) creditors.push({ id, amount: bal });
  }
  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);
  const out = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amt = Math.min(debtors[i].amount, creditors[j].amount);
    if (amt > 0.01) out.push({ from: debtors[i].id, to: creditors[j].id, amount: round2(amt) });
    debtors[i].amount -= amt;
    creditors[j].amount -= amt;
    if (debtors[i].amount < 0.01) i++;
    if (creditors[j].amount < 0.01) j++;
  }
  return out;
}

/* Spread whole cents so the shares always add back up to the amount.
   The old equal split rounded each share and lost the odd cent. */
function spreadCents(amount, weights) {
  const total = weights.reduce((s, w) => s + w, 0);
  const cents = Math.round(amount * 100);
  if (total <= 0) return weights.map(() => 0);
  const raw = weights.map(w => cents * w / total);
  const base = raw.map(Math.floor);
  let left = cents - base.reduce((s, v) => s + v, 0);
  const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; left > 0 && k < order.length; k++, left--) base[order[k].i] += 1;
  return base.map(c => c / 100);
}

function calcShares(amount, type, members, values) {
  const m = (members || []).filter(mm => !mm._deleted);
  if (!m.length) return [];
  const val = id => Number(values?.[id]) || 0;
  let amounts;
  if (type === 'exact') amounts = m.map(mm => round2(val(mm.id)));
  else if (type === 'percent') amounts = spreadCents(amount, m.map(mm => val(mm.id)));
  else if (type === 'shares') amounts = spreadCents(amount, m.map(mm => (values?.[mm.id] === undefined || values?.[mm.id] === '' ? 1 : val(mm.id))));
  else amounts = spreadCents(amount, m.map(() => 1));
  return m.map((mm, i) => ({ memberId: mm.id, amount: amounts[i] }));
}

/* Which member of a group is the person holding this phone. New groups
   record it; older ones are matched by the name saved in the profile. */
function myMemberId(group) {
  if (!group) return null;
  if (group.meId && (group.members || []).some(m => m.id === group.meId)) return group.meId;
  const mine = getLocalUserName().trim().toLowerCase();
  if (!mine) return null;
  const hit = (group.members || []).find(m => (m.name || '').trim().toLowerCase() === mine);
  return hit ? hit.id : null;
}

async function groupData(group) {
  const [expenses, settlements] = await Promise.all([
    db.getAllByIndex('expenses', 'groupId', group.id).catch(() => []),
    db.getAllByIndex('settlements', 'groupId', group.id).catch(() => [])
  ]);
  return { expenses, settlements, balances: calcBalances(group.id, expenses, settlements) };
}

/* What the person owes and is owed across every group, in each group's currency. */
async function myGroupTotals() {
  let owedToMe = 0, iOwe = 0, unknown = 0;
  const perGroup = {};
  for (const g of state.groups) {
    const { balances } = await groupData(g);
    const me = myMemberId(g);
    if (!me) { unknown++; perGroup[g.id] = null; continue; }
    const b = balances[me] || 0;
    perGroup[g.id] = b;
    if ((g.currency || state.currency) !== state.currency) continue;
    if (b > 0.01) owedToMe += b; else if (b < -0.01) iOwe += -b;
  }
  return { owedToMe: round2(owedToMe), iOwe: round2(iOwe), unknown, perGroup };
}

/* Everything the person spent: own entries, older budget entries, and,
   when switched on, their share of group expenses. */
async function mySpending() {
  const [personal, budgets, budgetTxs] = await Promise.all([
    db.getAll('personalTxs'), db.getAll('budgets'), db.getAll('budgetTransactions')
  ]);
  const items = personal.map(p => ({
    kind: 'personal', id: p.id, description: p.description, amount: Number(p.amount) || 0,
    date: p.date || (p.createdAt || '').slice(0, 10), category: p.category || 'other'
  }));
  const budgetMonth = {};
  budgets.forEach(b => { budgetMonth[b.id] = b.month; });
  budgetTxs.forEach(t => {
    const month = budgetMonth[t.budgetId];
    if (!month) return;
    const date = t.date && monthOf(t.date) === month ? t.date : (monthOf((t.createdAt || '').slice(0, 10)) === month ? t.createdAt.slice(0, 10) : month + '-01');
    items.push({ kind: 'budget', id: t.id, budgetId: t.budgetId, description: t.description, amount: Number(t.amount) || 0, date, category: t.categoryId || 'other' });
  });
  if (state.countGroupShare) {
    for (const g of state.groups) {
      if ((g.currency || state.currency) !== state.currency) continue;
      const me = myMemberId(g);
      if (!me) continue;
      const exs = await db.getAllByIndex('expenses', 'groupId', g.id).catch(() => []);
      exs.forEach(ex => {
        const share = (ex.shares || []).find(s => s.memberId === me);
        if (!share || !(Number(share.amount) > 0)) return;
        items.push({ kind: 'group', id: ex.id, groupId: g.id, groupName: g.name, description: ex.description, amount: Number(share.amount), date: ex.date, category: ex.category || 'other' });
      });
    }
  }
  return items;
}

async function savingsGoals() {
  const goals = await db.getAll('savings');
  goals.forEach(g => {
    g.deposits = Array.isArray(g.deposits) ? g.deposits : [];
    g.saved = round2(g.deposits.reduce((s, d) => s + (Number(d.amount) || 0), 0));
  });
  goals.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  return goals;
}
function savedInMonth(goals, month) {
  return round2(goals.reduce((s, g) => s + g.deposits.filter(d => monthOf(d.date) === month).reduce((a, d) => a + (Number(d.amount) || 0), 0), 0));
}

async function budgetForMonth(month) {
  const budgets = await db.getAll('budgets');
  const list = budgets.filter(b => b.month === month);
  if (!list.length) return null;
  return { list, income: round2(list.reduce((s, b) => s + (Number(b.income) || 0), 0)), id: list[0].id };
}

/* One summary for a month, shared by Home and Budget so they never disagree. */
async function monthSummary(month) {
  const [spending, goals, budget] = await Promise.all([mySpending(), savingsGoals(), budgetForMonth(month)]);
  const items = spending.filter(i => monthOf(i.date) === month);
  const spent = round2(items.reduce((s, i) => s + i.amount, 0));
  const saved = savedInMonth(goals, month);
  const income = budget ? budget.income : 0;
  return { month, items, spending, goals, budget, spent, saved, income, left: round2(income - spent - saved) };
}

/* ══════════════════════════ Pages ══════════════════════════ */

function setPage(html) {
  const el = document.getElementById('appContent');
  el.innerHTML = html;
  /* restart the page entrance animation */
  el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
}

function pageHeader(title, sub, actions) {
  return `
    <header class="page-header">
      <div>
        <h1>${title}</h1>
        ${sub ? `<p class="page-sub">${sub}</p>` : ''}
      </div>
      ${actions ? `<div class="header-actions">${actions}</div>` : ''}
    </header>`;
}
function addBtn(onclick, label) {
  return `<button class="icon-btn is-filled" onclick="${onclick}" aria-label="${label}">${ico('i-plus')}</button>`;
}
function emptyState(icon, title, text, btnLabel, onclick) {
  return `
    <div class="empty-state">
      <div class="empty-icon">${ico(icon)}</div>
      <h3>${title}</h3>
      <p>${text}</p>
      ${btnLabel ? `<button class="btn btn-primary" onclick="${onclick}">${ico('i-plus')} ${btnLabel}</button>` : ''}
    </div>`;
}
function spendRow(it, i) {
  const sub = it.kind === 'group'
    ? `حصتك من ${esc(it.groupName)} · ${dayLabel(it.date)}`
    : `${esc(category(it.category).name)} · ${dayLabel(it.date)}`;
  const open = it.kind === 'group'
    ? `showExpenseDetail('${esc(it.groupId)}','${esc(it.id)}')`
    : `showSpendDetail('${it.kind}','${esc(it.id)}')`;
  return `
    <button class="list-row has-icon" style="--i:${i}" onclick="${open}">
      ${catTile(it.category)}
      <div class="row-main">
        <div class="row-title">${esc(it.description || category(it.category).name)}</div>
        <div class="row-sub">${sub}</div>
      </div>
      <div class="row-value is-strong">${fmt(it.amount)}</div>
    </button>`;
}

/* ── Home: the month at a glance ── */
async function renderDashboard() {
  const month = thisMonth();
  const [sum, totals] = await Promise.all([monthSummary(month), myGroupTotals()]);
  const name = getLocalUserName();
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'صباح الخير' : 'مسا الخير';

  let hero;
  if (sum.budget) {
    const used = sum.income > 0 ? Math.min(100, Math.round(((sum.spent + sum.saved) / sum.income) * 100)) : 100;
    const over = sum.left < 0;
    hero = `
      <section class="hero-card" aria-label="ملخص الشهر">
        <div class="hero-label">${over ? 'صرفت أكثر من ميزانيتك بـ' : 'ضايلك هالشهر'}</div>
        <div class="hero-value">${fmt(Math.abs(sum.left))}</div>
        <div class="hero-meter${over ? ' is-over' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${used}" aria-label="قديش استعملت من الميزانية"><span style="width:${used}%"></span></div>
        <div class="hero-row">
          <div>ميزانية ${esc(MONTH_NAMES[Number(month.slice(5)) - 1])}<strong>${fmt(sum.income)}</strong></div>
          <div>صرفت<strong>${fmt(sum.spent)}</strong></div>
          <div>ادخرت<strong>${fmt(sum.saved)}</strong></div>
        </div>
        <button class="hero-cta" onclick="showAddPersonal()">${ico('i-plus')} سجّل مصروف</button>
      </section>`;
  } else {
    hero = `
      <section class="hero-card" aria-label="ملخص الشهر">
        <div class="hero-label">صرفت هالشهر</div>
        <div class="hero-value">${fmt(sum.spent)}</div>
        <div class="hero-sub">حدد قديش بدك تصرف هالشهر، وبنقلك قديش ضايلك أول بأول.</div>
        <div class="btn-row" style="margin-top:14px">
          <button class="hero-cta" onclick="showAddPersonal()">${ico('i-plus')} سجّل مصروف</button>
          <button class="hero-cta" onclick="showBudgetSheet('${month}')">${ico('i-wallet')} حدد الميزانية</button>
        </div>
      </section>`;
  }

  /* last 7 days of own spending */
  const days = [];
  for (let k = 6; k >= 0; k--) { const d = new Date(); d.setDate(d.getDate() - k); days.push(dateKey(d)); }
  const perDay = days.map(d => round2(sum.spending.filter(i => i.date === d).reduce((s, i) => s + i.amount, 0)));
  const maxDay = Math.max(...perDay, 1);
  const week = `
    <div class="card">
      <div class="card-header"><h2>آخر ٧ أيام</h2><span class="row-sub">${fmt(perDay.reduce((s, v) => s + v, 0))}</span></div>
      <div class="week-chart" role="img" aria-label="مصاريفك بآخر سبع أيام">
        ${days.map((d, i) => {
          const [y, m, dd] = d.split('-').map(Number);
          const label = DAY_NAMES[new Date(y, m - 1, dd).getDay()].replace('ال', '');
          const h = perDay[i] > 0 ? Math.max(6, Math.round(perDay[i] / maxDay * 100)) : 4;
          return `<div class="week-bar${perDay[i] > 0 ? ' has-value' : ''}${d === today() ? ' is-today' : ''}" style="--i:${i}">
            <span class="week-bar-val">${perDay[i] > 0 ? fmtShort(perDay[i]).replace(/ .*/, '') : ''}</span>
            <span class="week-bar-track"><span class="week-bar-fill" style="height:${h}%"></span></span>
            <span class="week-bar-label">${label}</span>
          </div>`;
        }).join('')}
      </div>
    </div>`;

  const recent = sum.spending.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 5);
  const owedNote = totals.unknown && state.groups.length ? 'حدد مين إنت بكل مجموعة' : (state.groups.length ? 'بكل المجموعات' : 'ما في مجموعات');

  setPage(`
    ${pageHeader(name ? `${hello} ${esc(name.split(' ')[0])}` : 'الرئيسية', monthLabel(month),
      `<button class="icon-btn is-plain" onclick="navigate('settings')" aria-label="الإعدادات">${ico('i-gear')}</button>${addBtn('showQuickAdd()', 'إضافة')}`)}
    ${hero}
    <div class="tile-grid stagger">
      <a class="tile" href="#personal" style="--i:0">
        <span class="tile-label" style="color:var(--sys-orange)">${ico('i-list')} صرفت هالشهر</span>
        <span class="tile-value">${fmt(sum.spent)}</span>
        <span class="tile-sub">${sum.items.length} مصروف</span>
      </a>
      <a class="tile" href="#savings" style="--i:1">
        <span class="tile-label" style="color:var(--sys-green)">${ico('i-jar')} ادخرت هالشهر</span>
        <span class="tile-value">${fmt(sum.saved)}</span>
        <span class="tile-sub">${sum.goals.length ? `المجموع ${fmt(sum.goals.reduce((s, g) => s + g.saved, 0))}` : 'ما في أهداف بعد'}</span>
      </a>
      <a class="tile" href="#groups" style="--i:2">
        <span class="tile-label" style="color:var(--positive)">${ico('i-arrow-down')} إلك عند الناس</span>
        <span class="tile-value positive">${fmt(totals.owedToMe)}</span>
        <span class="tile-sub">${owedNote}</span>
      </a>
      <a class="tile" href="#groups" style="--i:3">
        <span class="tile-label" style="color:var(--negative)">${ico('i-arrow-up')} عليك للناس</span>
        <span class="tile-value${totals.iOwe > 0 ? ' negative' : ''}">${fmt(totals.iOwe)}</span>
        <span class="tile-sub">${owedNote}</span>
      </a>
    </div>
    ${week}
    <section class="section">
      <h2 class="section-title is-large">آخر المصاريف ${recent.length ? `<a href="#personal">عرض الكل</a>` : ''}</h2>
      ${recent.length ? `<div class="list stagger">${recent.map(spendRow).join('')}</div>`
        : `<div class="card">${emptyState('i-receipt', 'ما سجلت ولا مصروف', 'سجّل أي اشي بتصرفه، مثلاً قهوة أو بنزين، وبتشوف وين بتروح مصاريك.', 'سجّل أول مصروف', 'showAddPersonal()')}</div>`}
    </section>
  `);
}

/* Quick add, reachable from every page header */
function showQuickAdd() {
  const groups = state.groups;
  showModal('شو بدك تضيف؟', `
    <div class="section">
      <div class="list">
        <button class="list-row has-icon" onclick="closeModal();showAddPersonal()">
          <span class="row-icon" style="background:var(--sys-orange)">${ico('i-receipt')}</span>
          <div class="row-main"><div class="row-title">مصروف إلي</div><div class="row-sub">إشي دفعته لحالك</div></div>${CHEVRON}
        </button>
        <button class="list-row has-icon" onclick="closeModal();showSavingsQuick()">
          <span class="row-icon" style="background:var(--sys-green)">${ico('i-jar')}</span>
          <div class="row-main"><div class="row-title">مصاري للادخار</div><div class="row-sub">حطها بهدف ادخار</div></div>${CHEVRON}
        </button>
        <button class="list-row has-icon" onclick="closeModal();showBudgetSheet('${thisMonth()}')">
          <span class="row-icon" style="background:var(--sys-teal)">${ico('i-wallet')}</span>
          <div class="row-main"><div class="row-title">ميزانية الشهر</div><div class="row-sub">قديش بدك تصرف هالشهر</div></div>${CHEVRON}
        </button>
      </div>
    </div>
    <div class="section">
      <h3 class="section-title">مصروف مشترك مع مجموعة</h3>
      <div class="list">
        ${groups.map(g => `
          <button class="list-row has-icon" onclick="closeModal();showAddExpense('${esc(g.id)}')">
            ${groupTile(g)}
            <div class="row-main"><div class="row-title">${esc(g.name)}</div><div class="row-sub">${(g.members || []).length} أشخاص</div></div>${CHEVRON}
          </button>`).join('')}
        <button class="list-row has-icon" onclick="closeModal();showCreateGroup()">
          <span class="row-icon is-soft">${ico('i-plus')}</span>
          <div class="row-main"><div class="row-title" style="color:var(--primary)">مجموعة جديدة</div></div>
        </button>
      </div>
    </div>
  `);
}

/* ── Expenses: everything I spent, month by month ── */
async function renderPersonal() {
  const month = state.expensesMonth || thisMonth();
  const all = await mySpending();
  const items = all.filter(i => monthOf(i.date) === month).sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(b.id).localeCompare(String(a.id)));
  const total = round2(items.reduce((s, i) => s + i.amount, 0));
  const byCat = {};
  items.forEach(i => { byCat[i.category] = (byCat[i.category] || 0) + i.amount; });
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);

  const byDay = {};
  items.forEach(i => { (byDay[i.date] = byDay[i.date] || []).push(i); });
  const dayKeys = Object.keys(byDay).sort().reverse();
  const isCurrent = month === thisMonth();

  setPage(`
    ${pageHeader('المصاريف', 'كل اللي صرفته، يوم بيوم', addBtn('showAddPersonal()', 'سجّل مصروف'))}
    <div class="month-nav" role="group" aria-label="اختار الشهر">
      <button class="icon-btn is-plain" onclick="moveExpensesMonth(-1)" aria-label="الشهر اللي قبل">${ico('i-chevron-back')}</button>
      <div class="month-nav-label"><strong>${monthLabel(month)}</strong><span>${fmt(total)}</span></div>
      <button class="icon-btn is-plain" onclick="moveExpensesMonth(1)" aria-label="الشهر اللي بعد" ${isCurrent ? 'disabled' : ''}>${ico('i-chevron-fwd')}</button>
    </div>
    ${cats.length ? `
      <div class="card">
        <div class="split-bar" aria-hidden="true">${cats.map(([c, v]) => `<span style="width:${(v / total * 100).toFixed(1)}%;background:${category(c).color}"></span>`).join('')}</div>
        <div class="list">
          ${cats.slice(0, 5).map(([c, v]) => `
            <div class="list-row has-icon">
              ${catTile(c)}
              <div class="row-main"><div class="row-title">${esc(category(c).name)}</div></div>
              <div class="row-value">${Math.round(v / total * 100)}%</div>
              <div class="row-value is-strong">${fmt(v)}</div>
            </div>`).join('')}
        </div>
      </div>` : ''}
    ${dayKeys.length ? dayKeys.map(d => `
      <section class="section">
        <h2 class="section-title">${dayLabel(d)}<span>${fmt(byDay[d].reduce((s, i) => s + i.amount, 0))}</span></h2>
        <div class="list stagger">${byDay[d].map(spendRow).join('')}</div>
      </section>`).join('')
      : `<div class="card">${emptyState('i-receipt', isCurrent ? 'ما في مصاريف هالشهر' : 'ما في مصاريف بهالشهر', 'كل مصروف بتسجله بيبيّن هون مرتب حسب اليوم.', 'سجّل مصروف', 'showAddPersonal()')}</div>`}
    ${state.countGroupShare && state.groups.length ? `<p class="section-footer">حصتك من مصاريف المجموعات محسوبة هون كمان. بتقدر توقف هالاشي من الإعدادات.</p>` : ''}
  `);
}
function moveExpensesMonth(delta) {
  const next = shiftMonth(state.expensesMonth || thisMonth(), delta);
  if (next > thisMonth()) return;
  state.expensesMonth = next;
  renderPersonal();
}

/* ── Budget: one number per month, and how much of it is left ── */
async function renderBudgetList() {
  const month = thisMonth();
  const [sum, budgets, spending, goals] = await Promise.all([monthSummary(month), db.getAll('budgets'), mySpending(), savingsGoals()]);
  const months = [...new Set(budgets.map(b => b.month).filter(Boolean))].filter(m => m !== month).sort().reverse();

  const card = (m, s) => {
    const used = s.income > 0 ? Math.round((s.spent + s.saved) / s.income * 100) : 0;
    return `
      <a class="list-row has-icon" href="#budgetDetail/${m}">
        <span class="row-icon" style="background:${s.left < 0 ? 'var(--sys-red)' : 'var(--sys-teal)'}">${ico('i-calendar')}</span>
        <div class="row-main">
          <div class="row-title">${monthLabel(m)}</div>
          <div class="row-sub">صرفت ${fmt(s.spent)} من ${fmt(s.income)} (${used}%)</div>
        </div>
        <div class="row-value ${s.left < 0 ? 'negative' : 'positive'}">${s.left < 0 ? '−' : ''}${fmt(Math.abs(s.left))}</div>
        ${CHEVRON}
      </a>`;
  };
  const summarize = m => {
    const items = spending.filter(i => monthOf(i.date) === m);
    const income = round2(budgets.filter(b => b.month === m).reduce((s, b) => s + (Number(b.income) || 0), 0));
    const spent = round2(items.reduce((s, i) => s + i.amount, 0));
    const saved = savedInMonth(goals, m);
    return { income, spent, saved, left: round2(income - spent - saved) };
  };

  setPage(`
    ${pageHeader('الميزانية', 'قديش بدك تصرف بالشهر، وقديش ضايلك', sum.budget ? addBtn('showAddPersonal()', 'سجّل مصروف') : '')}
    ${sum.budget ? budgetHero(sum, true) : `
      <div class="card">${emptyState('i-wallet', `ما حددت ميزانية ${MONTH_NAMES[Number(month.slice(5)) - 1]}`, 'اكتب قديش معك تصرف هالشهر (راتبك مثلاً). كل مصروف بتسجله بينقص منها، والادخار كمان.', 'حدد ميزانية الشهر', `showBudgetSheet('${month}')`)}</div>`}
    ${sum.budget ? budgetBreakdown(sum) : ''}
    ${months.length ? `
      <section class="section">
        <h2 class="section-title">الشهور اللي قبل</h2>
        <div class="list">${months.map(m => card(m, summarize(m))).join('')}</div>
      </section>` : ''}
    <section class="section">
      <div class="list">
        <button class="list-row has-icon" onclick="showBudgetSheet('${shiftMonth(month, 1)}')">
          <span class="row-icon is-soft">${ico('i-plus')}</span>
          <div class="row-main"><div class="row-title" style="color:var(--primary)">جهّز ميزانية الشهر الجاي</div></div>
        </button>
      </div>
    </section>
  `);
}

function budgetHero(sum, withLink) {
  const used = sum.income > 0 ? Math.min(100, Math.round((sum.spent + sum.saved) / sum.income * 100)) : 100;
  const over = sum.left < 0;
  return `
    <section class="hero-card" aria-label="ميزانية ${monthLabel(sum.month)}">
      <div class="hero-label">${over ? 'صرفت أكثر من الميزانية بـ' : 'ضايلك'}</div>
      <div class="hero-value">${fmt(Math.abs(sum.left))}</div>
      <div class="hero-meter${over ? ' is-over' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${used}" aria-label="قديش استعملت من الميزانية"><span style="width:${used}%"></span></div>
      <div class="hero-row">
        <div>الميزانية<strong>${fmt(sum.income)}</strong></div>
        <div>صرفت<strong>${fmt(sum.spent)}</strong></div>
        <div>ادخرت<strong>${fmt(sum.saved)}</strong></div>
      </div>
      <div class="btn-row" style="margin-top:14px">
        <button class="hero-cta" onclick="showAddPersonal('${sum.month}')">${ico('i-plus')} سجّل مصروف</button>
        <button class="hero-cta" onclick="showBudgetSheet('${sum.month}')">${ico('i-pencil')} عدّل الميزانية</button>
      </div>
      ${withLink ? '' : ''}
    </section>`;
}

function budgetBreakdown(sum) {
  const byCat = {};
  sum.items.forEach(i => { byCat[i.category] = (byCat[i.category] || 0) + i.amount; });
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const days = new Date(Number(sum.month.slice(0, 4)), Number(sum.month.slice(5)), 0).getDate();
  const isCurrent = sum.month === thisMonth();
  const daysLeft = isCurrent ? days - new Date().getDate() + 1 : 0;
  const perDay = isCurrent && sum.left > 0 ? sum.left / daysLeft : 0;
  return `
    ${isCurrent && sum.left > 0 ? `
      <div class="notice">
        <span class="row-icon" style="background:var(--sys-blue)">${ico('i-info')}</span>
        <div class="notice-body"><strong>بتقدر تصرف حوالي ${fmt(perDay)} باليوم</strong>ضايل ${daysLeft} يوم للشهر.</div>
      </div>` : ''}
    <section class="section">
      <h2 class="section-title is-large">وين راحت المصاري ${sum.items.length ? `<a href="#personal">كل المصاريف</a>` : ''}</h2>
      ${cats.length ? `
        <div class="card">
          <div class="split-bar" aria-hidden="true">${cats.map(([c, v]) => `<span style="width:${(v / sum.spent * 100).toFixed(1)}%;background:${category(c).color}"></span>`).join('')}</div>
          <div class="list">
            ${cats.map(([c, v]) => `
              <div class="list-row has-icon">
                ${catTile(c)}
                <div class="row-main"><div class="row-title">${esc(category(c).name)}</div></div>
                <div class="row-value">${Math.round(v / sum.spent * 100)}%</div>
                <div class="row-value is-strong">${fmt(v)}</div>
              </div>`).join('')}
            ${sum.saved > 0 ? `
              <a class="list-row has-icon" href="#savings">
                <span class="row-icon" style="background:var(--sys-green)">${ico('i-jar')}</span>
                <div class="row-main"><div class="row-title">ادخار</div></div>
                <div class="row-value is-strong positive">${fmt(sum.saved)}</div>${CHEVRON}
              </a>` : ''}
          </div>
        </div>` : `<div class="card"><p class="row-sub is-wrap" style="text-align:center;padding:12px">لسا ما سجلت مصاريف بهالشهر.</p></div>`}
    </section>`;
}

async function renderBudgetDetail(param) {
  /* Accepts a month (YYYY-MM) or, from older links, a budget id. */
  let month = param;
  if (!/^\d{4}-\d{2}$/.test(param || '')) {
    const b = param ? await db.get('budgets', param) : null;
    if (!b) { navigate('budget'); return; }
    month = b.month;
  }
  if (month === thisMonth()) { history.replaceState(null, '', '#budget'); return renderBudgetList(); }
  const sum = await monthSummary(month);
  const rows = sum.items.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  setPage(`
    <div class="nav-row">
      <a class="back-btn" href="#budget">${ico('i-chevron-back')} الميزانية</a>
      <div class="header-actions">
        ${sum.budget ? `<button class="icon-btn is-danger" onclick="deleteBudget('${month}')" aria-label="احذف ميزانية الشهر">${ico('i-trash')}</button>` : ''}
      </div>
    </div>
    ${pageHeader(monthLabel(month))}
    ${sum.budget ? budgetHero(sum) : `<div class="card">${emptyState('i-wallet', 'ما في ميزانية لهالشهر', 'حددها وبنحسبلك قديش ضايلك.', 'حدد الميزانية', `showBudgetSheet('${month}')`)}</div>`}
    ${sum.budget ? budgetBreakdown(sum) : ''}
    ${rows.length ? `
      <section class="section">
        <h2 class="section-title">المصاريف</h2>
        <div class="list stagger">${rows.map(spendRow).join('')}</div>
      </section>` : ''}
  `);
}

/* ── Savings: goals you put money towards ── */
async function renderSavings() {
  const goals = await savingsGoals();
  const total = round2(goals.reduce((s, g) => s + g.saved, 0));
  const month = savedInMonth(goals, thisMonth());
  setPage(`
    ${pageHeader('الادخار', 'أهداف بتجمعلها مصاري', addBtn('showGoalSheet()', 'هدف جديد'))}
    <section class="hero-card is-savings" aria-label="مجموع الادخار">
      <div class="hero-label">مجموع اللي ادخرته</div>
      <div class="hero-value">${fmt(total)}</div>
      <div class="hero-sub">هالشهر حطيت ${fmt(month)}${month > 0 ? '، وهاد بينحسب من ميزانية الشهر' : ''}</div>
      ${goals.length ? `<button class="hero-cta" style="margin-top:14px" onclick="showSavingsQuick()">${ico('i-plus')} حط مصاري</button>` : ''}
    </section>
    ${goals.length ? `
      <section class="section">
        <h2 class="section-title is-large">أهدافك</h2>
        <div class="list stagger">
          ${goals.map((g, i) => {
            const pct = g.target > 0 ? Math.min(100, Math.round(g.saved / g.target * 100)) : 0;
            return `
              <button class="list-row has-icon goal-row" style="--i:${i}" onclick="showGoalDetail('${esc(g.id)}')">
                <span class="row-icon is-lg" style="background:${pct >= 100 ? 'var(--sys-green)' : 'var(--sys-mint)'}">${ico(pct >= 100 ? 'i-checkcircle' : 'i-jar')}</span>
                <div class="row-main">
                  <div class="row-title is-strong">${esc(g.name)}</div>
                  <div class="goal-meter" aria-hidden="true"><span style="width:${pct}%"></span></div>
                  <div class="row-sub">${fmt(g.saved)} من ${fmt(g.target)}${pct >= 100 ? ' · وصلت للهدف' : ` · ضايل ${fmt(Math.max(0, g.target - g.saved))}`}</div>
                </div>
                <div class="row-value">${pct}%</div>
                ${CHEVRON}
              </button>`;
          }).join('')}
        </div>
      </section>`
      : `<div class="card">${emptyState('i-jar', 'ابدأ أول هدف', 'مثلاً: سيارة، سفرة، أو صندوق للطوارئ. حدد المبلغ وحط فيه كل ما قدرت.', 'هدف جديد', 'showGoalSheet()')}</div>`}
  `);
}

/* ── Groups: shared expenses and who owes whom ── */
function balanceText(b, cur) {
  if (b == null) return '<span class="row-value">حدد مين إنت</span>';
  if (b > 0.01) return `<span class="row-value positive">إلك ${fmt(b, cur)}</span>`;
  if (b < -0.01) return `<span class="row-value negative">عليك ${fmt(-b, cur)}</span>`;
  return '<span class="row-value">خالص</span>';
}

async function renderGroups() {
  const totals = await myGroupTotals();
  const cloudOn = !!(window.Cloud && window.Cloud.enabled);
  const groups = state.groups.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  setPage(`
    ${pageHeader('المجموعات', 'مصاريف مشتركة مع العيلة أو الشلة', addBtn('showCreateGroup()', 'مجموعة جديدة'))}
    ${groups.length ? `
      <div class="tile-grid">
        <div class="tile"><span class="tile-label" style="color:var(--positive)">${ico('i-arrow-down')} إلك</span><span class="tile-value positive">${fmt(totals.owedToMe)}</span></div>
        <div class="tile"><span class="tile-label" style="color:var(--negative)">${ico('i-arrow-up')} عليك</span><span class="tile-value${totals.iOwe > 0 ? ' negative' : ''}">${fmt(totals.iOwe)}</span></div>
      </div>
      ${groups.length > 5 ? `<div class="search-bar">${ico('i-search')}<input class="form-input" type="search" placeholder="دوّر على مجموعة" aria-label="دوّر على مجموعة" oninput="filterGroups(this.value)"></div>` : ''}
      <div class="list stagger" id="groupsList">
        ${groups.map((g, i) => `
          <a class="list-row has-icon" style="--i:${i}" href="#group/${esc(g.id)}" data-name="${esc((g.name || '').toLowerCase())}">
            ${groupTile(g, 'is-lg')}
            <div class="row-main">
              <div class="row-title is-strong">${esc(g.name)}</div>
              <div class="row-sub">${(g.members || []).map(m => esc(m.name)).join('، ')}</div>
            </div>
            ${balanceText(totals.perGroup[g.id], g.currency)}
            ${CHEVRON}
          </a>`).join('')}
      </div>
      <p class="section-footer">${cloudOn ? 'هالمجموعات محفوظة على جهازك. للمشاركة مع الناس من تلفوناتهم استعمل المجموعات السحابية.' : 'هالمجموعات محفوظة على جهازك بس. إنت اللي بتسجل المصاريف عن الكل.'}</p>`
      : `<div class="card">${emptyState('i-people', 'ما في مجموعات', 'اعمل مجموعة للبيت أو للشلة أو لسفرة، وسجّل مين دفع وقديش. التطبيق بيحسب مين إله ومين عليه.', 'مجموعة جديدة', 'showCreateGroup()')}</div>`}
    ${cloudOn ? `
      <section class="section" style="margin-top:22px">
        <div class="list">
          <a class="list-row has-icon" href="#cloud">
            <span class="row-icon" style="background:var(--sys-blue)">${ico('i-cloud')}</span>
            <div class="row-main"><div class="row-title">المجموعات السحابية</div><div class="row-sub">كل واحد بيضيف من تلفونه</div></div>${CHEVRON}
          </a>
          <a class="list-row has-icon" href="#join">
            <span class="row-icon" style="background:var(--sys-indigo)">${ico('i-link')}</span>
            <div class="row-main"><div class="row-title">انضم بكود دعوة</div></div>${CHEVRON}
          </a>
        </div>
      </section>` : ''}
  `);
}

function filterGroups(q) {
  const term = String(q || '').trim().toLowerCase();
  document.querySelectorAll('#groupsList .list-row').forEach(el => {
    el.hidden = term && !(el.dataset.name || '').includes(term);
  });
}

async function renderGroupPage(groupId) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) { navigate('groups'); return; }
  state.currentGroupId = groupId;
  const { expenses, settlements, balances } = await groupData(group);
  const me = myMemberId(group);
  const myBal = me ? (balances[me] || 0) : null;
  const debts = simplifyDebts(balances);
  const total = round2(expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const cur = group.currency;

  let heroLabel, heroValue;
  if (myBal == null) { heroLabel = 'مجموع المصاريف'; heroValue = fmt(total, cur); }
  else if (myBal > 0.01) { heroLabel = 'إلك بهالمجموعة'; heroValue = fmt(myBal, cur); }
  else if (myBal < -0.01) { heroLabel = 'عليك بهالمجموعة'; heroValue = fmt(-myBal, cur); }
  else { heroLabel = debts.length ? 'إنت خالص' : 'كلكم خالصين'; heroValue = fmt(0, cur); }

  setPage(`
    <div class="nav-row">
      <a class="back-btn" href="#groups">${ico('i-chevron-back')} المجموعات</a>
      <div class="header-actions">
        <button class="icon-btn is-plain" onclick="showInviteModal('${esc(group.id)}')" aria-label="شارك الحساب">${ico('i-share')}</button>
        <button class="icon-btn is-plain" onclick="showCreateGroup('${esc(group.id)}')" aria-label="عدّل المجموعة">${ico('i-pencil')}</button>
      </div>
    </div>
    <header class="page-header group-header">
      <div style="display:flex;align-items:center;gap:12px;min-width:0">
        ${groupTile(group, 'is-lg')}
        <div style="min-width:0">
          <h1>${esc(group.name)}</h1>
          <p class="page-sub">${(group.members || []).length} أشخاص · ${CURRENCY_NAMES[cur] || cur}</p>
        </div>
      </div>
    </header>
    ${me ? '' : whoAmINotice(group)}
    <section class="hero-card" aria-label="وضعك بالمجموعة">
      <div class="hero-label">${heroLabel}</div>
      <div class="hero-value">${heroValue}</div>
      <div class="hero-sub">مجموع مصاريف المجموعة ${fmt(total, cur)}</div>
      <div class="btn-row" style="margin-top:14px">
        <button class="hero-cta" onclick="showAddExpense('${esc(group.id)}')">${ico('i-plus')} مصروف</button>
        <button class="hero-cta" onclick="showSettleModal('${esc(group.id)}')" ${debts.length ? '' : 'disabled'}>${ico('i-swap')} تسديد</button>
      </div>
    </section>
    <div class="segmented" role="tablist" aria-label="أقسام المجموعة">
      <button class="segment${state.groupTab === 'expenses' ? ' active' : ''}" role="tab" aria-selected="${state.groupTab === 'expenses'}" data-tab="expenses" onclick="switchGroupTab('expenses','${esc(group.id)}')">المصاريف</button>
      <button class="segment${state.groupTab === 'balances' ? ' active' : ''}" role="tab" aria-selected="${state.groupTab === 'balances'}" data-tab="balances" onclick="switchGroupTab('balances','${esc(group.id)}')">مين لمين</button>
      <button class="segment${state.groupTab === 'settlements' ? ' active' : ''}" role="tab" aria-selected="${state.groupTab === 'settlements'}" data-tab="settlements" onclick="switchGroupTab('settlements','${esc(group.id)}')">التسديدات</button>
    </div>
    <div id="groupTabContent" role="tabpanel">${groupTabHtml(state.groupTab, group, expenses, settlements, balances)}</div>
  `);
}

function whoAmINotice(group) {
  return `
    <div class="notice">
      <span class="row-icon" style="background:var(--sys-orange)">${ico('i-person')}</span>
      <div class="notice-body">
        <strong>مين إنت بهالمجموعة؟</strong>
        عشان نحسبلك قديش إلك وقديش عليك.
        <div class="chip-row">
          ${(group.members || []).map(m => `<button class="mini-btn" onclick="setMe('${esc(group.id)}','${esc(m.id)}')">${esc(m.name)}</button>`).join('')}
        </div>
      </div>
    </div>`;
}

async function setMe(groupId, memberId) {
  const g = state.groups.find(x => x.id === groupId);
  if (!g) return;
  g.meId = memberId;
  await db.put('groups', g);
  toast('تمام، عرفناك', 'success');
  renderGroupPage(groupId);
}

function groupTabHtml(tab, group, expenses, settlements, balances) {
  if (tab === 'balances') return renderBalancesTab(group, balances, expenses);
  if (tab === 'settlements') return renderSettlementsTab(group, settlements);
  return renderExpensesTab(group, expenses);
}

async function switchGroupTab(tab, groupId) {
  state.groupTab = tab;
  document.querySelectorAll('.segmented .segment').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const group = state.groups.find(g => g.id === groupId);
  if (!group) return;
  const { expenses, settlements, balances } = await groupData(group);
  const el = document.getElementById('groupTabContent');
  if (el) el.innerHTML = groupTabHtml(tab, group, expenses, settlements, balances);
}

function memberName(group, id) {
  const m = (group.members || []).find(x => x.id === id);
  if (!m) return 'حدا';
  return id === myMemberId(group) ? `${m.name} (إنت)` : m.name;
}

function renderExpensesTab(group, expenses) {
  if (!expenses.length) {
    return `<div class="card">${emptyState('i-receipt', 'ما في مصاريف', 'سجّل أول مصروف، مثلاً عشا أو بنزين السفرة، وحدد مين دفع ومين شارك.', 'مصروف جديد', `showAddExpense('${esc(group.id)}')`)}</div>`;
  }
  const sorted = expenses.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const me = myMemberId(group);
  return `
    <div class="list stagger">
      ${sorted.map((e, i) => {
        const payers = payersOf(e);
        const who = payers.length === 1 ? `${esc(memberName(group, payers[0].memberId))} دفع` : payers.length ? `دفعوا ${payers.length}` : 'ما انحدد مين دفع';
        const myShare = me ? (e.shares || []).find(s => s.memberId === me) : null;
        return `
          <button class="list-row has-icon" style="--i:${Math.min(i, 12)}" onclick="showExpenseDetail('${esc(group.id)}','${esc(e.id)}')">
            ${catTile(e.category)}
            <div class="row-main">
              <div class="row-title">${esc(e.description)}</div>
              <div class="row-sub">${who} · ${dayLabel(e.date)}</div>
            </div>
            <div class="row-value is-strong">${fmt(e.amount, group.currency)}${myShare ? `<div class="row-sub">حصتك ${fmt(myShare.amount, group.currency)}</div>` : ''}</div>
          </button>`;
      }).join('')}
    </div>`;
}

function renderBalancesTab(group, balances, expenses) {
  const debts = simplifyDebts(balances);
  const members = group.members || [];
  const totals = {};
  members.forEach(m => { totals[m.id] = { paid: 0, share: 0 }; });
  (expenses || []).forEach(ex => {
    payersOf(ex).forEach(p => { if (totals[p.memberId]) totals[p.memberId].paid += Number(p.amount) || 0; });
    (ex.shares || []).forEach(s => { if (totals[s.memberId]) totals[s.memberId].share += Number(s.amount) || 0; });
  });
  const cur = group.currency;
  return `
    <section class="section">
      <h2 class="section-title">عشان تخلصوا</h2>
      ${debts.length ? `
        <div class="list">
          ${debts.map(d => `
            <div class="list-row has-icon">
              <span class="row-icon" style="background:var(--sys-indigo)">${ico('i-swap')}</span>
              <div class="row-main">
                <div class="row-title"><strong>${esc(memberName(group, d.from))}</strong> بيدفع لـ <strong>${esc(memberName(group, d.to))}</strong></div>
                <div class="row-sub">${fmt(d.amount, cur)}</div>
              </div>
              <button class="mini-btn" onclick="showSettleModal('${esc(group.id)}','${esc(d.from)}','${esc(d.to)}',${d.amount})">دفع</button>
            </div>`).join('')}
        </div>
        <p class="section-footer">هاي أقل عدد دفعات بيخلّص الحساب بينكم.</p>`
        : `<div class="card"><p class="row-sub is-wrap" style="text-align:center;padding:10px">${ico('i-checkcircle')} كلكم خالصين، ما حدا إله على حدا.</p></div>`}
    </section>
    <section class="section">
      <h2 class="section-title">كل واحد</h2>
      <div class="list">
        ${members.map(m => {
          const b = balances[m.id] || 0;
          const t = totals[m.id] || { paid: 0, share: 0 };
          return `
            <div class="list-row has-icon">
              <span class="avatar">${esc(initials(m.name))}</span>
              <div class="row-main">
                <div class="row-title">${esc(memberName(group, m.id))}</div>
                <div class="row-sub">دفع ${fmt(t.paid, cur)} · حصته ${fmt(t.share, cur)}</div>
              </div>
              <div class="row-value ${b > 0.01 ? 'positive' : b < -0.01 ? 'negative' : ''}">${b > 0.01 ? 'إله ' + fmt(b, cur) : b < -0.01 ? 'عليه ' + fmt(-b, cur) : 'خالص'}</div>
            </div>`;
        }).join('')}
      </div>
    </section>`;
}

const PAY_METHODS = { cash: 'كاش', bank: 'تحويل بنكي', wallet: 'محفظة إلكترونية', other: 'غير' };

function renderSettlementsTab(group, settlements) {
  if (!settlements.length) {
    return `<div class="card">${emptyState('i-swap', 'ما في تسديدات', 'لما حدا يدفع لحدا عشان يخلص اللي عليه، سجّلها هون وبتتصفى الحسابات.', '', '')}</div>`;
  }
  const sorted = settlements.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return `
    <div class="list stagger">
      ${sorted.map((s, i) => `
        <button class="list-row has-icon" style="--i:${Math.min(i, 12)}" onclick="deleteSettlement('${esc(group.id)}','${esc(s.id)}')" aria-label="تسديد، اضغط لحذفه">
          <span class="row-icon" style="background:var(--sys-green)">${ico('i-checkcircle')}</span>
          <div class="row-main">
            <div class="row-title">${s.from ? `${esc(memberName(group, s.from))} دفع لـ ${esc(memberName(group, s.to))}` : `تسوية من رصيد ${esc(memberName(group, s.to))}`}</div>
            <div class="row-sub">${dayLabel(s.date)}${s.method ? ' · ' + (PAY_METHODS[s.method] || esc(s.method)) : ''}</div>
          </div>
          <div class="row-value is-strong">${fmt(s.amount, group.currency)}</div>
        </button>`).join('')}
    </div>
    <p class="section-footer">سجلت تسديد غلط؟ اضغط عليه عشان تحذفه.</p>`;
}

async function deleteSettlement(groupId, id) {
  const ok = await appConfirm({ title: 'تحذف هالتسديد؟', message: 'الحسابات بترجع مثل ما كانت قبله.', confirm: 'احذف', danger: true });
  if (!ok) return;
  await db.delete('settlements', id);
  toast('انحذف التسديد', 'success');
  renderGroupPage(groupId);
}

/* ══════════════════════════ Sheets (forms) ══════════════════════════ */

function amountField(id, cur, value) {
  return `
    <div class="amount-field">
      <input class="form-input" id="${id}" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${value ? esc(value) : ''}" aria-label="المبلغ" dir="ltr">
      <span class="amount-currency">${esc(CURRENCY_SYMBOLS[cur || state.currency] || cur || '')}</span>
    </div>`;
}
function catGrid(selected, handler) {
  return `<div class="cat-grid" role="radiogroup" aria-label="الفئة">${CATEGORIES.map(c => `
    <button type="button" class="cat-btn${c.id === selected ? ' active' : ''}" role="radio" aria-checked="${c.id === selected}" data-cat="${c.id}" onclick="${handler}('${c.id}')">
      ${catTile(c.id)}<span>${c.name}</span>
    </button>`).join('')}</div>`;
}
function pickCat(id) {
  document.querySelectorAll('.cat-btn').forEach(b => {
    const on = b.dataset.cat === id;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  window._pCat = id;
}
function setError(id, msg) { const el = document.getElementById(id); if (el) el.textContent = msg || ''; return !msg; }
/* Refreshes whatever page is open after a change from a sheet. */
function refresh() { handleRoute(); }

/* ── My own expense ── */
async function showAddPersonal(monthOrId) {
  const editing = monthOrId && !/^\d{4}-\d{2}$/.test(monthOrId) ? await db.get('personalTxs', monthOrId) : null;
  const date = editing ? editing.date : defaultDateFor(/^\d{4}-\d{2}$/.test(monthOrId || '') ? monthOrId : (state.currentPage === 'personal' ? state.expensesMonth : null));
  window._pCat = editing ? (editing.category || 'other') : 'food';
  window._pEditId = editing ? editing.id : null;
  showModal(editing ? 'عدّل المصروف' : 'مصروف جديد', `
    <div class="form-group">${amountField('pAmount', state.currency, editing ? editing.amount : '')}</div>
    <div class="form-group">
      <label class="form-label" for="pDesc">على شو؟</label>
      <input class="form-input" id="pDesc" placeholder="مثلاً: غدا، بنزين، فاتورة الكهربا" value="${editing ? esc(editing.description) : ''}" maxlength="80">
    </div>
    <div class="form-group">
      <span class="form-label" id="pCatLbl">الفئة</span>
      ${catGrid(window._pCat, 'selectPersonalCat')}
    </div>
    <div class="form-group">
      <label class="form-label" for="pDate">التاريخ</label>
      <input class="form-input" id="pDate" type="date" value="${esc(date)}" max="${today()}">
    </div>
    <p class="form-error" id="pError" role="alert"></p>
    <div class="sheet-actions">
      <button class="btn btn-primary btn-block btn-lg" onclick="savePersonal()">${editing ? 'احفظ' : 'سجّل'}</button>
    </div>
  `, true);
  document.getElementById('pAmount')?.focus();
}
function selectPersonalCat(id) { pickCat(id); }

async function savePersonal() {
  const amount = round2(num(document.getElementById('pAmount')?.value));
  const description = document.getElementById('pDesc')?.value.trim() || '';
  const date = document.getElementById('pDate')?.value || today();
  if (!(amount > 0)) return setError('pError', 'اكتب المبلغ');
  const category = window._pCat || 'other';
  const old = window._pEditId ? await db.get('personalTxs', window._pEditId) : null;
  const tx = {
    ...(old || {}),
    description: description || category && CATEGORIES.find(c => c.id === category)?.name || 'مصروف',
    amount, date, category,
    createdAt: old?.createdAt || new Date().toISOString()
  };
  if (old) tx.id = old.id; else tx.id = uid();
  await db.put('personalTxs', tx);
  closeModal();
  toast(old ? 'انحفظ التعديل' : 'انسجل المصروف', 'success');
  refresh();
}

async function showSpendDetail(kind, id) {
  const store = kind === 'budget' ? 'budgetTransactions' : 'personalTxs';
  let tx = await db.get(store, id);
  if (!tx && /^\d+$/.test(String(id))) tx = await db.get(store, Number(id));
  if (!tx) return;
  const cat = kind === 'budget' ? (tx.categoryId || 'other') : (tx.category || 'other');
  showModal('تفاصيل المصروف', `
    <div class="sheet-hero">
      ${catTile(cat, 'is-xl')}
      <div class="sheet-hero-amount">${fmt(tx.amount)}</div>
      <div class="sheet-hero-title">${esc(tx.description || category(cat).name)}</div>
      <div class="sheet-hero-sub">${esc(category(cat).name)} · ${dayLabel(tx.date || (tx.createdAt || '').slice(0, 10))}</div>
    </div>
    <div class="btn-row">
      ${kind === 'personal' ? `<button class="btn btn-ghost btn-lg" onclick="showAddPersonal('${esc(tx.id)}')">${ico('i-pencil')} عدّل</button>` : ''}
      <button class="btn btn-danger btn-lg" onclick="deletePersonal('${kind}','${esc(tx.id)}')">${ico('i-trash')} احذف</button>
    </div>
  `);
}

async function deletePersonal(kind, id) {
  const store = kind === 'budget' ? 'budgetTransactions' : 'personalTxs';
  const ok = await appConfirm({ title: 'تحذف المصروف؟', message: 'ما بتقدر ترجعه بعدين.', confirm: 'احذف', danger: true });
  if (!ok) return;
  await db.delete(store, /^\d+$/.test(String(id)) && !(await db.get(store, id)) ? Number(id) : id);
  closeModal();
  toast('انحذف', 'success');
  refresh();
}

/* ── Month budget ── */
async function showBudgetSheet(month) {
  month = month || thisMonth();
  const existing = await budgetForMonth(month);
  const months = [];
  for (let k = -2; k <= 2; k++) months.push(shiftMonth(thisMonth(), k));
  if (!months.includes(month)) months.push(month);
  showModal(existing ? 'عدّل الميزانية' : 'ميزانية الشهر', `
    <p class="form-hint" style="padding:0 4px 14px">قديش بدك تصرف بهالشهر؟ عادة الراتب أو المصروف الشهري. كل مصروف وكل مبلغ بتحطه بالادخار بينقص منها.</p>
    <div class="form-group">${amountField('bIncome', state.currency, existing ? existing.income : '')}</div>
    <div class="form-group">
      <label class="form-label" for="bMonth">الشهر</label>
      <select class="form-select" id="bMonth">${months.sort().map(m => `<option value="${m}" ${m === month ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}</select>
    </div>
    <p class="form-error" id="bError" role="alert"></p>
    <div class="sheet-actions">
      <button class="btn btn-primary btn-block btn-lg" onclick="saveBudget()">احفظ</button>
    </div>
  `);
  document.getElementById('bIncome')?.focus();
}
function showAddBudget() { return showBudgetSheet(thisMonth()); }
function showEditBudget(idOrMonth) { return showBudgetSheet(/^\d{4}-\d{2}$/.test(idOrMonth || '') ? idOrMonth : thisMonth()); }

async function saveBudget() {
  const income = round2(num(document.getElementById('bIncome')?.value));
  const month = document.getElementById('bMonth')?.value || thisMonth();
  if (!(income > 0)) return setError('bError', 'اكتب مبلغ الميزانية');
  const budgets = (await db.getAll('budgets')).filter(b => b.month === month);
  const main = budgets[0] || { id: uid(), name: monthLabel(month), month, categories: [], createdAt: new Date().toISOString() };
  main.income = income;
  main.name = monthLabel(month);
  await db.put('budgets', main);
  /* older versions allowed several budgets for one month; fold them into one */
  for (const extra of budgets.slice(1)) {
    const txs = await db.getAllByIndex('budgetTransactions', 'budgetId', extra.id);
    for (const t of txs) { t.budgetId = main.id; await db.put('budgetTransactions', t); }
    await db.delete('budgets', extra.id);
  }
  closeModal();
  toast('انحفظت الميزانية', 'success');
  refresh();
}

async function deleteBudget(monthOrId) {
  const ok = await appConfirm({ title: 'تحذف ميزانية هالشهر؟', message: 'المصاريف نفسها بتضل، بس الرقم اللي حددته بينحذف.', confirm: 'احذف', danger: true });
  if (!ok) return;
  const budgets = await db.getAll('budgets');
  const targets = budgets.filter(b => b.month === monthOrId || b.id === monthOrId);
  for (const b of targets) {
    /* keep the entries: move older budget-only entries to my expenses */
    const txs = await db.getAllByIndex('budgetTransactions', 'budgetId', b.id);
    for (const t of txs) {
      await db.put('personalTxs', { id: uid(), description: t.description || 'مصروف', amount: Number(t.amount) || 0, category: t.categoryId || 'other', date: t.date || (b.month + '-01'), createdAt: t.createdAt || new Date().toISOString() });
      await db.delete('budgetTransactions', t.id);
    }
    await db.delete('budgets', b.id);
  }
  toast('انحذفت الميزانية', 'success');
  navigate('budget');
}

/* Kept for links from older versions */
async function budgetAddTx() { showAddPersonal(); }
async function budgetDelTx(txId) { deletePersonal('budget', txId); }

/* ── Savings goals ── */
async function showGoalSheet(goalId) {
  const goal = goalId ? (await savingsGoals()).find(g => g.id === goalId) : null;
  showModal(goal ? 'عدّل الهدف' : 'هدف ادخار جديد', `
    <div class="form-group">
      <label class="form-label" for="gName">شو الهدف؟</label>
      <input class="form-input" id="gName" placeholder="مثلاً: سيارة، سفرة، طوارئ" value="${goal ? esc(goal.name) : ''}" maxlength="40">
    </div>
    <div class="form-group">
      <label class="form-label" for="gTarget">قديش بدك تجمع؟</label>
      ${amountField('gTarget', state.currency, goal ? goal.target : '')}
    </div>
    ${goal ? '' : `
      <div class="form-group">
        <label class="form-label" for="gStart">معك إشي من هلأ؟ (اختياري)</label>
        ${amountField('gStart', state.currency, '')}
        <p class="form-hint">اللي بتحطه هون ما بينحسب من ميزانية هالشهر.</p>
      </div>`}
    <p class="form-error" id="gError" role="alert"></p>
    <div class="sheet-actions">
      <button class="btn btn-primary btn-block btn-lg" onclick="saveGoal('${goal ? esc(goal.id) : ''}')">احفظ</button>
    </div>
  `);
  document.getElementById('gName')?.focus();
}

async function saveGoal(id) {
  const name = document.getElementById('gName')?.value.trim();
  const target = round2(num(document.getElementById('gTarget')?.value));
  const start = round2(num(document.getElementById('gStart')?.value));
  if (!name) return setError('gError', 'اكتب اسم الهدف');
  if (!(target > 0)) return setError('gError', 'اكتب المبلغ اللي بدك تجمعه');
  const existing = id ? await db.get('savings', id) : null;
  const goal = existing || { id: uid(), deposits: [], createdAt: new Date().toISOString() };
  goal.name = name; goal.target = target;
  if (!existing && start > 0) goal.deposits.push({ id: uid(), amount: start, date: '', note: 'رصيد البداية' });
  await db.put('savings', goal);
  closeModal();
  toast(existing ? 'انحفظ الهدف' : 'انضاف الهدف', 'success');
  refresh();
}

async function showSavingsQuick() {
  const goals = await savingsGoals();
  if (!goals.length) return showGoalSheet();
  if (goals.length === 1) return showDepositSheet(goals[0].id, 1);
  showModal('لأي هدف؟', `
    <div class="list">
      ${goals.map(g => `
        <button class="list-row has-icon" onclick="showDepositSheet('${esc(g.id)}',1)">
          <span class="row-icon" style="background:var(--sys-mint)">${ico('i-jar')}</span>
          <div class="row-main"><div class="row-title">${esc(g.name)}</div><div class="row-sub">${fmt(g.saved)} من ${fmt(g.target)}</div></div>${CHEVRON}
        </button>`).join('')}
    </div>`);
}

async function showDepositSheet(goalId, sign) {
  const goal = (await savingsGoals()).find(g => g.id === goalId);
  if (!goal) return;
  const out = sign < 0;
  showModal(out ? `سحب من ${goal.name}` : `حط مصاري بـ ${goal.name}`, `
    <div class="form-group">${amountField('dAmount', state.currency, '')}</div>
    <div class="form-group">
      <label class="form-label" for="dNote">ملاحظة (اختياري)</label>
      <input class="form-input" id="dNote" maxlength="60" placeholder="${out ? 'ليش سحبت؟' : 'مثلاً: من الراتب'}">
    </div>
    <p class="form-hint">${out ? `معك فيه ${fmt(goal.saved)}.` : 'المبلغ بينحسب من ميزانية هالشهر.'}</p>
    <p class="form-error" id="dError" role="alert"></p>
    <div class="sheet-actions">
      <button class="btn ${out ? 'btn-danger' : 'btn-primary'} btn-block btn-lg" onclick="saveDeposit('${esc(goal.id)}',${out ? -1 : 1})">${out ? 'اسحب' : 'حط'}</button>
    </div>
  `);
  document.getElementById('dAmount')?.focus();
}

async function saveDeposit(goalId, sign) {
  const amount = round2(num(document.getElementById('dAmount')?.value));
  if (!(amount > 0)) return setError('dError', 'اكتب المبلغ');
  const goal = await db.get('savings', goalId);
  if (!goal) return;
  goal.deposits = Array.isArray(goal.deposits) ? goal.deposits : [];
  const saved = goal.deposits.reduce((s, d) => s + (Number(d.amount) || 0), 0);
  if (sign < 0 && amount > saved + 0.001) return setError('dError', `معك بس ${fmt(saved)} بهالهدف`);
  goal.deposits.push({ id: uid(), amount: sign < 0 ? -amount : amount, date: today(), note: document.getElementById('dNote')?.value.trim() || '' });
  await db.put('savings', goal);
  closeModal();
  const nowSaved = saved + (sign < 0 ? -amount : amount);
  toast(sign < 0 ? 'انسجل السحب' : (nowSaved >= goal.target ? 'مبروك! وصلت للهدف' : 'انضاف للادخار'), 'success');
  refresh();
}

async function showGoalDetail(goalId) {
  const goal = (await savingsGoals()).find(g => g.id === goalId);
  if (!goal) return;
  const pct = goal.target > 0 ? Math.min(100, Math.round(goal.saved / goal.target * 100)) : 0;
  const moves = goal.deposits.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  showModal(goal.name, `
    <div class="sheet-hero">
      <div class="goal-ring" style="--p:${pct}" role="img" aria-label="${pct}% من الهدف"><span>${pct}%</span></div>
      <div class="sheet-hero-amount">${fmt(goal.saved)}</div>
      <div class="sheet-hero-sub">من ${fmt(goal.target)}${pct < 100 ? ` · ضايل ${fmt(Math.max(0, goal.target - goal.saved))}` : ' · وصلت للهدف'}</div>
    </div>
    <div class="btn-row" style="margin-bottom:20px">
      <button class="btn btn-primary btn-lg" onclick="showDepositSheet('${esc(goal.id)}',1)">${ico('i-plus')} حط</button>
      <button class="btn btn-ghost btn-lg" onclick="showDepositSheet('${esc(goal.id)}',-1)" ${goal.saved > 0 ? '' : 'disabled'}>${ico('i-minus')} اسحب</button>
    </div>
    ${moves.length ? `
      <h3 class="section-title">الحركات</h3>
      <div class="list" style="margin-bottom:20px">
        ${moves.map(d => `
          <div class="list-row">
            <div class="row-main"><div class="row-title">${esc(d.note || (d.amount < 0 ? 'سحب' : 'إيداع'))}</div><div class="row-sub">${d.date ? dayLabel(d.date) : 'رصيد البداية'}</div></div>
            <div class="row-value ${d.amount < 0 ? 'negative' : 'positive'}">${d.amount < 0 ? '−' : '+'}${fmt(Math.abs(d.amount))}</div>
          </div>`).join('')}
      </div>` : ''}
    <div class="list">
      <button class="list-row" onclick="showGoalSheet('${esc(goal.id)}')"><span class="row-action">عدّل الهدف</span></button>
      <button class="list-row is-danger" onclick="deleteGoal('${esc(goal.id)}')">احذف الهدف</button>
    </div>
  `, true);
}

async function deleteGoal(goalId) {
  const ok = await appConfirm({ title: 'تحذف الهدف؟', message: 'بتنحذف كل حركاته كمان.', confirm: 'احذف', danger: true });
  if (!ok) return;
  await db.delete('savings', goalId);
  closeModal();
  toast('انحذف الهدف', 'success');
  refresh();
}

/* ── Create / edit a group ── */
function showCreateGroup(editId) {
  const editGroup = editId ? state.groups.find(g => g.id === editId) : null;
  const myName = getLocalUserName();
  if (editGroup) {
    window._tempMembers = (editGroup.members || []).map(m => ({ ...m }));
    window._tempMeId = myMemberId(editGroup);
  } else {
    const meId = uid();
    window._tempMembers = [{ id: meId, name: myName || 'أنا' }];
    window._tempMeId = meId;
  }
  window._editGroupId = editGroup ? editGroup.id : null;
  window._groupIcon = editGroup ? groupIcon(editGroup) : GROUP_ICONS[0];
  window._groupColor = editGroup?.color || GROUP_COLORS[0];
  const cur = editGroup?.currency || state.currency;
  showModal(editGroup ? 'عدّل المجموعة' : 'مجموعة جديدة', `
    <div class="form-group">
      <label class="form-label" for="gGroupName">الاسم</label>
      <input class="form-input" id="gGroupName" placeholder="مثلاً: البيت، شلة الجامعة، سفرة العقبة" value="${editGroup ? esc(editGroup.name) : ''}" maxlength="40">
    </div>
    <div class="form-group">
      <span class="form-label">مين معك؟</span>
      <div class="member-add-row">
        <input class="form-input" id="newMemberName" placeholder="اكتب اسم وضيفه" maxlength="30" onkeydown="if(event.key==='Enter'){event.preventDefault();addMemberToList();}">
        <button type="button" class="btn btn-primary" onclick="addMemberToList()" aria-label="ضيف الشخص">${ico('i-person-add')}</button>
      </div>
      <div class="member-list" id="memberList"></div>
      <p class="form-hint">اضغط على اسم عشان تحدده إنه إنت.</p>
    </div>
    <div class="form-group">
      <span class="form-label">الأيقونة</span>
      <div class="icon-options" role="radiogroup" aria-label="الأيقونة">
        ${GROUP_ICONS.map(ic => `<button type="button" class="icon-option${ic === window._groupIcon ? ' active' : ''}" role="radio" aria-checked="${ic === window._groupIcon}" data-icon="${ic}" onclick="pickGroupIcon('${ic}')">${ico(ic)}</button>`).join('')}
      </div>
    </div>
    <div class="form-group">
      <span class="form-label">اللون</span>
      <div class="color-options" role="radiogroup" aria-label="اللون">
        ${GROUP_COLORS.map(c => `<button type="button" class="color-option${c === window._groupColor ? ' active' : ''}" role="radio" aria-checked="${c === window._groupColor}" aria-label="لون" data-color="${c}" style="background:${c}" onclick="pickGroupColor('${c}')"></button>`).join('')}
      </div>
    </div>
    <div class="form-group">
      <label class="form-label" for="gCurrency">العملة</label>
      <select class="form-select" id="gCurrency">${CURRENCIES.map(c => `<option value="${c}" ${c === cur ? 'selected' : ''}>${CURRENCY_NAMES[c]} (${CURRENCY_SYMBOLS[c]})</option>`).join('')}</select>
    </div>
    <p class="form-error" id="gGroupError" role="alert"></p>
    <div class="sheet-actions">
      <button class="btn btn-primary btn-block btn-lg" onclick="${editGroup ? `saveGroupEdit('${esc(editGroup.id)}')` : 'saveNewGroup()'}">${editGroup ? 'احفظ' : 'اعمل المجموعة'}</button>
      ${editGroup ? `<button class="btn btn-plain btn-block is-danger" onclick="deleteGroup('${esc(editGroup.id)}')">احذف المجموعة</button>` : ''}
    </div>
  `, true);
  renderMemberList();
  if (!editGroup) document.getElementById('gGroupName')?.focus();
}

function renderMemberList() {
  const el = document.getElementById('memberList');
  if (!el) return;
  el.innerHTML = (window._tempMembers || []).map(m => `
    <span class="member-tag${m.id === window._tempMeId ? ' is-me' : ''}">
      <button type="button" class="member-tag-name" onclick="markMe('${esc(m.id)}')" aria-pressed="${m.id === window._tempMeId}">${esc(m.name)}${m.id === window._tempMeId ? ' (إنت)' : ''}</button>
      <button type="button" class="remove-member" onclick="removeMemberFromList('${esc(m.id)}')" aria-label="شيل ${esc(m.name)}">${ico('i-xmark')}</button>
    </span>`).join('');
}
function markMe(id) { window._tempMeId = id; renderMemberList(); }
function addMemberToList() {
  const input = document.getElementById('newMemberName');
  const name = input?.value.trim();
  if (!name) { input?.focus(); return; }
  if ((window._tempMembers || []).some(m => m.name.trim().toLowerCase() === name.toLowerCase())) {
    setError('gGroupError', 'هالاسم موجود');
    return;
  }
  window._tempMembers.push({ id: uid(), name });
  input.value = '';
  setError('gGroupError', '');
  renderMemberList();
  input.focus();
}
async function removeMemberFromList(id) {
  const group = state.groups.find(g => g.id === window._editGroupId);
  if (group && (group.members || []).some(m => m.id === id)) {
    const { expenses } = await groupData(group);
    const used = expenses.some(e => payersOf(e).some(p => p.memberId === id) || (e.shares || []).some(s => s.memberId === id));
    if (used) { setError('gGroupError', 'هالشخص إله مصاريف بالمجموعة، ما بنقدر نشيله'); return; }
  }
  window._tempMembers = window._tempMembers.filter(m => m.id !== id);
  if (window._tempMeId === id) window._tempMeId = null;
  renderMemberList();
}
function pickGroupIcon(ic) {
  window._groupIcon = ic;
  document.querySelectorAll('.icon-option').forEach(b => { const on = b.dataset.icon === ic; b.classList.toggle('active', on); b.setAttribute('aria-checked', on); });
}
function pickGroupColor(c) {
  window._groupColor = c;
  document.querySelectorAll('.color-option').forEach(b => { const on = b.dataset.color === c; b.classList.toggle('active', on); b.setAttribute('aria-checked', on); });
}
function readGroupForm() {
  /* a name typed but not yet added counts too */
  const pending = document.getElementById('newMemberName')?.value.trim();
  if (pending) addMemberToList();
  const name = document.getElementById('gGroupName')?.value.trim();
  const members = window._tempMembers || [];
  if (!name) { setError('gGroupError', 'اكتب اسم للمجموعة'); return null; }
  if (members.length < 2) { setError('gGroupError', 'ضيف شخص واحد على الأقل غيرك'); return null; }
  return { name, members, meId: window._tempMeId || null, icon: window._groupIcon, color: window._groupColor, currency: document.getElementById('gCurrency')?.value || state.currency };
}
async function saveNewGroup() {
  const f = readGroupForm();
  if (!f) return;
  const group = { id: uid(), ...f, createdAt: new Date().toISOString() };
  await db.put('groups', group);
  state.groups.push(group);
  /* the person's own name is the first member; remember it for next time */
  const me = f.members.find(m => m.id === f.meId);
  if (me && !getLocalUserName() && me.name !== 'أنا') setLocalUserName(me.name);
  closeModal();
  updateBadge();
  toast('انعملت المجموعة', 'success');
  navigate('group/' + group.id);
}
async function saveGroupEdit(id) {
  const f = readGroupForm();
  if (!f) return;
  const g = state.groups.find(x => x.id === id);
  if (!g) return;
  Object.assign(g, f);
  await db.put('groups', g);
  closeModal();
  toast('انحفظت المجموعة', 'success');
  refresh();
}
async function deleteGroup(id) {
  const g = state.groups.find(x => x.id === id);
  const ok = await appConfirm({ title: `تحذف «${g?.name || ''}»؟`, message: 'بتنحذف كل مصاريفها وتسديداتها، وما بتقدر ترجعها.', confirm: 'احذف', danger: true });
  if (!ok) return;
  const { expenses, settlements } = await groupData(g);
  for (const e of expenses) await db.delete('expenses', e.id);
  for (const s of settlements) await db.delete('settlements', s.id);
  await db.delete('groups', id);
  state.groups = state.groups.filter(x => x.id !== id);
  closeModal();
  updateBadge();
  toast('انحذفت المجموعة', 'success');
  navigate('groups');
}

/* ── Group expense ── */
async function showAddExpense(groupId, editId) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) return;
  const members = group.members || [];
  if (!members.length) return;
  state.currentGroupId = groupId;
  const editing = editId ? await db.get('expenses', editId) : null;
  window._editingExpense = editing || null;
  const me = myMemberId(group);
  const payers = editing ? payersOf(editing) : [];
  const multi = payers.length > 1;
  const singlePayer = payers.length === 1 ? payers[0].memberId : (me || members[0].id);
  const parts = editing ? (Array.isArray(editing.participants) ? editing.participants : (editing.shares || []).map(s => s.memberId)) : members.map(m => m.id);
  window._splitType = editing?.splitType || 'equal';
  window._selectedCategory = editing ? (CATEGORIES.some(c => c.id === editing.category) ? editing.category : 'other') : 'food';
  window._payMode = multi ? 'multi' : 'single';
  window._payer = singlePayer;
  const cur = group.currency;
  const shareVal = id => {
    if (!editing) return '';
    const sh = (editing.shares || []).find(s => s.memberId === id);
    if (!sh) return '';
    if (editing.splitType === 'percent') return editing.amount ? round2(sh.amount / editing.amount * 100) : '';
    if (editing.splitType === 'shares') return editing.values?.[id] ?? '';
    return sh.amount;
  };

  showModal(editing ? 'عدّل المصروف' : `مصروف بـ ${group.name}`, `
    <div class="form-group">${amountField('eAmount', cur, editing ? editing.amount : '')}</div>
    <div class="form-group">
      <label class="form-label" for="eDesc">على شو؟</label>
      <input class="form-input" id="eDesc" placeholder="مثلاً: عشا، بنزين، سوبرماركت" value="${editing ? esc(editing.description) : ''}" maxlength="80">
    </div>
    <div class="form-group">
      <span class="form-label">الفئة</span>
      ${catGrid(window._selectedCategory, 'selectCategory')}
    </div>
    <div class="form-group">
      <div class="form-label-row"><span class="form-label">مين دفع؟</span>
        <button type="button" class="mini-btn" id="payModeBtn" onclick="togglePayMode()">${multi ? 'شخص واحد دفع' : 'دفعوا أكثر من واحد'}</button></div>
      <div id="paySingle" class="list" ${multi ? 'hidden' : ''} role="radiogroup" aria-label="مين دفع">
        ${members.map(m => `
          <label class="list-row check-row">
            <input type="radio" class="ios-check" name="payer" value="${esc(m.id)}" ${m.id === singlePayer ? 'checked' : ''} onchange="window._payer=this.value">
            <span class="row-main"><span class="row-title">${esc(memberName(group, m.id))}</span></span>
          </label>`).join('')}
      </div>
      <div id="payMulti" class="member-split" ${multi ? '' : 'hidden'}>
        ${members.map(m => {
          const p = payers.find(x => x.memberId === m.id);
          return `<div class="member-split-item"><span class="member-name">${esc(memberName(group, m.id))}</span>
            <input class="form-input payer-input" type="text" inputmode="decimal" dir="ltr" data-mid="${esc(m.id)}" value="${p ? p.amount : ''}" placeholder="0" aria-label="قديش دفع ${esc(m.name)}"></div>`;
        }).join('')}
        <div class="payers-summary"><span id="payersTotal"></span><span id="payersRemain"></span></div>
      </div>
    </div>
    <div class="form-group">
      <span class="form-label">مين شارك وكيف نقسم؟</span>
      <div class="split-types" role="radiogroup" aria-label="طريقة التقسيم">
        ${[['equal', 'بالتساوي'], ['exact', 'مبالغ'], ['percent', 'نسب %'], ['shares', 'حصص']].map(([k, l]) => `<button type="button" class="split-type-btn${window._splitType === k ? ' active' : ''}" role="radio" aria-checked="${window._splitType === k}" data-split="${k}" onclick="selectSplit('${k}')">${l}</button>`).join('')}
      </div>
      <div class="member-split" id="memberSplit" style="margin-top:10px">
        ${members.map(m => `
          <div class="member-split-item">
            <label class="check-line">
              <input type="checkbox" class="participant-check" data-mid="${esc(m.id)}" ${parts.includes(m.id) ? 'checked' : ''} onchange="toggleParticipant('${esc(m.id)}')" aria-label="${esc(m.name)} شارك">
              <span class="member-name">${esc(memberName(group, m.id))}</span>
            </label>
            <input class="form-input split-input" type="text" inputmode="decimal" dir="ltr" data-mid="${esc(m.id)}" value="${esc(shareVal(m.id))}" placeholder="0" aria-label="حصة ${esc(m.name)}">
          </div>`).join('')}
      </div>
      <p class="form-hint" id="splitHint"></p>
    </div>
    <div class="form-group">
      <label class="form-label" for="eDate">التاريخ</label>
      <input class="form-input" id="eDate" type="date" value="${esc(editing?.date || today())}">
    </div>
    <p class="form-error" id="eError" role="alert"></p>
    <div class="sheet-actions">
      <button class="btn btn-primary btn-block btn-lg" onclick="saveExpense('${esc(group.id)}')">${editing ? 'احفظ' : 'سجّل'}</button>
    </div>
  `, true);
  updateSplitPreview();
  updatePayersTotal();
  if (!editing) document.getElementById('eAmount')?.focus();
}

function selectCategory(id) { pickCat(id); window._selectedCategory = id; }

function togglePayMode() {
  window._payMode = window._payMode === 'multi' ? 'single' : 'multi';
  const multi = window._payMode === 'multi';
  document.getElementById('paySingle').hidden = multi;
  document.getElementById('payMulti').hidden = !multi;
  document.getElementById('payModeBtn').textContent = multi ? 'شخص واحد دفع' : 'دفعوا أكثر من واحد';
  if (multi) {
    const amt = num(document.getElementById('eAmount')?.value);
    const inputs = [...document.querySelectorAll('.payer-input')];
    if (amt > 0 && inputs.every(i => !num(i.value))) {
      const p = inputs.find(i => i.dataset.mid === window._payer);
      if (p) p.value = amt;
    }
  }
  updatePayersTotal();
}

function getCheckedParticipants() {
  return [...document.querySelectorAll('.participant-check')].filter(c => c.checked).map(c => c.dataset.mid);
}
function toggleParticipant() { updateSplitPreview(); }

function selectSplit(type) {
  window._splitType = type;
  document.querySelectorAll('.split-type-btn').forEach(b => { const on = b.dataset.split === type; b.classList.toggle('active', on); b.setAttribute('aria-checked', on); });
  const checked = getCheckedParticipants();
  document.querySelectorAll('.split-input').forEach(inp => {
    if (!checked.includes(inp.dataset.mid)) return;
    if (type === 'shares' && !num(inp.value)) inp.value = '1';
    if (type === 'percent' || type === 'exact') inp.value = '';
  });
  if (type === 'percent' && checked.length) {
    const per = spreadCents(100, checked.map(() => 1));
    document.querySelectorAll('.split-input').forEach(inp => { const k = checked.indexOf(inp.dataset.mid); if (k >= 0) inp.value = per[k]; });
  }
  updateSplitPreview();
}

/* Keeps the share fields and the hint honest as the user types. */
function updateSplitPreview() {
  const type = window._splitType || 'equal';
  const amt = num(document.getElementById('eAmount')?.value);
  const checked = getCheckedParticipants();
  const inputs = [...document.querySelectorAll('.split-input')];
  const group = state.groups.find(g => g.id === state.currentGroupId);
  const cur = group?.currency;
  inputs.forEach(inp => {
    const on = checked.includes(inp.dataset.mid);
    inp.disabled = !on || type === 'equal';
    if (!on) inp.value = '';
  });
  const hint = document.getElementById('splitHint');
  if (!hint) return;
  hint.className = 'form-hint';
  if (!checked.length) { hint.textContent = 'اختار مين شارك.'; return; }
  if (type === 'equal') {
    const per = spreadCents(amt, checked.map(() => 1));
    inputs.forEach(inp => { const k = checked.indexOf(inp.dataset.mid); if (k >= 0) inp.value = amt > 0 ? per[k] : ''; });
    hint.textContent = amt > 0 ? `كل واحد عليه ${fmt(per[0], cur)}` : 'اكتب المبلغ وبنقسمه بالتساوي.';
    return;
  }
  const sum = round2(inputs.filter(i => checked.includes(i.dataset.mid)).reduce((s, i) => s + num(i.value), 0));
  if (type === 'exact') {
    const diff = round2(amt - sum);
    hint.textContent = Math.abs(diff) < 0.01 ? 'المبالغ مضبوطة' : diff > 0 ? `ضايل ${fmt(diff, cur)} مش موزعين` : `زايد ${fmt(-diff, cur)} عن المبلغ`;
    hint.classList.add(Math.abs(diff) < 0.01 ? 'is-ok' : 'is-off');
  } else if (type === 'percent') {
    hint.textContent = Math.abs(sum - 100) < 0.01 ? 'النسب مضبوطة (100%)' : `مجموع النسب ${sum}% ولازم يكون 100%`;
    hint.classList.add(Math.abs(sum - 100) < 0.01 ? 'is-ok' : 'is-off');
  } else {
    hint.textContent = sum > 0 ? `${sum} حصص. مثلاً اللي إله ٢ بيدفع ضعف اللي إله ١.` : 'اكتب عدد الحصص لكل واحد.';
  }
}

function updatePayersTotal() {
  const totalEl = document.getElementById('payersTotal');
  const remainEl = document.getElementById('payersRemain');
  if (!totalEl || !remainEl) return;
  const total = round2([...document.querySelectorAll('.payer-input')].reduce((s, i) => s + num(i.value), 0));
  const amt = num(document.getElementById('eAmount')?.value);
  const group = state.groups.find(g => g.id === state.currentGroupId);
  totalEl.textContent = `المجموع ${fmt(total, group?.currency)}`;
  const diff = round2(amt - total);
  remainEl.className = Math.abs(diff) < 0.01 ? 'is-ok' : 'is-off';
  remainEl.textContent = Math.abs(diff) < 0.01 ? 'مضبوط' : diff > 0 ? `ضايل ${fmt(diff, group?.currency)}` : `زايد ${fmt(-diff, group?.currency)}`;
}

document.addEventListener('input', e => {
  if (e.target.id === 'eAmount') { updateSplitPreview(); updatePayersTotal(); }
  else if (e.target.classList?.contains('split-input')) updateSplitPreview();
  else if (e.target.classList?.contains('payer-input')) updatePayersTotal();
});

async function saveExpense(groupId) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) return;
  const amount = round2(num(document.getElementById('eAmount')?.value));
  const description = document.getElementById('eDesc')?.value.trim();
  const date = document.getElementById('eDate')?.value || today();
  const type = window._splitType || 'equal';
  if (!(amount > 0)) return setError('eError', 'اكتب المبلغ');
  if (!description) return setError('eError', 'اكتب على شو كان المصروف');

  let paidBy;
  if (window._payMode === 'multi') {
    paidBy = [...document.querySelectorAll('.payer-input')].map(i => ({ memberId: i.dataset.mid, amount: round2(num(i.value)) })).filter(p => p.amount > 0);
    const paid = round2(paidBy.reduce((s, p) => s + p.amount, 0));
    if (Math.abs(paid - amount) > 0.01) return setError('eError', `مجموع اللي دفعوه (${fmt(paid, group.currency)}) لازم يساوي المبلغ`);
  } else {
    const sel = document.querySelector('input[name="payer"]:checked');
    if (!sel) return setError('eError', 'اختار مين دفع');
    paidBy = [{ memberId: sel.value, amount }];
  }

  const checked = getCheckedParticipants();
  if (!checked.length) return setError('eError', 'اختار مين شارك');
  const values = {};
  document.querySelectorAll('.split-input').forEach(i => { if (checked.includes(i.dataset.mid)) values[i.dataset.mid] = num(i.value); });
  const sum = round2(Object.values(values).reduce((s, v) => s + v, 0));
  if (type === 'exact' && Math.abs(sum - amount) > 0.01) return setError('eError', 'مجموع المبالغ لازم يساوي المبلغ');
  if (type === 'percent' && Math.abs(sum - 100) > 0.01) return setError('eError', 'مجموع النسب لازم يكون 100%');
  if (type === 'shares' && !(sum > 0)) return setError('eError', 'اكتب الحصص');

  const active = (group.members || []).filter(m => checked.includes(m.id));
  const shares = calcShares(amount, type, active, values);
  const editing = window._editingExpense;
  const expense = {
    ...(editing || {}),
    id: editing ? editing.id : uid(),
    groupId, description, amount, category: window._selectedCategory || 'other', date, paidBy,
    splitType: type, shares, participants: checked, values: type === 'shares' ? values : undefined,
    createdAt: editing ? editing.createdAt : new Date().toISOString()
  };
  await db.put('expenses', expense);
  window._editingExpense = null;
  closeModal();
  toast(editing ? 'انحفظ التعديل' : 'انسجل المصروف', 'success');
  if (state.currentPage === 'group') renderGroupPage(groupId); else refresh();
}

async function showExpenseDetail(groupId, expenseId) {
  const expense = await db.get('expenses', expenseId);
  const group = state.groups.find(g => g.id === groupId);
  if (!expense || !group) return;
  const cur = group.currency;
  const splitName = { equal: 'بالتساوي', exact: 'مبالغ محددة', percent: 'بالنسب', shares: 'بالحصص' }[expense.splitType] || '';
  showModal('تفاصيل المصروف', `
    <div class="sheet-hero">
      ${catTile(expense.category, 'is-xl')}
      <div class="sheet-hero-amount">${fmt(expense.amount, cur)}</div>
      <div class="sheet-hero-title">${esc(expense.description)}</div>
      <div class="sheet-hero-sub">${esc(group.name)} · ${dayLabel(expense.date)}</div>
    </div>
    <h3 class="section-title">مين دفع</h3>
    <div class="list" style="margin-bottom:20px">
      ${payersOf(expense).map(p => `<div class="list-row"><div class="row-main"><div class="row-title">${esc(memberName(group, p.memberId))}</div></div><div class="row-value is-strong">${fmt(p.amount, cur)}</div></div>`).join('') || '<div class="list-row"><div class="row-sub">ما انحدد</div></div>'}
    </div>
    <h3 class="section-title">التقسيم ${splitName}</h3>
    <div class="list" style="margin-bottom:20px">
      ${(expense.shares || []).map(s => `<div class="list-row"><div class="row-main"><div class="row-title">${esc(memberName(group, s.memberId))}</div></div><div class="row-value">${fmt(s.amount, cur)}</div></div>`).join('')}
    </div>
    <div class="btn-row">
      <button class="btn btn-ghost btn-lg" onclick="showAddExpense('${esc(groupId)}','${esc(expense.id)}')">${ico('i-pencil')} عدّل</button>
      <button class="btn btn-danger btn-lg" onclick="deleteExpense('${esc(groupId)}','${esc(expense.id)}')">${ico('i-trash')} احذف</button>
    </div>
  `, true);
}

async function deleteExpense(groupId, expenseId) {
  const ok = await appConfirm({ title: 'تحذف المصروف؟', message: 'الحسابات بتتعدل، وما بتقدر ترجعه.', confirm: 'احذف', danger: true });
  if (!ok) return;
  await db.delete('expenses', expenseId);
  closeModal();
  toast('انحذف المصروف', 'success');
  if (state.currentPage === 'group') renderGroupPage(groupId); else refresh();
}

/* ── Settle up: someone pays someone back ── */
async function showSettleModal(groupId, fromId, toId, amount) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) return;
  const { balances } = await groupData(group);
  const debts = simplifyDebts(balances);
  const me = myMemberId(group);
  if (!fromId && debts.length) {
    const pick = debts.find(d => d.from === me || d.to === me) || debts[0];
    fromId = pick.from; toId = pick.to; amount = pick.amount;
  }
  const members = group.members || [];
  const opt = sel => members.map(m => `<option value="${esc(m.id)}" ${m.id === sel ? 'selected' : ''}>${esc(memberName(group, m.id))}</option>`).join('');
  showModal('تسديد', `
    <p class="form-hint" style="padding:0 4px 14px">سجّل لما حدا يرجّع مصاري لحدا. التطبيق بيحدّث مين إله ومين عليه.</p>
    <div class="form-row">
      <div class="form-group">
        <label class="form-label" for="sFrom">مين دفع؟</label>
        <select class="form-select" id="sFrom">${opt(fromId)}</select>
      </div>
      <div class="form-group">
        <label class="form-label" for="sTo">لمين؟</label>
        <select class="form-select" id="sTo">${opt(toId || (members.find(m => m.id !== fromId) || {}).id)}</select>
      </div>
    </div>
    <div class="form-group">
      <label class="form-label" for="sAmount">قديش؟</label>
      ${amountField('sAmount', group.currency, amount ? round2(amount) : '')}
    </div>
    <div class="form-group">
      <label class="form-label" for="sMethod">كيف دفع؟</label>
      <select class="form-select" id="sMethod">${Object.entries(PAY_METHODS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
    </div>
    <p class="form-error" id="sError" role="alert"></p>
    <div class="sheet-actions">
      <button class="btn btn-primary btn-block btn-lg" onclick="saveSettlement('${esc(group.id)}')">سجّل التسديد</button>
    </div>
  `);
}
function toggleSettleMode() { /* kept for older markup; settling always names who paid now */ }

async function saveSettlement(groupId) {
  const from = document.getElementById('sFrom')?.value;
  const to = document.getElementById('sTo')?.value;
  const amount = round2(num(document.getElementById('sAmount')?.value));
  const method = document.getElementById('sMethod')?.value || 'cash';
  if (!from || !to) return setError('sError', 'اختار مين دفع ولمين');
  if (from === to) return setError('sError', 'ما بزبط الواحد يدفع لحاله');
  if (!(amount > 0)) return setError('sError', 'اكتب المبلغ');
  await db.put('settlements', { id: uid(), groupId, from, to, amount, method, status: 'paid', date: today(), createdAt: new Date().toISOString() });
  closeModal();
  toast('انسجل التسديد', 'success');
  if (state.currentPage === 'group') renderGroupPage(groupId); else refresh();
}

/* ── Share a group's totals ──
   Groups made here live on this device only, so there is no real invite
   link to hand out. Instead the person can send a clear summary; sharing
   live with others' phones is what cloud groups are for. */
async function showInviteModal(groupId) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) return;
  const text = await groupSummaryText(group);
  const cloudOn = !!(window.Cloud && window.Cloud.enabled);
  showModal('شارك الحساب', `
    <p class="form-hint" style="padding:0 4px 12px">هالمجموعة محفوظة على جهازك. بتقدر تبعت ملخص الحساب لأصحابك على واتساب أو أي تطبيق.</p>
    <pre class="share-preview" id="shareText">${esc(text)}</pre>
    <div class="btn-row" style="margin-top:14px">
      ${navigator.share ? `<button class="btn btn-primary btn-lg" onclick="shareGroupSummary()">${ico('i-share')} شارك</button>` : ''}
      <button class="btn ${navigator.share ? 'btn-ghost' : 'btn-primary'} btn-lg" onclick="copyInviteLink()">${ico('i-copy')} انسخ</button>
    </div>
    ${cloudOn ? `
      <div class="notice" style="margin-top:20px">
        <span class="row-icon" style="background:var(--sys-blue)">${ico('i-cloud')}</span>
        <div class="notice-body"><strong>بدك كل واحد يضيف من تلفونه؟</strong>اعمل مجموعة سحابية وابعتلهم رابط دعوة. <a href="#cloud" onclick="closeModal()">المجموعات السحابية</a></div>
      </div>` : ''}
  `);
}

async function groupSummaryText(group) {
  const { expenses, balances } = await groupData(group);
  const cur = group.currency;
  const total = round2(expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const debts = simplifyDebts(balances);
  const name = id => (group.members || []).find(m => m.id === id)?.name || '';
  const lines = [`حساب «${group.name}»`, `مجموع المصاريف: ${fmt(total, cur)}`, ''];
  if (debts.length) {
    lines.push('عشان نخلص:');
    debts.forEach(d => lines.push(`• ${name(d.from)} بيدفع لـ ${name(d.to)} ${fmt(d.amount, cur)}`));
  } else lines.push('كلنا خالصين.');
  lines.push('', 'من تطبيق SplitEase');
  return lines.join('\n');
}
function shareGroupSummary() {
  const text = document.getElementById('shareText')?.textContent || '';
  navigator.share?.({ text }).catch(() => {});
}
function copyInviteLink() {
  const text = document.getElementById('shareText')?.textContent || document.getElementById('inviteLink')?.textContent || '';
  if (!text) return;
  (navigator.clipboard?.writeText(text) || Promise.reject()).then(() => toast('انتسخ', 'success')).catch(() => toast('ما زبط النسخ، علّم النص وانسخه', 'error'));
}
function copyInviteCode() {
  const code = document.getElementById('inviteCodeDisplay')?.textContent;
  if (!code) return;
  navigator.clipboard?.writeText(code).then(() => toast('انتسخ الكود', 'success')).catch(() => {});
}

/* ── Join a cloud group by code ── */
function renderJoinPage() {
  const cloudOn = !!(window.Cloud && window.Cloud.enabled);
  setPage(`
    <div class="nav-row"><a class="back-btn" href="#groups">${ico('i-chevron-back')} المجموعات</a></div>
    ${pageHeader('انضم لمجموعة', 'بكود الدعوة اللي وصلك')}
    ${cloudOn ? `
      <div class="form-group">
        <label class="form-label" for="joinCode">كود الدعوة</label>
        <input class="form-input" id="joinCode" type="text" dir="ltr" placeholder="ABCD1234" maxlength="12" autocapitalize="characters" autocomplete="off" onkeydown="if(event.key==='Enter')joinGroupByCode()">
        <p class="form-error" id="joinError" role="alert"></p>
      </div>
      <button class="btn btn-primary btn-block btn-lg" onclick="joinGroupByCode()">انضم</button>`
      : `<div class="card">${emptyState('i-cloud', 'المجموعات السحابية مش مفعلة', 'هالنسخة من التطبيق بتحفظ كل اشي على جهازك. للمشاركة، ابعت ملخص الحساب من صفحة المجموعة.', '', '')}</div>`}
  `);
}
async function joinGroupByCode() {
  const code = document.getElementById('joinCode')?.value.trim();
  if (!code) return setError('joinError', 'اكتب الكود');
  setError('joinError', '');
  try {
    if (window.CloudUI && window.Cloud && window.Cloud.enabled) { await CloudUI.acceptInvite(code); return; }
    const res = await Cloud.joinGroup(code);
    toast('انضميت للمجموعة', 'success');
    navigate(`cloudgroup/${res.groupId}`);
  } catch (e) {
    setError('joinError', e?.message || 'الكود مش صحيح');
  }
}

/* ── Settings ── */
function toggleRow(label, sub, on, handler, icon, color) {
  return `
    <div class="list-row has-icon">
      <span class="row-icon" style="background:${color}">${ico(icon)}</span>
      <div class="row-main"><div class="row-title">${label}</div>${sub ? `<div class="row-sub is-wrap">${sub}</div>` : ''}</div>
      <button type="button" class="toggle${on ? ' active' : ''}" role="switch" aria-checked="${on}" aria-label="${label}" onclick="${handler}"><span class="toggle-knob"></span></button>
    </div>`;
}
function linkRow(label, sub, onclick, icon, color, extra = '') {
  return `
    <button class="list-row has-icon ${extra}" onclick="${onclick}">
      <span class="row-icon" style="background:${color}">${ico(icon)}</span>
      <div class="row-main"><div class="row-title">${label}</div>${sub ? `<div class="row-sub">${sub}</div>` : ''}</div>
      ${extra.includes('is-danger') ? '' : CHEVRON}
    </button>`;
}

function renderSettings() {
  const name = getLocalUserName();
  const loggedIn = isLoggedIn();
  const cloudOn = !!(window.Cloud && window.Cloud.enabled);
  const isDark = state.theme === 'dark';
  const isHC = state.theme === 'high-contrast';
  setPage(`
    ${pageHeader('الإعدادات')}
    <div class="list stagger" style="margin-bottom:28px">
      <button class="list-row has-icon" onclick="editLocalProfile()">
        <span class="avatar is-lg">${esc(getLocalUserInitials() || '؟')}</span>
        <div class="row-main"><div class="row-title is-strong">${name ? esc(name) : 'اكتب اسمك'}</div>
          <div class="row-sub">${loggedIn ? esc(authState.user.email || '') : 'اسمك بيبيّن بالمجموعات'}</div></div>
        ${CHEVRON}
      </button>
    </div>

    <h2 class="section-title">عام</h2>
    <div class="list" style="margin-bottom:8px">
      ${linkRow('العملة', `${CURRENCY_NAMES[state.currency] || state.currency} (${CURRENCY_SYMBOLS[state.currency] || ''})`, 'showCurrencySheet()', 'i-coin', 'var(--sys-green)')}
      ${toggleRow('احسب حصتي من المجموعات', 'حصتك من مصاريف المجموعات بتنحسب من مصاريف الشهر', state.countGroupShare, 'toggleGroupShare()', 'i-people', 'var(--sys-orange)')}
    </div>
    <p class="section-footer">العملة هاي للمصاريف والميزانية والادخار. كل مجموعة إلها عملتها.</p>

    <h2 class="section-title">الشكل</h2>
    <div class="list" style="margin-bottom:28px">
      ${toggleRow('الوضع الليلي', '', isDark, 'toggleTheme()', 'i-moon', 'var(--sys-indigo)')}
      ${toggleRow('تباين عالي', 'ألوان أوضح للقراءة', isHC, 'toggleHighContrast()', 'i-contrast', 'var(--sys-gray)')}
    </div>

    <h2 class="section-title">التطبيق</h2>
    <div class="list" style="margin-bottom:28px">
      ${linkRow('ثبّت التطبيق على تلفونك', 'بيشتغل بدون نت', 'promptInstall()', 'i-phone', 'var(--sys-blue)')}
      <button class="list-row has-icon" onclick="replayTour()">
        <span class="row-icon" style="background:var(--sys-purple)">${ico('i-sparkles')}</span>
        <div class="row-main"><div class="row-title">اعرض الشرح من جديد</div></div>
        ${CHEVRON}
      </button>
      ${cloudOn && loggedIn ? toggleRow('الإشعارات', 'لما حدا يضيف مصروف بمجموعة سحابية', state.pushEnabled, 'togglePush()', 'i-bell', 'var(--sys-red)') : ''}
      ${linkRow('صدّر تقرير PDF', 'كل المصاريف للطباعة', "exportReport('pdf')", 'i-doc', 'var(--sys-teal)')}
      ${linkRow('صدّر ملف Excel', 'ملف CSV', "exportReport('csv')", 'i-download', 'var(--sys-cyan)')}
    </div>

    ${supabaseClient ? `
      <h2 class="section-title">الحساب</h2>
      <div class="list" style="margin-bottom:28px">
        ${loggedIn
          ? linkRow('اطلع من الحساب', esc(authState.user.email || ''), 'authLogout()', 'i-logout', 'var(--sys-gray)')
          : linkRow('ادخل على حسابك', 'عشان المجموعات السحابية', "navigate('login')", 'i-person', 'var(--sys-blue)')}
      </div>` : ''}

    <div class="list" style="margin-bottom:8px">
      ${linkRow('امسح كل البيانات', '', 'clearAllData()', 'i-trash', 'var(--sys-red)', 'is-danger')}
    </div>
    <p class="section-footer">بياناتك محفوظة على هالجهاز. SplitEase ${APP_VERSION}</p>
  `);
}

function editLocalProfile() {
  showModal('اسمك', `
    <div class="form-group">
      <label class="form-label" for="profileName">الاسم</label>
      <input class="form-input" id="profileName" value="${esc(getLocalUserName())}" placeholder="مثلاً: إبراهيم" maxlength="30" onkeydown="if(event.key==='Enter')saveLocalProfileFromForm()">
      <p class="form-hint">بيبيّن بالمجموعات والصفحة الرئيسية.</p>
    </div>
    <div class="sheet-actions"><button class="btn btn-primary btn-block btn-lg" onclick="saveLocalProfileFromForm()">احفظ</button></div>
  `);
}
function saveLocalProfileFromForm() {
  const v = document.getElementById('profileName')?.value.trim();
  if (!v) return;
  setLocalUserName(v);
  state.localUserName = v;
  closeModal();
  toast('انحفظ الاسم', 'success');
  refresh();
}

function showCurrencySheet() {
  showModal('العملة', `
    <div class="currency-list" role="radiogroup" aria-label="العملة">
      ${CURRENCIES.map(c => `
        <button class="currency-option${c === state.currency ? ' active' : ''}" role="radio" aria-checked="${c === state.currency}" onclick="setCurrency('${c}')">
          <span class="currency-code">${CURRENCY_SYMBOLS[c]}</span>
          <span class="currency-name">${CURRENCY_NAMES[c]}</span>
        </button>`).join('')}
    </div>
  `);
}
function setCurrency(cur) {
  if (!CURRENCIES.includes(cur)) return;
  state.currency = cur;
  localStorage.setItem('splitease-currency', cur);
  closeModal();
  toast('تغيرت العملة', 'success');
  refresh();
}

function toggleGroupShare() {
  state.countGroupShare = !state.countGroupShare;
  localStorage.setItem('splitease-count-group-share', state.countGroupShare ? '1' : '0');
  renderSettings();
}

/* The switches' aria-checked is written by the template; this keeps any
   older markup in step with the visible state. */
function syncSwitchStates() {
  document.querySelectorAll('.toggle[role="switch"]').forEach(el => {
    el.setAttribute('aria-checked', el.classList.contains('active') ? 'true' : 'false');
  });
}

/* ── Theme ── */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const dark = theme === 'dark';
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => {
    m.removeAttribute('media');
    m.setAttribute('content', dark ? '#000000' : '#F2F2F7');
  });
  const btn = document.getElementById('themeToggle');
  if (btn) btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
  const label = document.getElementById('themeLabel');
  if (label) label.textContent = dark ? 'الوضع النهاري' : 'الوضع الليلي';
}
function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('splitease-theme', state.theme);
  applyTheme(state.theme);
  if (state.currentPage === 'settings') renderSettings();
}
function toggleHighContrast() {
  state.theme = state.theme === 'high-contrast' ? 'light' : 'high-contrast';
  localStorage.setItem('splitease-theme', state.theme);
  applyTheme(state.theme);
  if (state.currentPage === 'settings') renderSettings();
}

/* ── Tour ── */
function replayTour() {
  if (!window.Onboarding) return;
  navigate('home');
  window.Onboarding.reset();
  window.Onboarding.start();
}

/* ── Push (cloud groups only) ── */
async function togglePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    toast('هالمتصفح ما بيدعم الإشعارات', 'error');
    return;
  }
  const swReg = await navigator.serviceWorker.ready;
  const sub = await swReg.pushManager.getSubscription();
  if (sub && state.pushEnabled) {
    state.pushEnabled = false;
    localStorage.setItem('splitease-push', '0');
    navigator.serviceWorker.controller?.postMessage({ type: 'unsubscribePush' });
    toast('وقفت الإشعارات');
  } else {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('لازم تسمح بالإشعارات من إعدادات المتصفح', 'error'); return; }
      state.pushEnabled = true;
      localStorage.setItem('splitease-push', '1');
      navigator.serviceWorker.controller?.postMessage({ type: 'subscribePush' });
      toast('شغلت الإشعارات', 'success');
    } catch (e) {
      console.error('Push subscribe failed:', e);
      state.pushEnabled = false;
      localStorage.setItem('splitease-push', '0');
      toast('ما زبط تشغيل الإشعارات', 'error');
    }
  }
  renderSettings();
}

/* ── Install as an app ── */
let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

function promptInstall() {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) {
    showModal('ثبّت على الآيفون', `
      <ol class="steps-list">
        <li>افتح الموقع بـ <strong>Safari</strong>.</li>
        <li>اضغط زر المشاركة ${ico('i-share')} تحت.</li>
        <li>اختار <strong>«إضافة إلى الشاشة الرئيسية»</strong>.</li>
        <li>اضغط <strong>إضافة</strong>.</li>
      </ol>
      <p class="form-hint">بعدها بيفتح مثل أي تطبيق، وبيشتغل بدون نت.</p>
    `);
    return;
  }
  if (window.matchMedia?.('(display-mode: standalone)').matches) { toast('التطبيق مثبت عندك'); return; }
  if (!deferredInstallPrompt) {
    showModal('ثبّت التطبيق', `
      <p class="form-hint" style="padding:0 4px">من قائمة المتصفح ⋮ اختار <strong>«تثبيت التطبيق»</strong> أو <strong>«إضافة إلى الشاشة الرئيسية»</strong>.</p>
    `);
    return;
  }
  deferredInstallPrompt.prompt();
  deferredInstallPrompt.userChoice.then(choice => {
    if (choice.outcome === 'accepted') toast('عم يتثبت', 'success');
    deferredInstallPrompt = null;
  });
}

/* ── Offline pill ── */
function setupOnlineIndicator() {
  const pill = document.createElement('div');
  pill.id = 'onlineIndicator';
  pill.className = 'offline-pill';
  pill.setAttribute('role', 'status');
  pill.setAttribute('aria-live', 'polite');
  pill.innerHTML = `${ico('i-wifi')}<span></span>`;
  document.body.appendChild(pill);
  const label = pill.querySelector('span');
  function update() {
    const off = !navigator.onLine;
    pill.classList.toggle('is-shown', off);
    label.textContent = off ? 'ما في نت. كل اشي بينحفظ على جهازك.' : '';
  }
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
}

/* ── Clear everything ── */
async function clearAllData() {
  const ok = await appConfirm({ title: 'تمسح كل البيانات؟', message: 'بتنمسح كل المجموعات والمصاريف والميزانيات والأهداف عن هالجهاز، وما بترجع.', confirm: 'امسح الكل', danger: true });
  if (!ok) return;
  for (const s of ['groups', 'expenses', 'settlements', 'budgets', 'budgetTransactions', 'personalTxs', 'savings']) {
    try { await db.clear(s); } catch (e) { console.warn('clear failed', s, e); }
  }
  state.groups = [];
  updateBadge();
  toast('انمسحت البيانات', 'success');
  navigate('home');
}

/* ── iOS-style alert, in place of window.confirm ── */
function appConfirm({ title, message = '', confirm = 'تمام', cancel = 'إلغاء', danger = false } = {}) {
  const overlay = document.getElementById('alertOverlay');
  if (!overlay) return Promise.resolve(window.confirm(title));
  return new Promise(resolve => {
    const returnTo = document.activeElement;
    const ok = document.getElementById('alertConfirm');
    const no = document.getElementById('alertCancel');
    document.getElementById('alertTitle').textContent = title;
    const msg = document.getElementById('alertMessage');
    msg.textContent = message;
    msg.hidden = !message;
    ok.textContent = confirm;
    no.textContent = cancel;
    ok.classList.toggle('is-danger', danger);
    overlay.hidden = false;
    requestAnimationFrame(() => overlay.classList.add('open'));
    no.focus();
    const done = value => {
      overlay.classList.remove('open');
      overlay.hidden = true;
      ok.onclick = no.onclick = null;
      document.removeEventListener('keydown', onKey, true);
      if (returnTo && document.contains(returnTo)) returnTo.focus({ preventScroll: true });
      resolve(value);
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
      else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === ok ? no : ok).focus(); }
    };
    ok.onclick = () => done(true);
    no.onclick = () => done(false);
    document.addEventListener('keydown', onKey, true);
  });
}

/* ── Sign-in (only when a cloud project is configured) ── */
function renderAuthPage(mode) {
  const isLogin = mode !== 'register';
  document.querySelectorAll('.nav-item, .bottom-nav-item').forEach(el => { el.classList.remove('active'); el.removeAttribute('aria-current'); });
  setPage(`
    <div class="auth-page">
      <div class="auth-box">
        <img class="auth-logo" src="icons/icon.svg" alt="" width="88" height="88">
        <h1 class="auth-title">SplitEase</h1>
        <p class="auth-subtitle">مصاريفك وميزانيتك وحسابات الشلة بمكان واحد</p>
        <form class="auth-form" onsubmit="event.preventDefault();${isLogin ? 'authLogin' : 'authRegister'}()">
          <div class="list" style="margin-bottom:12px">
            ${isLogin ? '' : `<label class="list-row"><span class="row-title" style="min-width:84px">الاسم</span><input class="form-input is-inline" id="authName" autocomplete="name" placeholder="اسمك"></label>`}
            <label class="list-row"><span class="row-title" style="min-width:84px">الإيميل</span><input class="form-input is-inline" id="authEmail" type="email" autocomplete="email" dir="ltr" placeholder="name@email.com"></label>
            <label class="list-row"><span class="row-title" style="min-width:84px">كلمة السر</span><input class="form-input is-inline" id="authPassword" type="password" autocomplete="${isLogin ? 'current-password' : 'new-password'}" dir="ltr" placeholder="${isLogin ? '' : '6 أحرف أو أكثر'}"></label>
          </div>
          <p class="form-error" id="authError" role="alert"></p>
          <button type="submit" class="btn btn-primary btn-block btn-lg">${isLogin ? 'ادخل' : 'اعمل حساب'}</button>
          <button type="button" class="btn btn-plain btn-block" style="margin-top:10px" onclick="renderAuthPage('${isLogin ? 'register' : 'login'}')">${isLogin ? 'ما عندك حساب؟ اعمل واحد' : 'عندك حساب؟ ادخل'}</button>
        </form>
        <div class="auth-divider"><span>أو</span></div>
        <button class="btn btn-ghost btn-block btn-lg" onclick="useLocalMode()">استخدم بدون حساب</button>
        <p class="form-hint" style="text-align:center;margin-top:10px">كل اشي بينحفظ على جهازك. الحساب بس للمجموعات السحابية.</p>
      </div>
    </div>
  `);
}
async function authRegister() {
  const email = document.getElementById('authEmail')?.value.trim();
  const password = document.getElementById('authPassword')?.value || '';
  const name = document.getElementById('authName')?.value.trim() || email?.split('@')[0];
  if (!email || !password) return setError('authError', 'اكتب الإيميل وكلمة السر');
  if (password.length < 6) return setError('authError', 'كلمة السر لازم تكون 6 أحرف أو أكثر');
  setError('authError', '');
  try {
    const { error } = await supabaseClient.auth.signUp({ email, password, options: { data: { full_name: name } } });
    if (error) return setError('authError', error.message);
    if (name && !getLocalUserName()) setLocalUserName(name);
    toast('انعمل الحساب. افحص إيميلك إذا طلب تأكيد.', 'success');
    navigate('home');
  } catch (e) { setError('authError', 'في مشكلة بالاتصال'); }
}
async function authLogin() {
  const email = document.getElementById('authEmail')?.value.trim();
  const password = document.getElementById('authPassword')?.value || '';
  if (!email || !password) return setError('authError', 'اكتب الإيميل وكلمة السر');
  setError('authError', '');
  try {
    const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) return setError('authError', 'الإيميل أو كلمة السر غلط');
    navigate('home');
  } catch (e) { setError('authError', 'في مشكلة بالاتصال'); }
}
async function authLogout() {
  const ok = await appConfirm({ title: 'تطلع من الحساب؟', message: 'بياناتك على هالجهاز بتضل.', confirm: 'اطلع' });
  if (!ok) return;
  await supabaseClient?.auth.signOut();
  localStorage.setItem(LOCAL_MODE_KEY, '1');
  navigate('home');
}
function useLocalMode() {
  localStorage.setItem(LOCAL_MODE_KEY, '1');
  if (location.hash === '#home' || !location.hash) handleRoute(); else navigate('home');
  if (window.Onboarding) setTimeout(() => window.Onboarding.maybeStart(), 300);
}

/* ── Routing ── */
function navigate(page) {
  if (location.hash === '#' + page) handleRoute();
  else location.hash = '#' + page;
}

const NAV_PARENT = { group: 'groups', budgetDetail: 'budget', cloudgroup: 'cloud', join: 'groups' };

async function handleRoute() {
  const hash = location.hash.slice(1) || 'home';

  /* Invite deep link: <app>#join=CODE. Handle it before routing so "join"
     isn't read as a page name. */
  if (hash.startsWith('join=')) {
    const inviteCode = decodeURIComponent(hash.slice(5).split('&')[0]);
    history.replaceState(null, '', '#join');
    try {
      if (window.CloudUI && window.Cloud && window.Cloud.enabled) {
        await CloudUI.acceptInvite(inviteCode);
        return;
      }
      const res = await Cloud.joinGroup(inviteCode);
      toast('انضميت للمجموعة', 'success');
      navigate(`cloudgroup/${res.groupId}`);
    } catch (e) {
      toast(e?.message || 'الكود مش صحيح', 'error');
      renderJoinPage();
    }
    return;
  }

  const parts = hash.split('/');
  const page = parts[0];
  state.currentPage = page;

  if (needsAuthScreen() && !['login', 'register'].includes(page)) { renderAuthPage('login'); return; }

  const navPage = NAV_PARENT[page] || page;
  document.querySelectorAll('.nav-item[data-page], .bottom-nav-item[data-page]').forEach(el => {
    const active = el.dataset.page === navPage;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
  });

  if (page === 'cloud' || page === 'cloudgroup') {
    if (window.CloudUI && window.Cloud && window.Cloud.enabled) { await CloudUI.route(parts); return; }
    setPage(`${pageHeader('المجموعات السحابية')}<div class="card">${emptyState('i-cloud', 'مش مفعلة بهالنسخة', 'هالنسخة بتحفظ كل اشي على جهازك. المجموعات العادية بتشتغل بدون نت.', 'روح للمجموعات', "navigate('groups')")}</div>`);
    return;
  }

  switch (page) {
    case 'home': await renderDashboard(); break;
    case 'personal': await renderPersonal(); break;
    case 'budget': await renderBudgetList(); break;
    case 'budgetDetail': await renderBudgetDetail(parts[1]); break;
    case 'savings': await renderSavings(); break;
    case 'groups': await renderGroups(); break;
    case 'group': await renderGroupPage(parts[1]); break;
    case 'settings': renderSettings(); break;
    case 'login': renderAuthPage('login'); break;
    case 'register': renderAuthPage('register'); break;
    case 'join': renderJoinPage(); break;
    case 'add':
      /* PWA shortcut "مصروف جديد" */
      history.replaceState(null, '', '#home');
      state.currentPage = 'home';
      await renderDashboard();
      showAddPersonal();
      break;
    default: await renderDashboard();
  }
  updateBadge();
  const main = document.getElementById('mainContent');
  if (main) main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function updateBadge() {
  const badge = document.getElementById('groupsBadge');
  if (!badge) return;
  const n = state.groups.length;
  badge.textContent = n;
  badge.hidden = n === 0;
}

/* ── Bottom sheet ── */
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
let modalReturnFocus = null;

function showModal(title, body, large) {
  if (!document.getElementById('modalOverlay').classList.contains('open')) modalReturnFocus = document.activeElement;
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = body;
  const overlay = document.getElementById('modalOverlay');
  const dialog = document.getElementById('modalContent');
  overlay.classList.add('open');
  dialog.classList.toggle('modal-lg', Boolean(large));
  dialog.scrollTop = 0;
  document.body.classList.add('modal-open');
  const content = document.getElementById('appContent');
  content.setAttribute('inert', '');
  content.setAttribute('aria-hidden', 'true');
  const first = dialog.querySelector('#modalBody ' + FOCUSABLE.split(', ').join(', #modalBody '));
  (first && first.tagName === 'INPUT' ? first : dialog).focus({ preventScroll: true });
}

function closeModal() {
  const overlay = document.getElementById('modalOverlay');
  if (!overlay.classList.contains('open')) return;
  overlay.classList.remove('open');
  document.getElementById('modalContent').classList.remove('modal-lg');
  document.body.classList.remove('modal-open');
  const content = document.getElementById('appContent');
  content.removeAttribute('inert');
  content.removeAttribute('aria-hidden');
  if (modalReturnFocus && document.contains(modalReturnFocus)) modalReturnFocus.focus({ preventScroll: true });
  window._editingExpense = null;
  modalReturnFocus = null;
}

document.addEventListener('keydown', e => {
  const overlay = document.getElementById('modalOverlay');
  if (!overlay || !overlay.classList.contains('open')) return;
  if (!document.getElementById('alertOverlay')?.hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
  if (e.key !== 'Tab') return;
  const dialog = document.getElementById('modalContent');
  const items = [...dialog.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

/* ── Toast ── */
function toast(msg, type) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'success' ? ' toast-success' : type === 'error' ? ' toast-error' : '');
  if (type === 'error') el.setAttribute('role', 'alert');
  el.innerHTML = `${type === 'success' ? ico('i-checkcircle') : type === 'error' ? ico('i-warning') : ''}<span></span>`;
  el.querySelector('span').textContent = msg;
  container.appendChild(el);
  setTimeout(() => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 300); }, 2600);
}

/* ── Export ── */
async function exportRows() {
  const spending = await mySpending();
  const rows = spending.filter(i => i.kind !== 'group').map(i => ({ date: i.date, description: i.description, category: category(i.category).name, amount: i.amount, where: 'مصاريفي', currency: state.currency }));
  for (const g of state.groups) {
    const exps = await db.getAllByIndex('expenses', 'groupId', g.id).catch(() => []);
    exps.forEach(e => rows.push({ date: e.date, description: e.description, category: category(e.category).name, amount: e.amount, where: g.name, currency: g.currency }));
  }
  rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return rows;
}
async function exportReport(type) {
  const rows = await exportRows();
  if (!rows.length) { toast('ما في مصاريف للتصدير', 'error'); return; }
  if (type === 'pdf') generatePDF(rows); else generateExcel(rows);
}
function generatePDF(rows) {
  const w = window.open('', '_blank');
  if (!w) { toast('المتصفح منع فتح نافذة جديدة', 'error'); return; }
  const body = rows.map(r => `<tr><td>${esc(r.date || '')}</td><td>${esc(r.description)}</td><td>${esc(r.category)}</td><td>${esc(r.where)}</td><td>${esc(fmt(r.amount, r.currency))}</td></tr>`).join('');
  w.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>تقرير SplitEase</title>
    <style>body{font-family:-apple-system,system-ui,"Segoe UI",Tahoma,sans-serif;padding:32px;color:#111}h1{font-size:22px}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:13px}th,td{padding:8px 10px;border-bottom:1px solid #ddd;text-align:right}th{color:#666;font-weight:600}</style></head>
    <body><h1>تقرير المصاريف</h1><p style="color:#666">${esc(new Date().toLocaleDateString('ar'))}</p>
    <table><thead><tr><th>التاريخ</th><th>الوصف</th><th>الفئة</th><th>وين</th><th>المبلغ</th></tr></thead><tbody>${body}</tbody></table></body></html>`);
  w.document.close();
  w.focus();
  w.print();
}
function generateExcel(rows) {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = ['التاريخ,الوصف,الفئة,وين,المبلغ,العملة', ...rows.map(r => [r.date, r.description, r.category, r.where, r.amount, r.currency].map(cell).join(','))].join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `SplitEase_${today()}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  toast('نزل الملف', 'success');
}

/* ── Start ── */
async function init() {
  applyTheme(state.theme);
  await db.init();
  await loadState();
  await initAuth();
  if (window.Cloud && window.Cloud.enabled) {
    try { await Cloud.init(); }
    catch (e) { console.warn('cloud init failed', e); }
    const cloudNav = document.getElementById('cloudNavItem');
    if (cloudNav) cloudNav.hidden = false;
  }

  /* Ask the browser not to clear our data under storage pressure. */
  if (navigator.storage && navigator.storage.persist) {
    const isPersisted = await navigator.storage.persisted();
    if (!isPersisted) navigator.storage.persist().catch(() => {});
  }

  setupOnlineIndicator();

  if (state.pushEnabled && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const swReg = await navigator.serviceWorker.ready;
      const sub = await swReg.pushManager.getSubscription();
      if (!sub) navigator.serviceWorker.controller?.postMessage({ type: 'subscribePush' });
    } catch (e) { console.warn('Push init failed:', e); }
  }

  const loading = document.getElementById('loadingScreen');
  if (loading) { loading.classList.add('hidden'); setTimeout(() => { loading.style.display = 'none'; }, 500); }

  await handleRoute();
  window.addEventListener('hashchange', handleRoute);

  document.getElementById('modalClose')?.addEventListener('click', closeModal);
  document.getElementById('modalOverlay')?.addEventListener('click', e => { if (e.target === e.currentTarget) closeModal(); });

  document.querySelectorAll('.nav-item[data-page], .bottom-nav-item[data-page]').forEach(el => {
    el.addEventListener('click', () => { const p = el.dataset.page; if (p) navigate(p); });
  });
  document.getElementById('themeToggle')?.addEventListener('click', toggleTheme);

  updateBadge();

  /* First-run walkthrough, never over the sign-in screen. */
  if (window.Onboarding && !needsAuthScreen()) window.Onboarding.maybeStart();

  if (navigator.serviceWorker?.controller && window.SUPABASE_CONFIG) {
    navigator.serviceWorker.controller.postMessage({
      type: 'initSupabase',
      url: window.SUPABASE_CONFIG.url,
      anonKey: window.SUPABASE_CONFIG.anonKey,
    });
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(e => console.warn('SW register failed', e));
  });
}

document.addEventListener('DOMContentLoaded', init);

/* Everything an inline onclick or another script calls. */
Object.assign(window, {
  navigate, showQuickAdd, showAddPersonal, selectPersonalCat, savePersonal, showSpendDetail, deletePersonal, moveExpensesMonth,
  showBudgetSheet, showAddBudget, showEditBudget, saveBudget, deleteBudget, budgetAddTx, budgetDelTx,
  showGoalSheet, saveGoal, showSavingsQuick, showDepositSheet, saveDeposit, showGoalDetail, deleteGoal,
  filterGroups, setMe, switchGroupTab, deleteSettlement,
  showCreateGroup, addMemberToList, removeMemberFromList, markMe, pickGroupIcon, pickGroupColor, saveNewGroup, saveGroupEdit, deleteGroup,
  showAddExpense, selectCategory, togglePayMode, selectSplit, toggleParticipant, saveExpense, showExpenseDetail, deleteExpense,
  showSettleModal, saveSettlement, toggleSettleMode, showInviteModal, shareGroupSummary, copyInviteLink, copyInviteCode, joinGroupByCode,
  renderAuthPage, authLogin, authRegister, authLogout, useLocalMode,
  editLocalProfile, saveLocalProfileFromForm, showCurrencySheet, setCurrency, toggleTheme, toggleHighContrast, toggleGroupShare, syncSwitchStates,
  clearAllData, exportReport, promptInstall, replayTour, togglePush, appConfirm,
  closeModal, showModal, toast, getLocalUserName, setLocalUserName, getLocalUserInitials,
});
})();
