// 小账本 —— 纯逻辑层（可在浏览器和 Node 中共用）
// 所有金额都以「分」为单位的整数保存，避免浮点误差。

export const STORAGE_KEY = 'pocket-ledger:v1';
export const DATA_VERSION = 2;
export const MAX_AMOUNT_CENTS = 999_999_999_999; // 约 99.99 亿元
export const MAX_GOLD_MILLIGRAMS = 1_000_000_000; // 1,000,000 克

export const CATEGORIES = {
  expense: [
    { id: 'food', label: '餐饮', emoji: '🍜' },
    { id: 'transport', label: '交通', emoji: '🚇' },
    { id: 'shopping', label: '购物', emoji: '🛍️' },
    { id: 'home', label: '居住', emoji: '🏠' },
    { id: 'entertainment', label: '娱乐', emoji: '🎮' },
    { id: 'medical', label: '医疗', emoji: '💊' },
    { id: 'study', label: '学习', emoji: '📚' },
    { id: 'communication', label: '通讯', emoji: '📱' },
    { id: 'social', label: '人情', emoji: '🎁' },
    { id: 'other', label: '其他', emoji: '🧾' },
  ],
  income: [
    { id: 'salary', label: '工资', emoji: '💼' },
    { id: 'bonus', label: '奖金', emoji: '🎁' },
    { id: 'parttime', label: '兼职', emoji: '💻' },
    { id: 'investment', label: '理财', emoji: '📈' },
    { id: 'gift', label: '红包', emoji: '🧧' },
    { id: 'refund', label: '退款', emoji: '💸' },
    { id: 'other', label: '其他', emoji: '💰' },
  ],
};

const MAX_NOTE_LENGTH = 60;

export function createInitialState(now = new Date()) {
  const iso = now.toISOString();
  return {
    version: DATA_VERSION,
    transactions: [],
    budgets: {},
    assets: { totalCents: 0, updatedAt: null },
    gold: { milligrams: 0, updatedAt: null },
    createdAt: iso,
    updatedAt: iso,
  };
}

export function createId(prefix = 'tx') {
  try {
    if (globalThis.crypto?.randomUUID) return `${prefix}_${globalThis.crypto.randomUUID()}`;
  } catch {
    // 非安全上下文下没有 randomUUID，继续走降级方案
  }
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

export function getCategory(type, id) {
  const list = CATEGORIES[type] || [];
  return list.find((item) => item.id === id) || null;
}

export function getCategoryLabel(type, id) {
  return getCategory(type, id)?.label || '其他';
}

function normalizeCurrencyText(text) {
  return String(text)
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.')
    .replace(/，/g, ',')
    .replace(/[¥￥元]/g, '')
    .trim();
}

function parseUnsignedCents(text) {
  // 接受 123456 或 1,234,567 两种写法，拒绝 1,23 这类错误的千分位。
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return null;
  const plain = text.replace(/,/g, '');
  const [yuanPart, fenPart = ''] = plain.split('.');
  const cents = Number(yuanPart) * 100 + Number((fenPart + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents > MAX_AMOUNT_CENTS) return null;
  return cents;
}

/** 把用户输入的金额（元）转成整数分；非法输入返回 null。只接受正数。 */
export function parseAmountToCents(input) {
  if (input == null) return null;
  const text = normalizeCurrencyText(input);
  const cents = parseUnsignedCents(text);
  return cents && cents > 0 ? cents : null;
}

/** 允许正负号的金额解析，用于“总资产”。 */
export function parseSignedAmountToCents(input) {
  if (input == null) return null;
  const text = normalizeCurrencyText(input);
  const negative = text.startsWith('-');
  const body = negative ? text.slice(1).trim() : text;
  const cents = parseUnsignedCents(body);
  if (cents == null) return null;
  return negative ? -cents : cents;
}

export function formatMoney(cents, options = {}) {
  const { symbol = '¥', showPlus = false, placeholder = '--' } = options;
  if (cents == null || !Number.isFinite(cents)) return placeholder;
  const value = Math.round(cents);
  const sign = value < 0 ? '-' : showPlus && value > 0 ? '+' : '';
  const absolute = Math.abs(value);
  const yuan = Math.floor(absolute / 100);
  const fen = String(absolute % 100).padStart(2, '0');
  return `${sign}${symbol}${yuan.toLocaleString('en-US')}.${fen}`;
}

/** 解析黄金存量（克）为毫克整数；允许 0，最多 3 位小数。 */
export function parseGoldGramsToMilligrams(input) {
  if (input == null) return null;
  let text = String(input)
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.')
    .replace(/，/g, ',')
    .replace(/[克gG]/g, '')
    .replace(/\s+/g, '')
    .trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,3})?$/.test(text)) return null;
  text = text.replace(/,/g, '');
  const [wholePart, fractionPart = ''] = text.split('.');
  const milligrams = Number(wholePart) * 1000 + Number((fractionPart + '000').slice(0, 3));
  if (!Number.isSafeInteger(milligrams) || milligrams < 0 || milligrams > MAX_GOLD_MILLIGRAMS) {
    return null;
  }
  return milligrams;
}

