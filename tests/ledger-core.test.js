import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addTransaction,
  createInitialState,
  currentMonthKey,
  formatAmountInput,
  formatGoldGrams,
  formatGoldInput,
  formatMoney,
  goldHoldingsValueCents,
  getBudgetStatus,
  getMonthSummary,
  getOverallTotals,
  isValidDateKey,
  monthBounds,
  monthKeyOf,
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
  updateTransaction,
} from '../ledger-core.js';

test('金额解析：支持小数、千分位、货币符号和全角数字', () => {
  assert.equal(parseAmountToCents('35'), 3500);
  assert.equal(parseAmountToCents('35.5'), 3550);
  assert.equal(parseAmountToCents('1,234.56'), 123456);
  assert.equal(parseAmountToCents('¥35元'), 3500);
  assert.equal(parseAmountToCents('￥ 12.30'), 1230);
  assert.equal(parseAmountToCents('１２.３'), 1230);
  assert.equal(parseAmountToCents('0.01'), 1);
});

test('金额解析：拒绝非法输入', () => {
  for (const bad of ['', '0', '-5', '1.234', 'abc', '1e3', '1,23', null, undefined, '999999999999999999']) {
    assert.equal(parseAmountToCents(bad), null, `应该拒绝: ${bad}`);
  }
});

test('带符号金额：用于总资产', () => {
  assert.equal(parseSignedAmountToCents('-12.3'), -1230);
  assert.equal(parseSignedAmountToCents('0'), 0);
  assert.equal(parseSignedAmountToCents('12800.50'), 1280050);
  assert.equal(parseSignedAmountToCents('+5'), null);
  assert.equal(parseSignedAmountToCents('abc'), null);
});

test('金额格式化', () => {
  assert.equal(formatMoney(123456), '¥1,234.56');
  assert.equal(formatMoney(-500), '-¥5.00');
  assert.equal(formatMoney(0), '¥0.00');
  assert.equal(formatMoney(500, { showPlus: true }), '+¥5.00');
  assert.equal(formatMoney(null), '--');
  assert.equal(formatAmountInput(123456), '1234.56');
  assert.equal(formatAmountInput(-500), '-5.00');
  assert.equal(formatAmountInput(null), '');
});

test('黄金存量：解析、格式化与保存', () => {
  assert.equal(parseGoldGramsToMilligrams('12.5'), 12500);
  assert.equal(parseGoldGramsToMilligrams('12.345'), 12345);
  assert.equal(parseGoldGramsToMilligrams('1,234.5'), 1234500);
  assert.equal(parseGoldGramsToMilligrams('10克'), 10000);
  assert.equal(parseGoldGramsToMilligrams('0'), 0);
  assert.equal(parseGoldGramsToMilligrams('１２.５'), 12500);
  for (const bad of ['', '-1', '1.2345', 'abc', '1,23', null, '9999999999']) {
    assert.equal(parseGoldGramsToMilligrams(bad), null, `应该拒绝: ${bad}`);
  }

  assert.equal(formatGoldGrams(12500), '12.5');
  assert.equal(formatGoldGrams(12345), '12.345');
  assert.equal(formatGoldGrams(1000000), '1,000');
  assert.equal(formatGoldGrams(0), '0');
  assert.equal(formatGoldGrams(12500, { unit: true }), '12.5 克');
  assert.equal(formatGoldGrams(null), '--');
  assert.equal(formatGoldInput(12500), '12.5');

  let state = createInitialState();
  assert.equal(state.gold.milligrams, 0);
  state = setGoldHoldings(state, 25000);
  assert.equal(state.gold.milligrams, 25000);
  assert.ok(state.gold.updatedAt);
  assert.throws(() => setGoldHoldings(state, -1));
  assert.throws(() => setGoldHoldings(state, 1.5));
});

