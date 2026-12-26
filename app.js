import {
  CATEGORIES,
  STORAGE_KEY,
  addTransaction,
  createInitialState,
  currentMonthKey,
  formatAmountInput,
  formatGoldGrams,
  formatGoldInput,
  formatMoney,
  getBudgetStatus,
  goldHoldingsValueCents,
  getCategory,
  getCategoryLabel,
  getMonthSummary,
  getOverallTotals,
  isValidDateKey,
  monthBounds,
  monthLabel,
  normalizeState,
  parseAmountToCents,
  parseBillText,
  parseGoldGramsToMilligrams,
  parseSgeGoldQuote,
  parseSignedAmountToCents,
  removeTransaction,
  setBudget,
  setGoldHoldings,
  setTotalAssets,
  sortTransactionsForDisplay,
  toDateKey,
} from './ledger-core.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const els = {
  topMonth: $('#topMonth'),
  dataBtn: $('#dataBtn'),
  monthBalance: $('#monthBalance'),
  monthExpense: $('#monthExpense'),
  monthIncome: $('#monthIncome'),
  heroMonth: $('#heroMonth'),
  segBtns: $$('.seg-btn'),
  amountInput: $('#amountInput'),
  categoryChips: $('#categoryChips'),
  dateInput: $('#dateInput'),
  noteInput: $('#noteInput'),
  specialToggle: $('#specialToggle'),
  saveBtn: $('#saveBtn'),
  ocrBtn: $('#ocrBtn'),
  textBtn: $('#textBtn'),
  transactionList: $('#transactionList'),
  recentCount: $('#recentCount'),
  historyCount: $('#historyCount'),
  historyList: $('#historyList'),
  budgetMonthLabel: $('#budgetMonthLabel'),
  budgetHero: $('#budgetHero'),
  budgetRemainingLabel: $('#budgetRemainingLabel'),
  budgetRemaining: $('#budgetRemaining'),
  budgetProgress: $('#budgetProgress'),
  budgetSpent: $('#budgetSpent'),
  budgetTotal: $('#budgetTotal'),
  budgetTip: $('#budgetTip'),
  budgetInput: $('#budgetInput'),
  budgetSaveBtn: $('#budgetSaveBtn'),
  assetTotal: $('#assetTotal'),
  assetInput: $('#assetInput'),
  assetSaveBtn: $('#assetSaveBtn'),
  totalIncome: $('#totalIncome'),
  totalExpense: $('#totalExpense'),
  totalCount: $('#totalCount'),
  goldTotal: $('#goldTotal'),
  goldInput: $('#goldInput'),
  goldSaveBtn: $('#goldSaveBtn'),
  goldPrice: $('#goldPrice'),
  goldValue: $('#goldValue'),
  goldPriceMeta: $('#goldPriceMeta'),
  goldPriceRefresh: $('#goldPriceRefresh'),
  navBtns: $$('.nav-btn'),
  pages: $$('.page'),
  toast: $('#toast'),
  confirmDialog: $('#confirmDialog'),
  confirmTitle: $('#confirmTitle'),
  confirmText: $('#confirmText'),
  confirmCancel: $('#confirmCancel'),
  confirmOk: $('#confirmOk'),
  dataDialog: $('#dataDialog'),
  dataClose: $('#dataClose'),
  backupStatus: $('#backupStatus'),
  snapshotList: $('#snapshotList'),
  exportJsonBtn: $('#exportJsonBtn'),
  exportCsvBtn: $('#exportCsvBtn'),
  importBtn: $('#importBtn'),
  clearBtn: $('#clearBtn'),
  importInput: $('#importInput'),
  imageInput: $('#imageInput'),
  ocrDialog: $('#ocrDialog'),
  ocrPreviewWrap: $('#ocrPreviewWrap'),
  ocrPreview: $('#ocrPreview'),
  ocrProgressWrap: $('#ocrProgressWrap'),
  ocrProgressBar: $('#ocrProgressBar'),
  ocrStatus: $('#ocrStatus'),
  ocrNote: $('#ocrNote'),
  ocrPick: $('#ocrPick'),
  ocrCancel: $('#ocrCancel'),
  textDialog: $('#textDialog'),
  textInput: $('#textInput'),
  textHint: $('#textHint'),
  textParse: $('#textParse'),
  textCancel: $('#textCancel'),
};

const ui = {
  page: 'record',
  type: 'expense',
  category: 'food',
  special: false,
  budgetMonth: currentMonthKey(),
  historyOpenMonth: null,
};

const params = new URLSearchParams(location.search);
const demoMode = params.get('demo') === '1';

const GOLD_PRICE_API_URL = 'https://push2.eastmoney.com/api/qt/stock/get?secid=118.AU9999&fields=f43,f57,f58,f60,f86,f169,f170&fltt=2';
const GOLD_PRICE_CACHE_KEY = 'pocket-ledger:gold-price:v2';
const GOLD_PRICE_REFRESH_MS = 60_000;
const GOLD_PRICE_TIMEOUT_MS = 10_000;
let goldPriceQuote = readCachedGoldPrice();
let goldPriceLoading = false;
let goldPriceError = '';

const LAST_EXPORT_KEY = 'pocket-ledger:last-export:v1';
const BACKUP_REMIND_MS = 30 * 24 * 60 * 60 * 1000;
const SNAPSHOT_LIMIT = 5;
const BACKUP_DB_NAME = 'pocket-ledger-backups';
const BACKUP_DB_VERSION = 1;
const BACKUP_STORE_NAME = 'snapshots';
let backupDbPromise = null;
let snapshotQueue = Promise.resolve();
let snapshotCache = new Map();