/** 把毫克格式化为克（最多 3 位小数，去掉多余的 0）。 */
export function formatGoldGrams(milligrams, options = {}) {
  const { unit = false, placeholder = '--' } = options;
  if (milligrams == null || !Number.isFinite(milligrams)) return placeholder;
  const value = Math.max(0, Math.round(milligrams));
  const whole = Math.floor(value / 1000);
  const fraction = String(value % 1000).padStart(3, '0').replace(/0+$/, '');
  const text = fraction ? `${whole.toLocaleString('en-US')}.${fraction}` : whole.toLocaleString('en-US');
  return unit ? `${text} 克` : text;
}

export function formatGoldInput(milligrams) {
  if (milligrams == null || !Number.isFinite(milligrams)) return '';
  return formatGoldGrams(milligrams);
}

/** 解析东方财富返回的上海黄金交易所 Au99.99 行情（fltt=2，人民币/克）。 */
export function parseSgeGoldQuote(payload) {
  const data = payload?.data;
  if (!data) return null;
  const pricePerGram = Number(data.f43);
  if (!Number.isFinite(pricePerGram) || pricePerGram <= 0) return null;
  const changePerGram = Number(data.f169);
  const changePercent = Number(data.f170);
  const prevClose = Number(data.f60);
  const timestamp = Number(data.f86);
  return {
    pricePerGram,
    changePerGram: Number.isFinite(changePerGram) ? changePerGram : null,
    changePercent: Number.isFinite(changePercent) ? changePercent : null,
    prevClose: Number.isFinite(prevClose) ? prevClose : null,
    updatedAt: Number.isFinite(timestamp) && timestamp > 0
      ? new Date(timestamp * 1000).toISOString()
      : null,
  };
}

/** 黄金参考市值：克数 × 人民币/克，返回分。 */
export function goldHoldingsValueCents(milligrams, cnyPerGram) {
  if (!Number.isInteger(milligrams) || milligrams < 0) return 0;
  const price = Number(cnyPerGram);
  if (!Number.isFinite(price) || price <= 0) return 0;
  return Math.round((milligrams / 1000) * price * 100);
}

export function setGoldHoldings(state, milligrams, now = new Date()) {
  if (!Number.isInteger(milligrams) || milligrams < 0 || milligrams > MAX_GOLD_MILLIGRAMS) {
    throw new Error('黄金存量不正确');
  }
  const iso = now.toISOString();
  return {
    ...state,
    gold: { milligrams, updatedAt: iso },
    updatedAt: iso,
  };
}