test('上海金 Au99.99 行情解析与黄金参考市值', () => {
  const quote = parseSgeGoldQuote({
    data: { f43: 785.5, f169: 3.25, f170: 0.42, f60: 782.25, f86: 1798223398 },
  });
  assert.equal(quote.pricePerGram, 785.5);
  assert.equal(quote.changePerGram, 3.25);
  assert.equal(quote.changePercent, 0.42);
  assert.equal(quote.prevClose, 782.25);
  assert.equal(quote.updatedAt, new Date(1798223398 * 1000).toISOString());
  assert.equal(parseSgeGoldQuote({ data: null }), null);
  assert.equal(parseSgeGoldQuote({ data: { f43: 0 } }), null);
  assert.equal(goldHoldingsValueCents(25000, 785.5), 1963750);
  assert.equal(goldHoldingsValueCents(0, 785.5), 0);
  assert.equal(goldHoldingsValueCents(25000, 0), 0);
});

test('旧数据没有黄金字段时会自动补上，修改数据也不会影响收支', () => {
  const oldState = normalizeState({
    transactions: [{ type: 'expense', amountCents: 2550, category: 'food', date: '2026-12-26', id: 'old-1' }],
    assets: { totalCents: 10000 },
    budgets: { '2026-12': 300000 },
  });
  assert.equal(oldState.gold.milligrams, 0);
  assert.equal(oldState.gold.updatedAt, null);
  assert.equal(oldState.transactions.length, 1);
  assert.equal(oldState.assets.totalCents, 10000);

  const withGold = normalizeState({
    transactions: [],
    gold: { milligrams: 25000, updatedAt: '2026-12-26T00:00:00.000Z' },
  });
  assert.equal(withGold.gold.milligrams, 25000);
  assert.equal(withGold.gold.updatedAt, '2026-12-26T00:00:00.000Z');

  const invalidGold = normalizeState({ gold: { milligrams: -5 } });
  assert.equal(invalidGold.gold.milligrams, 0);
});

test('日期与月份工具', () => {
  assert.equal(toDateKey(new Date(2026, 11, 26)), '2026-12-26');
  assert.equal(monthKeyOf('2026-12-26'), '2026-12');
  assert.equal(monthLabel('2026-12'), '2026年12月');
  assert.equal(isValidDateKey('2026-02-28'), true);
  assert.equal(isValidDateKey('2026-02-30'), false);
  assert.equal(isValidDateKey('bad'), false);
  assert.deepEqual(monthBounds('2026-02'), { start: '2026-02-01', end: '2026-02-28', lastDay: 28 });
  assert.equal(currentMonthKey(new Date(2026, 11, 26)), '2026-12');
});

test('记账会同步增减总资产', () => {
  let state = setTotalAssets(createInitialState(), 10000);
  state = addTransaction(state, {
    type: 'expense', amountCents: 2550, category: 'food', date: '2026-12-26', note: '午饭',
  }, new Date('2026-12-26T01:00:00Z'));
  assert.equal(state.assets.totalCents, 7450);
  assert.equal(state.transactions.length, 1);
  assert.equal(state.transactions[0].note, '午饭');
  assert.equal(state.transactions[0].createdAt, '2026-12-26T01:00:00.000Z');

  state = addTransaction(state, {
    type: 'income', amountCents: 10000, category: 'salary', date: '2026-12-26', note: '工资',
  }, new Date('2026-12-26T02:00:00Z'));
  assert.equal(state.assets.totalCents, 17450);
});

test('删除记录会反向恢复资产', () => {
  let state = setTotalAssets(createInitialState(), 10000);
  state = addTransaction(state, { type: 'expense', amountCents: 2550, category: 'food', date: '2026-12-26' });
  state = addTransaction(state, { type: 'income', amountCents: 10000, category: 'salary', date: '2026-12-26' });
  const [expense, income] = state.transactions;
  state = removeTransaction(state, expense.id);
  assert.equal(state.assets.totalCents, 20000);
  assert.equal(state.transactions.length, 1);
  state = removeTransaction(state, income.id);
  assert.equal(state.assets.totalCents, 10000);
  assert.equal(state.transactions.length, 0);
  assert.equal(removeTransaction(state, 'missing').assets.totalCents, 10000);
});

test('修改记录会按差额调整资产', () => {
  let state = setTotalAssets(createInitialState(), 0);
  state = addTransaction(state, { type: 'expense', amountCents: 2000, category: 'food', date: '2026-12-26' });
  assert.equal(state.assets.totalCents, -2000);
  state = updateTransaction(state, state.transactions[0].id, {
    type: 'income', amountCents: 3000, category: 'salary',
  });
  assert.equal(state.assets.totalCents, 3000);
  assert.equal(state.transactions[0].type, 'income');
  assert.equal(state.transactions[0].category, 'salary');
});