/** 演示数据：只用于预览界面（?demo=1），不会写入本机账本。 */
function makeDemoState() {
  let state = createInitialState();
  const now = new Date();
  const dayInMonth = (offset) => {
    const date = new Date(now.getFullYear(), now.getMonth(), Math.max(1, now.getDate() - offset));
    return toDateKey(date);
  };
  const add = (type, yuan, category, note, offset, special = false) => {
    state = addTransaction(state, {
      type,
      amountCents: Math.round(yuan * 100),
      category,
      date: dayInMonth(offset),
      note,
      special,
    });
  };
  add('income', 8000, 'salary', '工资', 3);
  add('expense', 25.5, 'food', '午饭', 0);
  add('expense', 4, 'transport', '地铁', 0);
  add('expense', 199, 'shopping', '冬装', 1);
  add('expense', 45, 'entertainment', '电影', 2);
  add('expense', 120, 'home', '日用品', 4);
  add('expense', 300, 'medical', '体检', 5, true);

  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastMonthDate = (day) => toDateKey(new Date(lastMonth.getFullYear(), lastMonth.getMonth(), day));
  state = addTransaction(state, {
    type: 'income', amountCents: 800000, category: 'salary', date: lastMonthDate(10), note: '上月工资',
  });
  state = addTransaction(state, {
    type: 'expense', amountCents: 220000, category: 'home', date: lastMonthDate(12), note: '上月房租',
  });
  state = addTransaction(state, {
    type: 'expense', amountCents: 38000, category: 'food', date: lastMonthDate(18), note: '上月聚餐',
  });

  state = setBudget(state, currentMonthKey(), 300000);
  state = setTotalAssets(state, 1280050);
  state = setGoldHoldings(state, 25000);
  return state;
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    return normalizeState(JSON.parse(raw));
  } catch (error) {
    console.warn('读取本地账本失败，已从空账本开始：', error);
    return createInitialState();
  }
}

let state = demoMode ? makeDemoState() : loadState();

function saveState(nextState) {
  if (demoMode) return true;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
    return true;
  } catch (error) {
    console.error('保存本地账本失败：', error);
    return false;
  }
}

// ===== 本地自动快照与备份提醒 =====
function hasLedgerData(sourceState) {
  return Boolean(sourceState)
    && ((sourceState.transactions?.length || 0) > 0
      || Object.keys(sourceState.budgets || {}).length > 0
      || (sourceState.assets?.totalCents || 0) !== 0
      || (sourceState.gold?.milligrams || 0) > 0);
}

function readLastExportAt() {
  try {
    const raw = localStorage.getItem(LAST_EXPORT_KEY);
    const time = Date.parse(raw || '');
    return Number.isFinite(time) ? time : null;
  } catch (error) {
    return null;
  }
}

function markBackupExported() {
  try {
    localStorage.setItem(LAST_EXPORT_KEY, new Date().toISOString());
  } catch (error) {
    // 记录导出时间失败不影响备份文件本身。
  }
  renderBackupReminder();
}

function shouldRemindBackup() {
  if (demoMode || !hasLedgerData(state)) return false;
  const lastExportAt = readLastExportAt();
  if (lastExportAt) return Date.now() - lastExportAt > BACKUP_REMIND_MS;
  const created = Date.parse(state.createdAt);
  return Number.isFinite(created) && Date.now() - created > BACKUP_REMIND_MS;
}

function formatBackupDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--';
  const day = formatShortDate(toDateKey(date));
  const time = date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `${day} ${time}`;
}

function renderBackupReminder() {
  const due = shouldRemindBackup();
  els.dataBtn.classList.toggle('has-backup-reminder', due);
  els.dataBtn.setAttribute('aria-label', due ? '数据备份与导出，有备份提醒' : '数据备份与导出');
}

function renderBackupStatus() {
  const lastExportAt = readLastExportAt();
  const reminder = shouldRemindBackup();
  let text;

  if (demoMode) {
    text = '演示模式：数据不会保存，也不会生成自动快照。';
  } else if (!hasLedgerData(state)) {
    text = '还没有账本数据。';
  } else if (lastExportAt) {
    text = `上次导出备份：${formatBackupDateTime(lastExportAt)}`;
    if (reminder) text += '（已超过 30 天，建议再导出一份）';
  } else if (reminder) {
    text = '还没有导出过备份（账本已超过 30 天，建议导出一份）';
  } else {
    text = '还没有导出过备份';
  }

  els.backupStatus.textContent = text;
  els.backupStatus.classList.toggle('is-due', reminder && !demoMode);
}

function openBackupDb() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('当前浏览器不支持 IndexedDB'));
  if (backupDbPromise) return backupDbPromise;
  backupDbPromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(BACKUP_DB_NAME, BACKUP_DB_VERSION);
    } catch (error) {
      backupDbPromise = null;
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BACKUP_STORE_NAME)) {
        db.createObjectStore(BACKUP_STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      backupDbPromise = null;
      reject(request.error || new Error('自动备份数据库打开失败'));
    };
    request.onblocked = () => {
      backupDbPromise = null;
      reject(new Error('自动备份数据库被占用'));
    };
  });
  return backupDbPromise;
}

async function addSnapshotRecord(record) {
  const db = await openBackupDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(BACKUP_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(BACKUP_STORE_NAME);
    store.add(record);
    const keysRequest = store.getAllKeys();
    keysRequest.onsuccess = () => {
      const keys = keysRequest.result.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      while (keys.length > SNAPSHOT_LIMIT) {
        store.delete(keys.shift());
      }
    };
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('快照保存失败'));
    transaction.onabort = () => reject(transaction.error || new Error('快照保存被中止'));
  });
}

function captureSnapshot(reason = '操作前', sourceState = state) {
  if (demoMode || !hasLedgerData(sourceState)) return;
  let serialized;
  try {
    serialized = JSON.stringify(sourceState);
  } catch (error) {
    return;
  }
  const record = {
    createdAt: new Date().toISOString(),
    reason,
    state: serialized,
    summary: {
      transactionCount: Array.isArray(sourceState.transactions) ? sourceState.transactions.length : 0,
      assetCents: sourceState.assets?.totalCents || 0,
      goldMilligrams: sourceState.gold?.milligrams || 0,
    },
  };
  snapshotQueue = snapshotQueue
    .then(() => addSnapshotRecord(record))
    .catch((error) => {
      console.warn('保存自动快照失败：', error);
    });
}

async function listSnapshots() {
  try {
    await snapshotQueue;
    const db = await openBackupDb();
    const records = await new Promise((resolve, reject) => {
      const transaction = db.transaction(BACKUP_STORE_NAME, 'readonly');
      const request = transaction.objectStore(BACKUP_STORE_NAME).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error('快照读取失败'));
      transaction.onerror = () => reject(transaction.error || new Error('快照读取失败'));
    });
    return records
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, SNAPSHOT_LIMIT);
  } catch (error) {
    console.warn('读取自动快照失败：', error);
    return null;
  }
}