/** 不带货币符号和千分位的金额，用于回填输入框。 */
export function formatAmountInput(cents) {
  if (cents == null || !Number.isFinite(cents)) return '';
  const value = Math.round(cents);
  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

export function toDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (y < 1900 || y > 2200) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function isValidMonthKey(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function monthKeyOf(dateOrKey) {
  if (typeof dateOrKey === 'string' && isValidDateKey(dateOrKey.slice(0, 10))) {
    return dateOrKey.slice(0, 7);
  }
  if (dateOrKey instanceof Date && !Number.isNaN(dateOrKey.getTime())) {
    return toDateKey(dateOrKey).slice(0, 7);
  }
  return toDateKey(new Date()).slice(0, 7);
}

export function currentMonthKey(now = new Date()) {
  return toDateKey(now).slice(0, 7);
}

export function monthLabel(monthKey) {
  if (!isValidMonthKey(monthKey)) return monthKey || '';
  const [y, m] = monthKey.split('-').map(Number);
  return `${y}年${m}月`;
}

export function monthBounds(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return { start: `${monthKey}-01`, end: `${monthKey}-${String(lastDay).padStart(2, '0')}`, lastDay };
}

export function getMonthSummary(state, monthKey) {
  let expenseCents = 0;
  let budgetExpenseCents = 0;
  let specialExpenseCents = 0;
  let incomeCents = 0;
  let count = 0;
  for (const tx of state.transactions) {
    if (tx.date.slice(0, 7) !== monthKey) continue;
    count += 1;
    if (tx.type === 'income') {
      incomeCents += tx.amountCents;
    } else {
      expenseCents += tx.amountCents;
      if (tx.special) specialExpenseCents += tx.amountCents;
      else budgetExpenseCents += tx.amountCents;
    }
  }
  return {
    expenseCents,
    budgetExpenseCents,
    specialExpenseCents,
    incomeCents,
    netCents: incomeCents - expenseCents,
    count,
  };
}

export function getBudgetStatus(state, monthKey) {
  const rawBudget = Number(state.budgets?.[monthKey]);
  const hasBudget = Number.isInteger(rawBudget) && rawBudget > 0;
  const summary = getMonthSummary(state, monthKey);
  const budgetCents = hasBudget ? rawBudget : 0;
  const spentCents = summary.budgetExpenseCents;
  const remainingCents = hasBudget ? budgetCents - spentCents : null;
  const percentUsed = hasBudget && budgetCents > 0 ? (spentCents / budgetCents) * 100 : 0;
  return {
    hasBudget,
    budgetCents,
    spentCents,
    specialExpenseCents: summary.specialExpenseCents,
    remainingCents,
    percentUsed,
    overBudget: hasBudget && remainingCents < 0,
  };
}

export function getOverallTotals(state) {
  let incomeCents = 0;
  let expenseCents = 0;
  for (const tx of state.transactions) {
    if (tx.type === 'income') incomeCents += tx.amountCents;
    else expenseCents += tx.amountCents;
  }
  return { incomeCents, expenseCents, count: state.transactions.length };
}

export function sortTransactionsForDisplay(transactions) {
  return [...transactions].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

function assertTransactionShape(tx) {
  if (!tx || (tx.type !== 'income' && tx.type !== 'expense')) throw new Error('收支类型不正确');
  if (!Number.isInteger(tx.amountCents) || tx.amountCents <= 0 || tx.amountCents > MAX_AMOUNT_CENTS) {
    throw new Error('金额不正确');
  }
  if (!isValidDateKey(tx.date)) throw new Error('日期不正确');
  if (!getCategory(tx.type, tx.category)) throw new Error('分类不正确');
  return tx;
}

function assetDelta(transaction) {
  return transaction.type === 'income' ? transaction.amountCents : -transaction.amountCents;
}

export function addTransaction(state, input, now = new Date()) {
  const tx = assertTransactionShape({
    id: input.id || createId(),
    type: input.type,
    amountCents: input.amountCents,
    category: input.category,
    date: input.date,
    note: String(input.note ?? '').trim().slice(0, MAX_NOTE_LENGTH),
    special: input.type === 'expense' && input.special === true,
    createdAt: input.createdAt || now.toISOString(),
  });
  const iso = now.toISOString();
  return {
    ...state,
    transactions: [...state.transactions, tx],
    assets: {
      ...state.assets,
      totalCents: (state.assets?.totalCents || 0) + assetDelta(tx),
      updatedAt: iso,
    },
    updatedAt: iso,
  };
}

export function removeTransaction(state, id, now = new Date()) {
  const target = state.transactions.find((tx) => tx.id === id);
  if (!target) return state;
  const iso = now.toISOString();
  return {
    ...state,
    transactions: state.transactions.filter((tx) => tx.id !== id),
    assets: {
      ...state.assets,
      totalCents: (state.assets?.totalCents || 0) - assetDelta(target),
      updatedAt: iso,
    },
    updatedAt: iso,
  };
}

export function updateTransaction(state, id, patch, now = new Date()) {
  const index = state.transactions.findIndex((tx) => tx.id === id);
  if (index < 0) return state;
  const old = state.transactions[index];
  const nextType = patch.type ?? old.type;
  const next = assertTransactionShape({
    ...old,
    ...patch,
    id: old.id,
    createdAt: old.createdAt,
    note: patch.note != null ? String(patch.note).trim().slice(0, MAX_NOTE_LENGTH) : old.note,
    special: nextType === 'expense' && (patch.special ?? old.special) === true,
  });
  const iso = now.toISOString();
  const transactions = [...state.transactions];
  transactions[index] = next;
  return {
    ...state,
    transactions,
    assets: {
      ...state.assets,
      totalCents: (state.assets?.totalCents || 0) - assetDelta(old) + assetDelta(next),
      updatedAt: iso,
    },
    updatedAt: iso,
  };
}

export function setBudget(state, monthKey, amountCents, now = new Date()) {
  if (!isValidMonthKey(monthKey)) throw new Error('月份不正确');
  if (!Number.isInteger(amountCents) || amountCents < 0 || amountCents > MAX_AMOUNT_CENTS) {
    throw new Error('预算金额不正确');
  }
  const budgets = { ...state.budgets };
  if (amountCents === 0) delete budgets[monthKey];
  else budgets[monthKey] = amountCents;
  return { ...state, budgets, updatedAt: now.toISOString() };
}

export function setTotalAssets(state, totalCents, now = new Date()) {
  if (!Number.isInteger(totalCents) || Math.abs(totalCents) > MAX_AMOUNT_CENTS) {
    throw new Error('资产金额不正确');
  }
  const iso = now.toISOString();
  return {
    ...state,
    assets: { ...state.assets, totalCents, updatedAt: iso },
    updatedAt: iso,
  };
}

function normalizeTransaction(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.type !== 'income' && raw.type !== 'expense') return null;
  const amountCents = Number(raw.amountCents);
  if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > MAX_AMOUNT_CENTS) return null;
  if (!isValidDateKey(raw.date)) return null;
  const category = getCategory(raw.type, raw.category) ? raw.category : 'other';
  const note = typeof raw.note === 'string' ? raw.note.slice(0, MAX_NOTE_LENGTH) : '';
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 80) : createId(),
    type: raw.type,
    amountCents,
    category,
    date: raw.date,
    note,
    special: raw.type === 'expense' && raw.special === true,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  };
}