test('非法记录会被拒绝', () => {
  assert.throws(() => addTransaction(createInitialState(), {
    type: 'expense', amountCents: 0, category: 'food', date: '2026-12-26',
  }));
  assert.throws(() => addTransaction(createInitialState(), {
    type: 'expense', amountCents: 100, category: 'not-a-category', date: '2026-12-26',
  }));
  assert.throws(() => addTransaction(createInitialState(), {
    type: 'expense', amountCents: 100, category: 'food', date: '2026-02-30',
  }));
});

test('月度汇总只算指定月份，预算只扣支出', () => {
  let state = createInitialState();
  state = addTransaction(state, { type: 'income', amountCents: 800000, category: 'salary', date: '2026-12-03' });
  state = addTransaction(state, { type: 'expense', amountCents: 50000, category: 'food', date: '2026-12-04' });
  state = addTransaction(state, { type: 'expense', amountCents: 1000, category: 'food', date: '2026-11-10' });
  state = addTransaction(state, { type: 'income', amountCents: 2000, category: 'salary', date: '2026-12-05' });

  const dec = getMonthSummary(state, '2026-12');
  assert.deepEqual(dec, {
    expenseCents: 50000,
    budgetExpenseCents: 50000,
    specialExpenseCents: 0,
    incomeCents: 802000,
    netCents: 752000,
    count: 3,
  });
  const nov = getMonthSummary(state, '2026-11');
  assert.deepEqual(nov, {
    expenseCents: 1000,
    budgetExpenseCents: 1000,
    specialExpenseCents: 0,
    incomeCents: 0,
    netCents: -1000,
    count: 1,
  });

  state = setBudget(state, '2026-12', 300000);
  const status = getBudgetStatus(state, '2026-12');
  assert.equal(status.hasBudget, true);
  assert.equal(status.remainingCents, 250000);
  assert.equal(status.percentUsed, (50000 / 300000) * 100);
  assert.equal(status.overBudget, false);
  assert.equal(getBudgetStatus(state, '2026-11').hasBudget, false);
  assert.equal(getBudgetStatus(state, '2026-11').remainingCents, null);

  const over = setBudget(state, '2026-11', 100);
  assert.equal(getBudgetStatus(over, '2026-11').overBudget, true);
  assert.equal(getBudgetStatus(over, '2026-11').remainingCents, -900);

  const cleared = setBudget(state, '2026-12', 0);
  assert.equal(getBudgetStatus(cleared, '2026-12').hasBudget, false);
});

test('特别支出不计入预算，但仍计入总支出并扣减资产', () => {
  let state = setTotalAssets(createInitialState(), 100000);
  state = addTransaction(state, { type: 'expense', amountCents: 5000, category: 'food', date: '2026-12-01' });
  state = addTransaction(state, { type: 'expense', amountCents: 10000, category: 'medical', date: '2026-12-02', special: true });
  state = addTransaction(state, { type: 'income', amountCents: 800000, category: 'salary', date: '2026-12-03' });
  assert.equal(state.assets.totalCents, 100000 - 5000 - 10000 + 800000);

  const summary = getMonthSummary(state, '2026-12');
  assert.deepEqual(summary, {
    expenseCents: 15000,
    budgetExpenseCents: 5000,
    specialExpenseCents: 10000,
    incomeCents: 800000,
    netCents: 785000,
    count: 3,
  });

  state = setBudget(state, '2026-12', 300000);
  const status = getBudgetStatus(state, '2026-12');
  assert.equal(status.spentCents, 5000);
  assert.equal(status.specialExpenseCents, 10000);
  assert.equal(status.remainingCents, 295000);
  assert.equal(status.overBudget, false);
  assert.equal(status.percentUsed, (5000 / 300000) * 100);
});