function snapshotEmptyMessage(text) {
  const empty = document.createElement('div');
  empty.className = 'snapshot-empty';
  empty.textContent = text;
  return empty;
}

async function renderSnapshots() {
  els.snapshotList.replaceChildren(snapshotEmptyMessage('正在读取…'));
  if (demoMode) {
    els.snapshotList.replaceChildren(snapshotEmptyMessage('演示模式不会生成自动快照。'));
    return;
  }
  const snapshots = await listSnapshots();
  if (snapshots === null) {
    els.snapshotList.replaceChildren(snapshotEmptyMessage('当前浏览器无法读取自动快照。'));
    return;
  }
  if (snapshots.length === 0) {
    els.snapshotList.replaceChildren(snapshotEmptyMessage('还没有自动快照。以后每次改动前会自动保留一个版本。'));
    return;
  }

  snapshotCache = new Map();
  const fragment = document.createDocumentFragment();
  for (const snapshot of snapshots) {
    snapshotCache.set(String(snapshot.id), snapshot);
    const item = document.createElement('div');
    item.className = 'snapshot-item';
    const info = document.createElement('div');
    info.className = 'snapshot-info';
    const time = document.createElement('div');
    time.className = 'snapshot-time';
    time.textContent = formatBackupDateTime(snapshot.createdAt);
    const summary = snapshot.summary || {};
    const meta = document.createElement('div');
    meta.className = 'snapshot-meta';
    meta.textContent = [
      snapshot.reason,
      `${summary.transactionCount ?? 0} 笔`,
      `资产 ${formatMoney(summary.assetCents ?? 0)}`,
      `黄金 ${formatGoldGrams(summary.goldMilligrams ?? 0, { unit: true })}`,
    ].filter(Boolean).join(' · ');
    info.append(time, meta);
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.className = 'snapshot-restore';
    restore.dataset.restoreId = String(snapshot.id);
    restore.textContent = '恢复';
    restore.setAttribute('aria-label', `恢复 ${time.textContent} 的版本`);
    item.append(info, restore);
    fragment.append(item);
  }
  els.snapshotList.replaceChildren(fragment);
}

function handleRestoreSnapshot(snapshot) {
  let restored;
  try {
    const raw = JSON.parse(snapshot.state);
    if (!raw || !Array.isArray(raw.transactions)) throw new Error('快照格式不正确');
    restored = normalizeState(raw);
  } catch (error) {
    showToast('恢复失败：历史版本数据损坏');
    return;
  }
  closeDialog(els.dataDialog);
  askConfirm({
    title: '恢复到这个版本？',
    text: `将恢复到 ${formatBackupDateTime(snapshot.createdAt)} 的版本。当前数据会先自动快照，然后被覆盖。`,
    okLabel: '恢复',
    onConfirm: () => commit(restored, '已恢复到历史版本', '恢复前'),
  });
}

function openDataDialog() {
  els.dataDialog.showModal();
  renderBackupStatus();
  renderSnapshots();
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => els.toast.classList.remove('show'), 2400);
}

function renderChips() {
  els.categoryChips.replaceChildren();
  for (const category of CATEGORIES[ui.type]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `chip${category.id === ui.category ? ' is-active' : ''}`;
    button.dataset.category = category.id;
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', String(category.id === ui.category));
    const emoji = document.createElement('span');
    emoji.className = 'emoji';
    emoji.textContent = category.emoji;
    const label = document.createElement('span');
    label.textContent = category.label;
    button.append(emoji, label);
    button.addEventListener('click', () => {
      ui.category = category.id;
      renderChips();
    });
    els.categoryChips.append(button);
  }
}

function renderSpecialToggle() {
  const isExpense = ui.type === 'expense';
  const active = isExpense && ui.special;
  els.specialToggle.hidden = !isExpense;
  els.specialToggle.classList.toggle('is-active', active);
  els.specialToggle.setAttribute('aria-pressed', String(active));
}

function setType(type) {
  ui.type = type;
  if (type !== 'expense') ui.special = false;
  if (!getCategory(type, ui.category)) ui.category = CATEGORIES[type][0].id;
  for (const button of els.segBtns) {
    const active = button.dataset.type === type;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
  }
  renderChips();
  renderSpecialToggle();
}

function formatShortDate(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const thisYear = new Date().getFullYear();
  return year === thisYear ? `${month}月${day}日` : `${year}年${month}月${day}日`;
}

function renderRecord() {
  const month = currentMonthKey();
  const summary = getMonthSummary(state, month);
  els.monthBalance.textContent = formatMoney(summary.netCents);
  els.monthExpense.textContent = formatMoney(summary.expenseCents);
  els.monthIncome.textContent = formatMoney(summary.incomeCents);
  els.heroMonth.textContent = monthLabel(month);
  els.topMonth.textContent = monthLabel(month);
}

function createTransactionItem(transaction) {
  const category = getCategory(transaction.type, transaction.category);
  const item = document.createElement('div');
  item.className = 'tx-item';
  item.dataset.id = transaction.id;

  const icon = document.createElement('div');
  icon.className = `tx-icon ${transaction.type}`;
  icon.textContent = category?.emoji || '🧾';

  const main = document.createElement('div');
  main.className = 'tx-main';
  const title = document.createElement('div');
  title.className = 'tx-title';
  const note = document.createElement('div');
  note.className = 'tx-note';
  note.textContent = transaction.note || category?.label || '未命名';
  title.append(note);
  if (transaction.type === 'expense' && transaction.special) {
    const tag = document.createElement('span');
    tag.className = 'tx-tag';
    tag.textContent = '特别';
    title.append(tag);
  }
  const sub = document.createElement('div');
  sub.className = 'tx-sub';
  sub.textContent = `${formatShortDate(transaction.date)} · ${category?.label || '其他'}`;
  main.append(title, sub);

  const amount = document.createElement('div');
  amount.className = `tx-amount ${transaction.type}`;
  amount.textContent = transaction.type === 'income'
    ? formatMoney(transaction.amountCents, { showPlus: true })
    : formatMoney(-transaction.amountCents);

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'tx-delete';
  remove.dataset.deleteId = transaction.id;
  remove.setAttribute('aria-label', '删除这笔记录');
  remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V5h6v2M7 7l1 12h8l1-12M10 11v5M14 11v5"/></svg>';

  item.append(icon, main, amount, remove);
  return item;
}