/** 校验并修复导入/读取到的数据；不可修复的部分会被丢弃。 */
export function normalizeState(raw) {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;

  const transactions = [];
  const seenIds = new Set();
  if (Array.isArray(raw.transactions)) {
    for (const item of raw.transactions) {
      const tx = normalizeTransaction(item);
      if (!tx) continue;
      while (seenIds.has(tx.id)) tx.id = createId();
      seenIds.add(tx.id);
      transactions.push(tx);
    }
  }

  const budgets = {};
  if (raw.budgets && typeof raw.budgets === 'object') {
    for (const [month, value] of Object.entries(raw.budgets)) {
      if (!isValidMonthKey(month)) continue;
      if (Number.isInteger(value) && value > 0 && value <= MAX_AMOUNT_CENTS) budgets[month] = value;
    }
  }

  let totalCents = 0;
  if (raw.assets && Number.isInteger(raw.assets.totalCents) && Math.abs(raw.assets.totalCents) <= MAX_AMOUNT_CENTS) {
    totalCents = raw.assets.totalCents;
  }

  let goldMilligrams = 0;
  if (raw.gold && Number.isInteger(raw.gold.milligrams)
    && raw.gold.milligrams >= 0 && raw.gold.milligrams <= MAX_GOLD_MILLIGRAMS) {
    goldMilligrams = raw.gold.milligrams;
  }

  return {
    version: DATA_VERSION,
    transactions,
    budgets,
    assets: {
      totalCents,
      updatedAt: typeof raw.assets?.updatedAt === 'string' ? raw.assets.updatedAt : null,
    },
    gold: {
      milligrams: goldMilligrams,
      updatedAt: typeof raw.gold?.updatedAt === 'string' ? raw.gold.updatedAt : null,
    },
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : base.createdAt,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt,
  };
}

// ===== 从账单文字/截图识别里提取记账信息 =====

const BILL_INCOME_HINTS = [
  '收款成功', '已收款', '已到账', '到账', '收入', '已入账', '收到转账', '收钱到账',
  '退款', '已退款', '转入', '工资', '奖金', '收益', '分红', '利息',
];
const BILL_EXPENSE_HINTS = [
  '支付成功', '付款成功', '已付款', '已支付', '支出', '消费', '扣款', '转出',
];

const BILL_AMOUNT_LABEL_GROUPS = [
  { kind: 'expense', labels: ['实付金额', '实际支付', '实付款', '实付'] },
  { kind: 'income', labels: ['收款金额', '收入金额', '到账金额'] },
  { kind: 'expense', labels: ['支出金额', '消费金额'] },
  { kind: 'expense', labels: ['付款金额', '支付金额', '交易金额', '订单金额'] },
  { kind: null, labels: ['合计', '总计', '总价', '总额'] },
  { kind: null, labels: ['小计'] },
  { kind: null, labels: ['金额'] },
];