test('特别支出标记只对支出生效，导入时会保留', () => {
  let state = createInitialState();
  state = addTransaction(state, { type: 'income', amountCents: 10000, category: 'salary', date: '2026-12-01', special: true });
  assert.equal(state.transactions[0].special, false);
  state = addTransaction(state, { type: 'expense', amountCents: 2000, category: 'food', date: '2026-12-02', special: true });
  assert.equal(state.transactions[1].special, true);

  const normalized = normalizeState({
    transactions: [
      { type: 'expense', amountCents: 1000, category: 'food', date: '2026-12-01', special: true },
      { type: 'expense', amountCents: 2000, category: 'food', date: '2026-12-01' },
      { type: 'income', amountCents: 3000, category: 'salary', date: '2026-12-01', special: true },
    ],
  });
  assert.deepEqual(normalized.transactions.map((tx) => tx.special), [true, false, false]);
});

test('总资产可以手动设置，也可以为负数', () => {
  const state = setTotalAssets(createInitialState(), -500);
  assert.equal(state.assets.totalCents, -500);
  assert.throws(() => setTotalAssets(state, 1.5));
  assert.throws(() => setBudget(state, '2026-13', 100));
});

test('收支总计覆盖全部记录', () => {
  let state = createInitialState();
  state = addTransaction(state, { type: 'income', amountCents: 10000, category: 'salary', date: '2026-12-01' });
  state = addTransaction(state, { type: 'expense', amountCents: 1000, category: 'food', date: '2026-12-02' });
  state = addTransaction(state, { type: 'expense', amountCents: 500, category: 'transport', date: '2026-11-30' });
  assert.deepEqual(getOverallTotals(state), { incomeCents: 10000, expenseCents: 1500, count: 3 });
});

test('显示顺序：日期倒序，同一天按创建时间倒序', () => {
  const state = {
    transactions: [
      { id: 'old', date: '2026-12-01', createdAt: '2026-12-01T01:00:00.000Z' },
      { id: 'a', date: '2026-12-26', createdAt: '2026-12-26T01:00:00.000Z' },
      { id: 'b', date: '2026-12-26', createdAt: '2026-12-26T02:00:00.000Z' },
    ],
  };
  assert.deepEqual(sortTransactionsForDisplay(state.transactions).map((tx) => tx.id), ['b', 'a', 'old']);
});

test('导入数据会被校验和修复', () => {
  const normalized = normalizeState({
    transactions: [
      { id: 'x', type: 'expense', amountCents: 1234, category: 'food', date: '2026-12-26', note: 'x'.repeat(100) },
      { type: 'income', amountCents: 'abc', category: 'salary', date: '2026-12-26' },
      { type: 'expense', amountCents: 100, category: 'not-a-category', date: '2026-12-26', id: 'x' },
      { type: 'expense', amountCents: 100, category: 'food', date: 'bad', id: 'y' },
    ],
    budgets: { '2026-12': 300000, '2026-13': 100, bad: 200 },
    assets: { totalCents: -500 },
  });
  assert.equal(normalized.transactions.length, 2);
  assert.equal(normalized.transactions[0].note.length, 60);
  assert.equal(normalized.transactions[1].category, 'other');
  assert.notEqual(normalized.transactions[0].id, normalized.transactions[1].id);
  assert.deepEqual(normalized.budgets, { '2026-12': 300000 });
  assert.equal(normalized.assets.totalCents, -500);
  assert.equal(normalizeState(null).transactions.length, 0);
});

test('账单识别：微信支付截图文字', () => {
  const text = `微信支付
支付成功
付款金额 ¥25.50
商户：食堂
2026-12-26 12:30:00`;
  const result = parseBillText(text, new Date(2026, 11, 26));
  assert.equal(result.ok, true);
  assert.equal(result.amountCents, 2550);
  assert.equal(result.type, 'expense');
  assert.equal(result.category, 'food');
  assert.equal(result.date, '2026-12-26');
  assert.equal(result.note, '食堂');
});

test('账单识别：收款/收入与付款方备注', () => {
  const text = `支付宝
收款成功
收款金额：1,234.50元
付款方：张三
2026年12月25日`;
  const result = parseBillText(text, new Date(2026, 11, 26));
  assert.equal(result.ok, true);
  assert.equal(result.amountCents, 123450);
  assert.equal(result.type, 'income');
  assert.equal(result.category, 'other');
  assert.equal(result.date, '2026-12-25');
  assert.equal(result.note, '张三');
});