function renderTransactionList(container, transactions, emptyText = '还没有记录，在上方记下第一笔吧') {
  if (transactions.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    const emoji = document.createElement('span');
    emoji.className = 'empty-emoji';
    emoji.textContent = '🧾';
    empty.append(emoji, document.createTextNode(emptyText));
    container.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const transaction of transactions) {
    fragment.append(createTransactionItem(transaction));
  }
  container.replaceChildren(fragment);
}

function renderRecent() {
  const transactions = sortTransactionsForDisplay(state.transactions);
  els.recentCount.textContent = transactions.length ? `共 ${transactions.length} 笔` : '';
  renderTransactionList(els.transactionList, transactions);
}

function renderHistory() {
  const sorted = sortTransactionsForDisplay(state.transactions);
  const months = [...new Set(sorted.map((tx) => tx.date.slice(0, 7)))]
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  els.historyCount.textContent = `${months.length} 个月`;

  if (months.length === 0) {
    ui.historyOpenMonth = null;
    const empty = document.createElement('div');
    empty.className = 'empty history-empty';
    const emoji = document.createElement('span');
    emoji.className = 'empty-emoji';
    emoji.textContent = '📅';
    empty.append(emoji, document.createTextNode('还没有历史记录，先记一笔吧'));
    els.historyList.replaceChildren(empty);
    return;
  }

  if (ui.historyOpenMonth && !months.includes(ui.historyOpenMonth)) {
    ui.historyOpenMonth = null;
  }

  const fragment = document.createDocumentFragment();
  for (const month of months) {
    const summary = getMonthSummary(state, month);
    const monthTransactions = sorted.filter((tx) => tx.date.slice(0, 7) === month);
    const isOpen = month === ui.historyOpenMonth;
    const card = document.createElement('div');
    card.className = `card history-month${isOpen ? ' is-open' : ''}`;

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'history-month-head';
    head.dataset.historyMonth = month;
    head.setAttribute('aria-expanded', String(isOpen));

    const main = document.createElement('div');
    main.className = 'history-month-main';
    const name = document.createElement('div');
    name.className = 'history-month-name';
    name.textContent = monthLabel(month);
    const totals = document.createElement('div');
    totals.className = 'history-month-totals';
    const income = document.createElement('span');
    income.append(document.createTextNode('收入 '));
    const incomeStrong = document.createElement('strong');
    incomeStrong.className = 'history-income';
    incomeStrong.textContent = formatMoney(summary.incomeCents);
    income.append(incomeStrong);
    const expense = document.createElement('span');
    expense.append(document.createTextNode('支出 '));
    const expenseStrong = document.createElement('strong');
    expenseStrong.className = 'history-expense';
    expenseStrong.textContent = formatMoney(summary.expenseCents);
    expense.append(expenseStrong);
    totals.append(income, expense);
    main.append(name, totals);

    const chevron = document.createElement('span');
    chevron.className = 'history-chevron';
    chevron.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    head.append(main, chevron);

    const body = document.createElement('div');
    body.className = 'history-month-body';
    body.hidden = !isOpen;
    const summaryRow = document.createElement('div');
    summaryRow.className = 'history-month-summary';
    const net = document.createElement('span');
    net.append(document.createTextNode('结余 '));
    const netStrong = document.createElement('strong');
    netStrong.textContent = formatMoney(summary.netCents);
    net.append(netStrong);
    const count = document.createElement('span');
    count.textContent = `共 ${summary.count} 笔`;
    summaryRow.append(net, count);
    const list = document.createElement('div');
    list.className = 'tx-list';
    renderTransactionList(list, monthTransactions, '这个月没有记录');
    body.append(summaryRow, list);

    card.append(head, body);
    fragment.append(card);
  }
  els.historyList.replaceChildren(fragment);
}

function renderBudget() {
  const month = ui.budgetMonth;
  const status = getBudgetStatus(state, month);
  els.budgetMonthLabel.textContent = monthLabel(month);
  els.budgetRemainingLabel.textContent = '本月还可以使用';
  els.budgetSpent.textContent = formatMoney(status.spentCents);
  els.budgetTotal.textContent = status.hasBudget ? formatMoney(status.budgetCents) : '未设置';
  els.budgetHero.classList.toggle('is-over', status.overBudget);
  els.budgetProgress.style.width = `${Math.min(100, Math.max(0, status.percentUsed))}%`;
  const specialNote = status.specialExpenseCents > 0
    ? `另有特别支出 ${formatMoney(status.specialExpenseCents)}（不计入预算）。`
    : '';

  if (status.hasBudget) {
    els.budgetRemaining.textContent = formatMoney(status.remainingCents);
    if (status.overBudget) {
      els.budgetTip.textContent = `本月已超支 ${formatMoney(-status.remainingCents)}，注意控制支出。${specialNote}`;
    } else {
      const { lastDay } = monthBounds(month);
      const now = new Date();
      const daysLeft = month === currentMonthKey(now)
        ? Math.max(1, lastDay - now.getDate() + 1)
        : lastDay;
      const daily = Math.floor(status.remainingCents / daysLeft);
      els.budgetTip.textContent = `本月还剩 ${daysLeft} 天，平均每天可用 ${formatMoney(daily)}。${specialNote}`;
    }
  } else {
    els.budgetRemaining.textContent = '--';
    els.budgetTip.textContent = `设置本月预算后，这里会显示还能花多少。${specialNote}`;
  }

  if (document.activeElement !== els.budgetInput) {
    els.budgetInput.value = status.hasBudget ? formatAmountInput(status.budgetCents) : '';
  }
}

function renderAssets() {
  const overall = getOverallTotals(state);
  els.assetTotal.textContent = formatMoney(state.assets.totalCents);
  els.totalIncome.textContent = formatMoney(overall.incomeCents);
  els.totalExpense.textContent = formatMoney(overall.expenseCents);
  els.totalCount.textContent = String(overall.count);

  if (document.activeElement !== els.assetInput) {
    els.assetInput.value = state.assets.totalCents ? formatAmountInput(state.assets.totalCents) : '';
  }
}