const BILL_CATEGORY_KEYWORDS = {
  expense: {
    food: ['美团外卖', '饿了么', '外卖', '食堂', '餐厅', '早餐', '午餐', '晚餐', '火锅', '咖啡', '奶茶', '小吃', '饭', '餐', '水果', '饮品'],
    transport: ['美团单车', '哈啰单车', '青桔单车', '共享单车', '地铁', '公交', '打车', '滴滴', '出租车', '高铁', '火车', '机票', '加油', '停车', '出行'],
    shopping: ['淘宝', '京东', '拼多多', '网购', '购物', '商场', '超市', '便利店', '衣服', '鞋', '包'],
    home: ['房租', '物业', '水费', '电费', '燃气', '宽带', '家具', '家居'],
    entertainment: ['电影', '游戏', 'KTV', '会员', '视频', '音乐', '门票', '旅游', '演出'],
    medical: ['医院', '挂号', '体检', '门诊', '医疗', '药'],
    study: ['课程', '学习', '培训', '考试', '学费', '讲座', '书'],
    communication: ['话费', '流量', '手机费', '通讯'],
    social: ['红包', '礼物', '份子', '请客', '人情'],
  },
  income: {
    salary: ['工资', '薪资', '月薪', '发薪'],
    bonus: ['年终奖', '奖金', '绩效'],
    parttime: ['兼职', '外快', '稿费', '副业'],
    investment: ['利息', '理财', '分红', '收益', '基金', '股票', '红利'],
    gift: ['红包', '礼金', '赠与'],
    refund: ['退款', '退回', '返现'],
  },
};

const BILL_NOTE_LABELS_EXPENSE = [
  '商品说明', '商品名称', '商户名称', '收款方', '交易对象', '对方', '商户', '商家', '备注', '付款方',
];
const BILL_NOTE_LABELS_INCOME = [
  '商品说明', '商品名称', '付款方', '交易对象', '对方', '商户', '商家', '备注', '收款方',
];

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function normalizeBillText(input) {
  let text = String(input ?? '')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.')
    .replace(/，/g, ',')
    .replace(/￥/g, '¥')
    .replace(/\u3000/g, ' ')
    .replace(/\r\n?/g, '\n');
  text = text
    .replace(/¥[ \t]+/g, '¥')
    .replace(/(\d)[ \t]*\.[ \t]*(\d)/g, '$1.$2')
    .replace(/(\d)[ \t]*,[ \t]*(\d)/g, '$1,$2')
    // OCR 常把中文拆成“收 款 金 额”，合并同一行里的中文字符和数字
    .replace(/([\u3400-\u4dbf\u4e00-\u9fff])[ \t]+(?=[\u3400-\u4dbf\u4e00-\u9fff])/g, '$1')
    .replace(/([\u3400-\u4dbf\u4e00-\u9fff])[ \t]+(?=\d)/g, '$1')
    .replace(/(\d)[ \t]+(?=[\u3400-\u4dbf\u4e00-\u9fff])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return text;
}

function detectBillTypeHints(text) {
  let income = 0;
  let expense = 0;
  for (const hint of BILL_INCOME_HINTS) {
    if (text.includes(hint)) income += hint.length >= 4 ? 2 : 1;
  }
  for (const hint of BILL_EXPENSE_HINTS) {
    if (text.includes(hint)) expense += hint.length >= 4 ? 2 : 1;
  }
  return { income, expense };
}

function extractFirstAmount(text, regex, group = 1) {
  for (const match of text.matchAll(regex)) {
    const cents = parseAmountToCents(match[group]);
    if (cents) return cents;
  }
  return null;
}

function extractBillAmount(text) {
  const amountToken = String.raw`(?:-[ \t]*)?(?:¥[ \t]*)?(\d[\d,]*(?:\.\d{1,2})?)`;

  for (const group of BILL_AMOUNT_LABEL_GROUPS) {
    const labels = [...group.labels]
      .sort((a, b) => b.length - a.length)
      .map(escapeRegExp)
      .join('|');
    const sameLine = new RegExp(`(?:${labels})[^\\d\\n]{0,16}?${amountToken}`);
    const nextLine = new RegExp(`(?:${labels})[^\\d\\n]{0,8}?\\n[ \\t]*${amountToken}`);

    for (const regex of [sameLine, nextLine]) {
      const match = regex.exec(text);
      const cents = match ? parseAmountToCents(match[1]) : null;
      if (cents) return { amountCents: cents, kindHint: group.kind };
    }
  }

  const fallbackPatterns = [
    { regex: /(?:¥|CNY|RMB)[ \t]*-?[ \t]*(\d[\d,]*(?:\.\d{1,2})?)/g, group: 1 },
    { regex: /(\d[\d,]*(?:\.\d{1,2})?)[ \t]*元/g, group: 1 },
    {
      regex: /(^|[^\d.,/:-])((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})(?=$|[^\d.,/:-])/g,
      group: 2,
    },
  ];
  for (const { regex, group } of fallbackPatterns) {
    const cents = extractFirstAmount(text, regex, group);
    if (cents) return { amountCents: cents, kindHint: null };
  }
  return { amountCents: null, kindHint: null };
}

function extractBillDate(text, today) {
  const base = today instanceof Date && !Number.isNaN(today.getTime()) ? today : new Date();
  const full = text.match(/(20\d{2})[ \t]*[-/.年][ \t]*(\d{1,2})[ \t]*[-/.月][ \t]*(\d{1,2})[ \t]*日?/);
  if (full) {
    const key = `${full[1]}-${pad2(Number(full[2]))}-${pad2(Number(full[3]))}`;
    if (isValidDateKey(key)) return key;
  }
  const monthDay = text.match(/(\d{1,2})[ \t]*月[ \t]*(\d{1,2})[ \t]*日/);
  if (monthDay) {
    const month = Number(monthDay[1]);
    const day = Number(monthDay[2]);
    let year = base.getFullYear();
    let key = `${year}-${pad2(month)}-${pad2(day)}`;
    if (isValidDateKey(key)) {
      const candidate = new Date(year, month - 1, day);
      const startOfToday = new Date(year, base.getMonth(), base.getDate());
      if (candidate.getTime() - startOfToday.getTime() > 24 * 60 * 60 * 1000) {
        const previous = `${year - 1}-${pad2(month)}-${pad2(day)}`;
        if (isValidDateKey(previous)) return previous;
      }
      return key;
    }
  }
  if (text.includes('今天')) return toDateKey(base);
  if (text.includes('昨天')) {
    return toDateKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() - 1));
  }
  return toDateKey(base);
}