test('账单识别：优先使用实付金额，避免把合计/优惠当成本笔金额', () => {
  const text = `某超市
合计 99.00
优惠 -¥10.00
实付 ¥89.00`;
  const result = parseBillText(text, new Date(2026, 11, 26));
  assert.equal(result.amountCents, 8900);
  assert.equal(result.type, 'expense');
  assert.equal(result.category, 'shopping');
  assert.equal(result.date, '2026-12-26');
});

test('账单识别：没有标签时使用货币符号，并识别便利店/日期', () => {
  const text = `2026-12-01 12:30
全家便利店
￥88.80`;
  const result = parseBillText(text, new Date(2026, 11, 26));
  assert.equal(result.amountCents, 8880);
  assert.equal(result.category, 'shopping');
  assert.equal(result.date, '2026-12-01');
});

test('账单识别：标签和金额分行、全角数字与空格', () => {
  const text = `实付金额
￥ 1，234.50`;
  const result = parseBillText(text, new Date(2026, 11, 26));
  assert.equal(result.amountCents, 123450);

  const spaced = parseBillText('付款金额　￥ 12.30', new Date(2026, 11, 26));
  assert.equal(spaced.amountCents, 1230);
});

test('账单识别：金额识别不到时仍给出类型/分类/日期，但 ok=false', () => {
  const result = parseBillText('商户：食堂\n2026-12-26', new Date(2026, 11, 26));
  assert.equal(result.ok, false);
  assert.equal(result.amountCents, null);
  assert.equal(result.type, 'expense');
  assert.equal(result.category, 'food');
  assert.equal(result.date, '2026-12-26');
  assert.equal(result.note, '食堂');
});

test('账单识别：收入关键词、退款分类和单车分类', () => {
  const salary = parseBillText('工资 ¥8000', new Date(2026, 11, 26));
  assert.equal(salary.amountCents, 800000);
  assert.equal(salary.type, 'income');
  assert.equal(salary.category, 'salary');

  const refund = parseBillText('退款成功\n退款金额 25.50', new Date(2026, 11, 26));
  assert.equal(refund.amountCents, 2550);
  assert.equal(refund.type, 'income');
  assert.equal(refund.category, 'refund');

  const bike = parseBillText('美团单车\n实付 ¥3.00', new Date(2026, 11, 26));
  assert.equal(bike.amountCents, 300);
  assert.equal(bike.category, 'transport');
  assert.equal(bike.type, 'expense');
});

test('账单识别：只有月日时补年份，跨年时回退到上一年', () => {
  const sameYear = parseBillText('12月25日 ¥10.00', new Date(2026, 11, 26));
  assert.equal(sameYear.date, '2026-12-25');

  const previousYear = parseBillText('12月30日 ¥10.00', new Date(2026, 0, 2));
  assert.equal(previousYear.date, '2025-12-30');
});

test('账单识别：容忍 OCR 把中文/数字拆开的空格', () => {
  const text = `支付 宝
收 款 金额 1,234.50
付款 方 : 张 三
2026 年 12 月 25 日`;
  const result = parseBillText(text, new Date(2026, 11, 26));
  assert.equal(result.ok, true);
  assert.equal(result.amountCents, 123450);
  assert.equal(result.type, 'income');
  assert.equal(result.note, '张三');
  assert.equal(result.date, '2026-12-25');
});

test('账单识别：金额符号被误识别为 # 时仍可通过标签/小数识别', () => {
  const text = `微 信 支付
支付 成 功
付款 金额 #25.50
商户 : 食堂
2026-12-26 12:30:00`;
  const result = parseBillText(text, new Date(2026, 11, 26));
  assert.equal(result.amountCents, 2550);
  assert.equal(result.type, 'expense');
  assert.equal(result.category, 'food');
  assert.equal(result.note, '食堂');
});

test('账单识别：空文本返回默认值', () => {
  const result = parseBillText('', new Date(2026, 11, 26));
  assert.deepEqual(result, {
    ok: false,
    amountCents: null,
    type: 'expense',
    category: 'other',
    date: '2026-12-26',
    note: '',
  });
});