function readCachedGoldPrice() {
  try {
    const raw = localStorage.getItem(GOLD_PRICE_CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const price = Number(data?.pricePerGram);
    const fetchedAt = Number(data?.fetchedAt);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(fetchedAt)) return null;
    const changePerGram = data?.changePerGram == null ? null : Number(data.changePerGram);
    const changePercent = data?.changePercent == null ? null : Number(data.changePercent);
    const prevClose = data?.prevClose == null ? null : Number(data.prevClose);
    return {
      pricePerGram: price,
      changePerGram: Number.isFinite(changePerGram) ? changePerGram : null,
      changePercent: Number.isFinite(changePercent) ? changePercent : null,
      prevClose: Number.isFinite(prevClose) ? prevClose : null,
      updatedAt: typeof data?.updatedAt === 'string' ? data.updatedAt : null,
      fetchedAt,
    };
  } catch (error) {
    return null;
  }
}

function writeCachedGoldPrice(quote) {
  try {
    localStorage.setItem(GOLD_PRICE_CACHE_KEY, JSON.stringify(quote));
  } catch (error) {
    // 金价缓存失败不影响使用，下次联网时会重新获取。
  }
}

function formatGoldPriceTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--';
  const now = new Date();
  const time = date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  return sameDay ? time : `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

function formatGoldChange(quote) {
  if (!quote || !Number.isFinite(quote.changePerGram) || !Number.isFinite(quote.changePercent)) {
    return '';
  }
  const changeMoney = formatMoney(Math.round(quote.changePerGram * 100), { showPlus: true });
  const percent = `${quote.changePercent > 0 ? '+' : ''}${quote.changePercent.toFixed(2)}%`;
  return `较昨收 ${changeMoney} (${percent})`;
}

function renderGoldPrice() {
  if (goldPriceQuote) {
    const priceCents = Math.round(goldPriceQuote.pricePerGram * 100);
    els.goldPrice.textContent = formatMoney(priceCents);
    els.goldValue.textContent = formatMoney(
      goldHoldingsValueCents(state.gold.milligrams, priceCents / 100),
    );
  } else {
    els.goldPrice.textContent = '--';
    els.goldValue.textContent = '--';
  }

  const quoteTime = goldPriceQuote ? formatGoldPriceTime(goldPriceQuote.updatedAt) : '--';
  if (goldPriceLoading) {
    els.goldPriceMeta.textContent = goldPriceQuote
      ? `正在刷新金价…（上次 ${quoteTime}）`
      : '正在获取金价…';
  } else if (goldPriceQuote) {
    if (goldPriceError) {
      els.goldPriceMeta.textContent = `暂时无法更新，显示上次价格（${quoteTime}）`;
    } else {
      const changeText = formatGoldChange(goldPriceQuote);
      els.goldPriceMeta.textContent = `${changeText ? `${changeText} · ` : ''}更新于 ${quoteTime}`;
    }
  } else {
    els.goldPriceMeta.textContent = goldPriceError
      ? '暂时无法获取金价，请联网后点刷新'
      : '打开黄金页后自动获取金价';
  }

  els.goldPriceRefresh.classList.toggle('is-loading', goldPriceLoading);
  els.goldPriceRefresh.disabled = goldPriceLoading;
  els.goldPriceMeta.classList.toggle('is-error', Boolean(goldPriceError) && !goldPriceLoading);
}

async function refreshGoldPrice({ force = false } = {}) {
  if (goldPriceLoading) return;
  if (!force && goldPriceQuote && Date.now() - goldPriceQuote.fetchedAt < GOLD_PRICE_REFRESH_MS) {
    return;
  }

  goldPriceLoading = true;
  goldPriceError = '';
  renderGoldPrice();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), GOLD_PRICE_TIMEOUT_MS);
  try {
    const response = await fetch(GOLD_PRICE_API_URL, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    const quote = parseSgeGoldQuote(payload);
    if (!quote) throw new Error('金价数据不正确');
    goldPriceQuote = {
      ...quote,
      updatedAt: quote.updatedAt || new Date().toISOString(),
      fetchedAt: Date.now(),
    };
    writeCachedGoldPrice(goldPriceQuote);
  } catch (error) {
    goldPriceError = error?.name === 'AbortError' ? '金价获取超时' : '金价获取失败';
    console.warn('获取金价失败：', error);
  } finally {
    clearTimeout(timeout);
    goldPriceLoading = false;
    renderGoldPrice();
  }
}

function renderGold() {
  els.goldTotal.textContent = formatGoldGrams(state.gold.milligrams, { unit: true });
  if (document.activeElement !== els.goldInput) {
    els.goldInput.value = state.gold.milligrams ? formatGoldInput(state.gold.milligrams) : '';
  }
  renderGoldPrice();
}

function renderAll() {
  renderRecord();
  renderRecent();
  renderHistory();
  renderBudget();
  renderAssets();
  renderGold();
  renderBackupReminder();
}

function setPage(page) {
  ui.page = page;
  if (page === 'budget') ui.budgetMonth = currentMonthKey();
  for (const section of els.pages) {
    section.classList.toggle('is-active', section.dataset.page === page);
  }
  for (const button of els.navBtns) {
    const active = button.dataset.target === page;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (page === 'history') renderHistory();
  if (page === 'budget') renderBudget();
  if (page === 'assets') renderAssets();
  if (page === 'gold') {
    renderGold();
    refreshGoldPrice();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/** 保存状态并刷新界面；返回是否写入成功。 */
function commit(nextState, message, snapshotReason = '操作前') {
  captureSnapshot(snapshotReason, state);
  state = nextState;
  const saved = saveState(state);
  renderAll();
  if (!saved) {
    showToast('保存失败：浏览器存储不可用，请先导出备份');
    return false;
  }
  if (message) showToast(message);
  return true;
}

function handleSaveTransaction() {
  const amountCents = parseAmountToCents(els.amountInput.value);
  if (amountCents == null) {
    showToast('请输入正确的金额（例如 25.5）');
    els.amountInput.focus();
    return;
  }
  const date = els.dateInput.value;
  if (!isValidDateKey(date)) {
    showToast('请选择正确的日期');
    els.dateInput.focus();
    return;
  }

  const isSpecial = ui.type === 'expense' && ui.special;
  const next = addTransaction(state, {
    type: ui.type,
    amountCents,
    category: ui.category,
    date,
    note: els.noteInput.value,
    special: isSpecial,
  });
  captureSnapshot('操作前', state);
  state = next;
  const saved = saveState(state);
  els.amountInput.value = '';
  els.noteInput.value = '';
  ui.special = false;
  renderSpecialToggle();
  renderAll();

  if (!saved) {
    showToast('保存失败：浏览器存储不可用，请先导出备份');
    return;
  }
  const typeLabel = isSpecial ? '特别支出' : ui.type === 'income' ? '收入' : '支出';
  showToast(`${typeLabel}已记录 · 当前资产 ${formatMoney(state.assets.totalCents)}`);
}

function handleSaveBudget() {
  const text = els.budgetInput.value.trim();
  const cents = parseSignedAmountToCents(text);
  if (cents == null || cents < 0) {
    showToast('请输入正确的预算金额（例如 3000）');
    els.budgetInput.focus();
    return;
  }
  els.budgetInput.blur();
  const message = cents === 0
    ? '本月预算已清除'
    : `本月预算已设为 ${formatMoney(cents)}`;
  commit(setBudget(state, ui.budgetMonth, cents), message);
}

function handleSaveAssets() {
  const cents = parseSignedAmountToCents(els.assetInput.value);
  if (cents == null) {
    showToast('请输入正确的资产金额（例如 12800.50）');
    els.assetInput.focus();
    return;
  }
  els.assetInput.blur();
  commit(setTotalAssets(state, cents), `总资产已更新为 ${formatMoney(cents)}`);
}

function handleSaveGold() {
  const milligrams = parseGoldGramsToMilligrams(els.goldInput.value);
  if (milligrams == null) {
    showToast('请输入正确的黄金存量（例如 12.5，单位克）');
    els.goldInput.focus();
    return;
  }
  els.goldInput.blur();
  const message = milligrams === 0
    ? '黄金存量已清零'
    : `黄金存量已更新为 ${formatGoldGrams(milligrams, { unit: true })}`;
  commit(setGoldHoldings(state, milligrams), message);
}

let confirmAction = null;

function askConfirm({ title, text, okLabel = '确定', onConfirm }) {
  els.confirmTitle.textContent = title;
  els.confirmText.textContent = text;
  els.confirmOk.textContent = okLabel;
  confirmAction = onConfirm;
  els.confirmDialog.showModal();
}

function closeDialog(dialog) {
  if (dialog?.open) dialog.close();
}

function handleTransactionListClick(event) {
  const button = event.target.closest('button[data-delete-id]');
  if (!button) return;
  handleDeleteTransaction(button.dataset.deleteId);
}

function handleDeleteTransaction(id) {
  const transaction = state.transactions.find((item) => item.id === id);
  if (!transaction) return;
  const category = getCategory(transaction.type, transaction.category);
  const name = transaction.note || category?.label || '未命名';
  const amount = transaction.type === 'income'
    ? formatMoney(transaction.amountCents)
    : formatMoney(-transaction.amountCents);
  askConfirm({
    title: '删除这笔记录？',
    text: `${name} · ${amount}。删除后，资产账户会自动恢复这笔钱。`,
    okLabel: '删除',
    onConfirm: () => {
      commit(removeTransaction(state, transaction.id), '记录已删除');
    },
  });
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function exportJsonBackup() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `小账本-备份-${toDateKey()}.json`);
  markBackupExported();
  closeDialog(els.dataDialog);
  showToast('备份文件已导出');
}

function exportCsvFile() {
  const rows = [['日期', '类型', '特别支出', '分类', '金额(元)', '备注', '记录时间']];
  const transactions = sortTransactionsForDisplay(state.transactions).reverse();
  for (const tx of transactions) {
    rows.push([
      tx.date,
      tx.type === 'income' ? '收入' : '支出',
      tx.type === 'expense' && tx.special ? '是' : '否',
      getCategoryLabel(tx.type, tx.category),
      (tx.amountCents / 100).toFixed(2),
      tx.note,
      tx.createdAt,
    ]);
  }
  const csv = `\uFEFF${rows.map((row) => row.map(csvEscape).join(',')).join('\r\n')}`;
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `小账本-流水-${toDateKey()}.csv`);
  closeDialog(els.dataDialog);
  showToast('表格文件已导出');
}

async function handleImportFile(file) {
  if (!file) return;
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    closeDialog(els.dataDialog);
    showToast('导入失败：这不是有效的 JSON 文件');
    return;
  }
  if (!parsed || !Array.isArray(parsed.transactions)) {
    closeDialog(els.dataDialog);
    showToast('导入失败：这不是小账本的备份文件');
    return;
  }
  const next = normalizeState(parsed);
  closeDialog(els.dataDialog);
  askConfirm({
    title: '导入备份？',
    text: `将用备份中的 ${next.transactions.length} 笔记录覆盖当前数据。导入前会自动保留一个本地快照，可在“数据与备份”里恢复。`,
    okLabel: '导入',
    onConfirm: () => commit(next, `已导入 ${next.transactions.length} 笔记录`, '导入前'),
  });
}

function handleClearAll() {
  closeDialog(els.dataDialog);
  askConfirm({
    title: '清空账本？',
    text: '所有记录、预算、资产和黄金数据都会被删除。清空前会自动保留一个本地快照，可在“数据与备份”里恢复。',
    okLabel: '清空',
    onConfirm: () => commit(createInitialState(), '账本已清空', '清空前'),
  });
}

// ===== 截图/照片识别（Tesseract.js，首次使用需联网下载模型）=====

const OCR_SCRIPT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
const OCR_LANG_PATH = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/chi_sim@1.0.0/4.0.0_best_int';

let ocrScriptPromise = null;
let ocrWorkerPromise = null;
let ocrProgressHandler = null;
let ocrJobId = 0;
let ocrBusy = false;
let ocrPreviewUrl = null;

function loadTesseractScript() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!ocrScriptPromise) {
    ocrScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = OCR_SCRIPT_URL;
      script.async = true;
      script.onload = () => {
        if (window.Tesseract) resolve(window.Tesseract);
        else reject(new Error('识别脚本未正确加载'));
      };
      script.onerror = () => reject(new Error('识别脚本加载失败'));
      document.head.append(script);
    }).catch((error) => {
      ocrScriptPromise = null;
      throw error;
    });
  }
  return ocrScriptPromise;
}

async function getOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const Tesseract = await loadTesseractScript();
      return Tesseract.createWorker('chi_sim', 1, {
        langPath: OCR_LANG_PATH,
        logger: (message) => ocrProgressHandler?.(message),
        errorHandler: (error) => console.error('OCR worker error:', error),
      });
    })().catch((error) => {
      ocrWorkerPromise = null;
      throw error;
    });
  }
  return ocrWorkerPromise;
}

async function terminateOcrWorker() {
  const promise = ocrWorkerPromise;
  ocrWorkerPromise = null;
  if (!promise) return;
  try {
    const worker = await promise;
    await worker.terminate();
  } catch {
    // 初始化失败时没有可终止的 worker
  }
}

function setOcrProgress(message, progress) {
  els.ocrStatus.textContent = message;
  els.ocrProgressBar.style.width = `${Math.max(0, Math.min(100, Math.round(progress * 100)))}%`;
}

function updateOcrProgress(message) {
  const status = message?.status || '';
  const progress = typeof message?.progress === 'number' ? message.progress : 0;
  const stages = [
    { match: 'loading tesseract core', label: '加载识别引擎…', start: 0.02, end: 0.2 },
    { match: 'initializing tesseract', label: '初始化引擎…', start: 0.2, end: 0.25 },
    { match: 'loading language traineddata', label: '下载中文识别模型…', start: 0.25, end: 0.6 },
    { match: 'initializing api', label: '准备识别…', start: 0.6, end: 0.68 },
    { match: 'recognizing text', label: '正在识别文字…', start: 0.68, end: 1 },
  ];
  const stage = stages.find((item) => status.includes(item.match));
  if (!stage) {
    setOcrProgress(status || '处理中…', progress);
    return;
  }
  setOcrProgress(stage.label, stage.start + progress * (stage.end - stage.start));
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片无法读取'));
    };
    image.src = url;
  });
}

async function prepareImageForOcr(file) {
  const image = await loadImageFile(file);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height) throw new Error('图片尺寸无效');
  const maxSide = 2400;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, targetWidth, targetHeight);

  const imageData = context.getImageData(0, 0, targetWidth, targetHeight);
  const pixels = imageData.data;
  let total = 0;
  let samples = 0;
  for (let i = 0; i < pixels.length; i += 4 * 31) {
    total += pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
    samples += 1;
  }
  const invert = samples > 0 && total / samples < 110;
  for (let i = 0; i < pixels.length; i += 4) {
    const gray = Math.round(pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114);
    const value = invert ? 255 - gray : gray;
    pixels[i] = value;
    pixels[i + 1] = value;
    pixels[i + 2] = value;
  }
  context.putImageData(imageData, 0, 0);
  return canvas;
}

function clearOcrPreview() {
  if (ocrPreviewUrl) {
    URL.revokeObjectURL(ocrPreviewUrl);
    ocrPreviewUrl = null;
  }
  els.ocrPreview.removeAttribute('src');
  els.ocrPreviewWrap.hidden = true;
}

function showOcrMessage(message) {
  els.ocrProgressWrap.hidden = false;
  els.ocrProgressBar.style.width = '0%';
  els.ocrStatus.textContent = message;
  els.ocrNote.textContent = '你可以重新选择图片，或点“取消”后手动输入。';
  els.ocrPick.disabled = false;
  els.ocrPick.textContent = '重新选择';
}

function openOcrDialog() {
  ocrJobId += 1;
  ocrBusy = false;
  ocrProgressHandler = null;
  clearOcrPreview();
  els.ocrProgressWrap.hidden = true;
  els.ocrProgressBar.style.width = '0%';
  els.ocrStatus.textContent = '准备识别…';
  els.ocrNote.textContent = '首次识别需要联网下载中文识别模型，可能需要几秒钟。';
  els.ocrPick.disabled = false;
  els.ocrPick.textContent = '选择图片';
  els.ocrDialog.showModal();
  loadTesseractScript().catch(() => {
    // 真正开始识别时再向用户显示错误
  });
}

function onOcrDialogClosed() {
  ocrJobId += 1;
  ocrProgressHandler = null;
  clearOcrPreview();
  if (ocrBusy) {
    ocrBusy = false;
    terminateOcrWorker();
  }
}

function friendlyOcrError(error) {
  const message = String(error?.message || error || '未知错误');
  if (/fetch|network|failed|load|加载|超时|timeout/i.test(message)) {
    return '需要联网下载识别模型，请检查网络后重试';
  }
  if (/permission|denied/i.test(message)) return '无法读取这张图片';
  return message.slice(0, 60);
}

async function runOcr(file) {
  if (!els.ocrDialog.open) openOcrDialog();
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showOcrMessage('请选择图片文件');
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    showOcrMessage('图片太大（超过 20MB），请换一张');
    return;
  }

  const jobId = ++ocrJobId;
  ocrBusy = true;
  ocrProgressHandler = updateOcrProgress;
  els.ocrPick.disabled = true;
  els.ocrPick.textContent = '识别中…';
  els.ocrProgressWrap.hidden = false;
  els.ocrProgressBar.style.width = '0%';
  els.ocrStatus.textContent = '准备识别…';
  els.ocrNote.textContent = '正在处理图片，请稍候…';
  clearOcrPreview();
  ocrPreviewUrl = URL.createObjectURL(file);
  els.ocrPreview.src = ocrPreviewUrl;
  els.ocrPreviewWrap.hidden = false;

  try {
    const canvas = await prepareImageForOcr(file);
    if (jobId !== ocrJobId) return;
    const worker = await getOcrWorker();
    if (jobId !== ocrJobId) return;
    const result = await worker.recognize(canvas);
    if (jobId !== ocrJobId) return;
    const rawText = result?.data?.text || '';
    window.__lastOcrText = rawText;
    const parsed = parseBillText(rawText, new Date());
    if (!parsed.ok) {
      showOcrMessage('没有识别到金额，请换一张更清晰的账单截图');
      return;
    }
    ocrBusy = false;
    closeDialog(els.ocrDialog);
    applyBillToForm(parsed);
  } catch (error) {
    console.error('识图识别失败：', error);
    if (jobId !== ocrJobId) return;
    showOcrMessage(`识别失败：${friendlyOcrError(error)}`);
  } finally {
    if (jobId === ocrJobId) {
      ocrBusy = false;
      els.ocrPick.disabled = false;
      els.ocrPick.textContent = '重新选择';
    }
  }
}

function applyBillToForm(parsed) {
  setType(parsed.type);
  ui.special = false;
  renderSpecialToggle();
  ui.category = getCategory(parsed.type, parsed.category) ? parsed.category : 'other';
  renderChips();
  els.amountInput.value = formatAmountInput(parsed.amountCents);
  els.dateInput.value = parsed.date;
  els.noteInput.value = parsed.note || '';
  setPage('record');
  showToast(`已识别 ${formatMoney(parsed.amountCents)}，请确认后点“记一笔”`);
}

function openTextDialog() {
  els.textInput.value = '';
  els.textHint.textContent = '';
  els.textDialog.showModal();
  setTimeout(() => els.textInput.focus(), 50);
}

function handleParseText() {
  const raw = els.textInput.value.trim();
  if (!raw) {
    els.textHint.textContent = '请先粘贴一段账单或支付通知文字。';
    return;
  }
  const parsed = parseBillText(raw, new Date());
  if (!parsed.ok) {
    els.textHint.textContent = '没有识别到金额，请检查文字中是否有类似“¥25.50”的金额。';
    return;
  }
  closeDialog(els.textDialog);
  applyBillToForm(parsed);
}

function bindEvents() {
  for (const button of els.segBtns) {
    button.addEventListener('click', () => setType(button.dataset.type));
  }
  for (const button of els.navBtns) {
    button.addEventListener('click', () => setPage(button.dataset.target));
  }

  els.saveBtn.addEventListener('click', handleSaveTransaction);
  els.budgetSaveBtn.addEventListener('click', handleSaveBudget);
  els.assetSaveBtn.addEventListener('click', handleSaveAssets);
  els.goldSaveBtn.addEventListener('click', handleSaveGold);
  els.goldPriceRefresh.addEventListener('click', () => refreshGoldPrice({ force: true }));
  els.specialToggle.addEventListener('click', () => {
    if (ui.type !== 'expense') return;
    ui.special = !ui.special;
    renderSpecialToggle();
  });

  els.amountInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') handleSaveTransaction();
  });
  els.noteInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') handleSaveTransaction();
  });
  els.budgetInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') handleSaveBudget();
  });
  els.assetInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') handleSaveAssets();
  });
  els.goldInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') handleSaveGold();
  });

  els.transactionList.addEventListener('click', handleTransactionListClick);
  els.historyList.addEventListener('click', (event) => {
    const monthButton = event.target.closest('button[data-history-month]');
    if (monthButton) {
      const month = monthButton.dataset.historyMonth;
      ui.historyOpenMonth = ui.historyOpenMonth === month ? null : month;
      renderHistory();
      return;
    }
    handleTransactionListClick(event);
  });

  els.confirmCancel.addEventListener('click', () => {
    confirmAction = null;
    closeDialog(els.confirmDialog);
  });
  els.confirmOk.addEventListener('click', () => {
    const action = confirmAction;
    confirmAction = null;
    closeDialog(els.confirmDialog);
    action?.();
  });
  els.confirmDialog.addEventListener('close', () => {
    confirmAction = null;
  });
  els.confirmDialog.addEventListener('click', (event) => {
    if (event.target === els.confirmDialog) {
      confirmAction = null;
      closeDialog(els.confirmDialog);
    }
  });

  els.dataBtn.addEventListener('click', openDataDialog);
  els.dataClose.addEventListener('click', () => closeDialog(els.dataDialog));
  els.snapshotList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-restore-id]');
    if (!button) return;
    const snapshot = snapshotCache.get(button.dataset.restoreId);
    if (snapshot) handleRestoreSnapshot(snapshot);
  });
  els.dataDialog.addEventListener('click', (event) => {
    if (event.target === els.dataDialog) closeDialog(els.dataDialog);
  });
  els.exportJsonBtn.addEventListener('click', exportJsonBackup);
  els.exportCsvBtn.addEventListener('click', exportCsvFile);
  els.importBtn.addEventListener('click', () => els.importInput.click());
  els.clearBtn.addEventListener('click', handleClearAll);
  els.importInput.addEventListener('change', async () => {
    const file = els.importInput.files?.[0];
    els.importInput.value = '';
    await handleImportFile(file);
  });

  els.ocrBtn.addEventListener('click', openOcrDialog);
  els.ocrPick.addEventListener('click', () => {
    if (!els.ocrPick.disabled) els.imageInput.click();
  });
  els.ocrCancel.addEventListener('click', () => closeDialog(els.ocrDialog));
  els.ocrDialog.addEventListener('close', onOcrDialogClosed);
  els.ocrDialog.addEventListener('click', (event) => {
    if (event.target === els.ocrDialog) closeDialog(els.ocrDialog);
  });
  els.imageInput.addEventListener('change', async () => {
    const file = els.imageInput.files?.[0];
    els.imageInput.value = '';
    if (!file) return;
    await runOcr(file);
  });

  els.textBtn.addEventListener('click', openTextDialog);
  els.textCancel.addEventListener('click', () => closeDialog(els.textDialog));
  els.textParse.addEventListener('click', handleParseText);
  els.textDialog.addEventListener('click', (event) => {
    if (event.target === els.textDialog) closeDialog(els.textDialog);
  });
  els.textInput.addEventListener('input', () => {
    if (els.textHint.textContent) els.textHint.textContent = '';
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (params.get('nosw') === '1') return;
  const secure = location.protocol === 'https:'
    || location.hostname === 'localhost'
    || location.hostname === '127.0.0.1';
  if (!secure) return;
  const register = () => {
    navigator.serviceWorker.register('./sw.js').catch((error) => {
      console.warn('Service Worker 注册失败：', error);
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);
}

function init() {
  els.dateInput.value = toDateKey();
  setType('expense');
  renderAll();
  bindEvents();
  registerServiceWorker();

  setInterval(() => {
    if (ui.page === 'gold' && !document.hidden) refreshGoldPrice();
  }, GOLD_PRICE_REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && ui.page === 'gold') refreshGoldPrice();
  });
}

init();