function extractBillNote(text, type) {
  const labels = type === 'income' ? BILL_NOTE_LABELS_INCOME : BILL_NOTE_LABELS_EXPENSE;
  for (const label of labels) {
    const regex = new RegExp(
      `${escapeRegExp(label)}[ \\t]*[:：]?[ \\t]*(?:\\n[ \\t]*)?([^\\n]{1,40})`,
    );
    const match = regex.exec(text);
    if (!match) continue;
    let note = match[1].split(/[|｜]/)[0].trim();
    note = note.replace(
      /[，, ]*(?:订单号|交易号|流水号|支付方式|付款方式|时间|日期)[：:].*$/,
      '',
    ).trim();
    note = note.slice(0, 24);
    if (note.length < 2 || /^\d+$/.test(note) || /[：:]/.test(note)) continue;
    if (labels.includes(note)) continue;
    return note;
  }
  return '';
}

function guessBillCategory(text, type) {
  const groups = BILL_CATEGORY_KEYWORDS[type] || BILL_CATEGORY_KEYWORDS.expense;
  let best = 'other';
  let bestLength = 0;
  for (const [category, keywords] of Object.entries(groups)) {
    for (const keyword of keywords) {
      if (keyword.length > bestLength && text.includes(keyword)) {
        best = category;
        bestLength = keyword.length;
      }
    }
  }
  return best;
}

/**
 * 从 OCR 文字、支付通知或账单文本中提取一笔收支。
 * 返回 ok/amountCents/type/category/date/note；金额识别不到时 ok 为 false。
 */
export function parseBillText(input, today = new Date()) {
  const text = normalizeBillText(input);
  const amountInfo = extractBillAmount(text);
  const hints = detectBillTypeHints(text);

  let type;
  if (hints.income > hints.expense) type = 'income';
  else if (hints.expense > hints.income) type = 'expense';
  else if (amountInfo.kindHint) type = amountInfo.kindHint;
  else type = 'expense';

  const category = guessBillCategory(text, type);
  const date = extractBillDate(text, today);
  const note = extractBillNote(text, type);
  return {
    ok: amountInfo.amountCents != null,
    amountCents: amountInfo.amountCents,
    type,
    category,
    date,
    note,
  };
}
