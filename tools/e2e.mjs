// 端到端自检：在手机视口下真实点击按钮，验证记账、预算、资产联动、持久化和删除。
// 前置：本机已启动预览服务器（8765）和带调试端口的 Edge（9333）。
import assert from 'node:assert/strict';

const base = process.env.LEDGER_URL || 'http://127.0.0.1:8765/';
const port = process.env.CDP_PORT || 9333;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
if (!target.webSocketDebuggerUrl) throw new Error(`无法创建页面 target: ${JSON.stringify(target)}`);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = (event) => reject(new Error(`CDP websocket error: ${event.message || event.type}`));
});

let nextId = 0;
const pending = new Map();
let loadWaiters = [];
const pageErrors = [];

ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(`${message.error.code}: ${message.error.message}`));
    else resolve(message.result);
    return;
  }
  if (message.method === 'Page.loadEventFired') {
    const waiters = loadWaiters;
    loadWaiters = [];
    for (const resolve of waiters) resolve();
  }
  if (message.method === 'Runtime.exceptionThrown') {
    pageErrors.push(message.params.exceptionDetails?.text || 'unknown page exception');
  }
};

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

function waitForLoad(timeout = 60000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待页面加载超时')), timeout);
    loadWaiters.push(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || '页面脚本执行失败');
  return result.result?.value;
}

async function text(selector) {
  return evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.trim()`);
}

async function click(selector) {
  const clicked = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  assert.equal(clicked, true, `找不到可点击元素: ${selector}`);
  await sleep(160);
}

async function setValue(selector, value) {
  const ok = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  assert.equal(ok, true, `找不到输入框: ${selector}`);
}

async function readLedger() {
  const raw = await evaluate(`localStorage.getItem('pocket-ledger:v1')`);
  return raw ? JSON.parse(raw) : null;
}

async function reloadApp() {
  const loaded = waitForLoad();
  await send('Page.reload', { ignoreCache: true });
  await loaded;
  await sleep(500);
}

await send('Page.enable');
await send('Runtime.enable');
await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', {
  width: 390,
  height: 844,
  deviceScaleFactor: 2,
  mobile: true,
  screenWidth: 390,
  screenHeight: 844,
});
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-color-scheme', value: 'light' }],
});
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('push2.eastmoney.com/api/qt/stock/get')) {
        return Promise.resolve(new Response(JSON.stringify({
          rc: 0,
          data: {
            f43: 100,
            f57: 'AU9999',
            f58: '黄金9999',
            f60: 98,
            f86: 1798223398,
            f169: 2,
            f170: 2.04,
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return originalFetch(input, init);
    };
  })();`,
});

let loaded = waitForLoad();
await send('Page.navigate', { url: base });
await loaded;
await sleep(500);

// 从干净账本开始
await evaluate(`localStorage.clear()`);
await evaluate(`new Promise((resolve) => {
  const request = indexedDB.deleteDatabase('pocket-ledger-backups');
  request.onsuccess = request.onerror = request.onblocked = () => resolve();
})`);
await reloadApp();

assert.equal(await text('#monthBalance'), '¥0.00', '初始余额应为 0');
assert.equal(await text('#assetTotal'), '¥0.00', '初始资产应为 0');
assert.equal(await text('#transactionList'), '🧾还没有记录，在上方记下第一笔吧');
console.log('✓ 初始空账本');

// 1) 设置总资产 1000.00
await click('.nav-btn[data-target="assets"]');
await setValue('#assetInput', '1000');
await click('#assetSaveBtn');
assert.equal(await text('#assetTotal'), '¥1,000.00');
assert.equal((await readLedger()).assets.totalCents, 100000);
console.log('✓ 设置总资产');

// 1.5) 设置黄金存量 12.5 克，且不影响总资产
await click('.nav-btn[data-target="gold"]');
await sleep(300);
assert.equal(await text('#goldPrice'), '¥100.00');
assert.equal(await text('#goldValue'), '¥0.00');
assert.equal(await evaluate(`document.querySelector('#goldPriceMeta').textContent.includes('较昨收')`), true);
assert.equal(await evaluate(`document.querySelector('#goldPriceMeta').textContent.includes('更新于')`), true);
await setValue('#goldInput', '12.5');
await click('#goldSaveBtn');
assert.equal(await text('#goldTotal'), '12.5 克');
assert.equal(await text('#goldValue'), '¥1,250.00');
console.log('✓ 实时金价与参考市值');
{
  const goldLedger = await readLedger();
  assert.equal(goldLedger.gold.milligrams, 12500);
  assert.equal(goldLedger.assets.totalCents, 100000);
}
await click('.nav-btn[data-target="assets"]');
assert.equal(await text('#assetTotal'), '¥1,000.00');
console.log('✓ 黄金存量独立保存，不改变总资产');

// 2) 记一笔支出 25.50，资产应变为 974.50
await click('.nav-btn[data-target="record"]');
await setValue('#amountInput', '25.5');
await setValue('#noteInput', '午饭');
await click('#saveBtn');
assert.equal(await text('#monthExpense'), '¥25.50');
assert.equal(await text('#monthBalance'), '-¥25.50');
assert.equal(await text('#monthIncome'), '¥0.00');
await click('.nav-btn[data-target="assets"]');
assert.equal(await text('#assetTotal'), '¥974.50');
let ledger = await readLedger();
assert.equal(ledger.transactions.length, 1);
assert.equal(ledger.transactions[0].type, 'expense');
assert.equal(ledger.transactions[0].category, 'food');
assert.equal(ledger.transactions[0].amountCents, 2550);
console.log('✓ 支出入账并自动扣减资产');

// 2.5) 特别支出 100.00：仍扣资产，但不计入预算
await click('#specialToggle');
assert.equal(await evaluate(`document.querySelector('#specialToggle').getAttribute('aria-pressed')`), 'true');
await click('.chip[data-category="medical"]');
await setValue('#amountInput', '100');
await setValue('#noteInput', '体检');
await click('#saveBtn');
assert.equal(await text('#monthExpense'), '¥125.50');
assert.equal(await text('#monthBalance'), '-¥125.50');
assert.equal(await text('#monthIncome'), '¥0.00');
assert.equal(await evaluate(`document.querySelectorAll('#transactionList .tx-tag').length`), 1);
await click('.nav-btn[data-target="assets"]');
assert.equal(await text('#assetTotal'), '¥874.50');
{
  const specialLedger = await readLedger();
  assert.equal(specialLedger.transactions.length, 2);
  assert.equal(specialLedger.transactions[0].special, false);
  assert.equal(specialLedger.transactions[1].special, true);
  assert.equal(specialLedger.transactions[1].amountCents, 10000);
  assert.equal(specialLedger.assets.totalCents, 87450);
}
console.log('✓ 特别支出标记、列表标签和资产扣减');

// 3) 记一笔收入 100.00，资产应变为 974.50
await click('.nav-btn[data-target="record"]');
await click('.seg-btn[data-type="income"]');
assert.equal(await evaluate(`document.querySelector('#specialToggle').hidden`), true);
await setValue('#amountInput', '100');
await setValue('#noteInput', '红包');
await click('#saveBtn');
assert.equal(await text('#monthIncome'), '¥100.00');
assert.equal(await text('#monthBalance'), '-¥25.50');
assert.equal(await text('#monthExpense'), '¥125.50');
await click('.nav-btn[data-target="assets"]');
assert.equal(await text('#assetTotal'), '¥974.50');
ledger = await readLedger();
assert.equal(ledger.transactions.length, 3);
assert.equal(ledger.assets.totalCents, 97450);
console.log('✓ 收入入账并自动增加资产');

// 4) 设置本月预算 3000.00，只扣支出 => 还可使用 2974.50
await click('.nav-btn[data-target="budget"]');
await setValue('#budgetInput', '3000');
await click('#budgetSaveBtn');
assert.equal(await text('#budgetRemaining'), '¥2,974.50');
assert.equal(await text('#budgetSpent'), '¥25.50');
assert.equal(await text('#budgetTotal'), '¥3,000.00');
assert.equal(await evaluate(`document.querySelector('#budgetTip').textContent.includes('特别支出 ¥100.00')`), true);
ledger = await readLedger();
assert.equal(Object.values(ledger.budgets)[0], 300000);
console.log('✓ 预算设置与剩余额度计算（排除特别支出）');

// 5) 刷新页面，数据应从 localStorage 恢复
await reloadApp();
assert.equal(await text('#monthExpense'), '¥125.50');
assert.equal(await text('#monthIncome'), '¥100.00');
assert.equal(await text('#monthBalance'), '-¥25.50');
assert.equal(await evaluate(`document.querySelectorAll('#transactionList .tx-tag').length`), 1);
await click('.nav-btn[data-target="assets"]');
assert.equal(await text('#assetTotal'), '¥974.50');
await click('.nav-btn[data-target="budget"]');
assert.equal(await text('#budgetRemaining'), '¥2,974.50');
assert.equal(await text('#budgetSpent'), '¥25.50');
await click('.nav-btn[data-target="gold"]');
assert.equal(await text('#goldTotal'), '12.5 克');
console.log('✓ 刷新后数据持久化（含特别支出和黄金存量）');

// 6) 删除“午饭”这笔支出，资产应恢复为 1100.00，预算恢复为 3000.00
await click('.nav-btn[data-target="record"]');
const opened = await evaluate(`(() => {
  const rows = [...document.querySelectorAll('#transactionList .tx-item')];
  const row = rows.find((item) => item.querySelector('.tx-note')?.textContent === '午饭');
  if (!row) return false;
  row.querySelector('.tx-delete').click();
  return true;
})()`);
assert.equal(opened, true, '找不到“午饭”删除按钮');
await sleep(200);
assert.equal(await evaluate(`document.querySelector('#confirmDialog').open`), true, '应弹出确认框');
await click('#confirmOk');
assert.equal(await evaluate(`document.querySelectorAll('#transactionList .tx-item').length`), 2);
await click('.nav-btn[data-target="assets"]');
assert.equal(await text('#assetTotal'), '¥1,000.00');
await click('.nav-btn[data-target="budget"]');
assert.equal(await text('#budgetRemaining'), '¥3,000.00');
assert.equal(await text('#budgetSpent'), '¥0.00');
assert.equal(await evaluate(`document.querySelector('#budgetTip').textContent.includes('特别支出 ¥100.00')`), true);
ledger = await readLedger();
assert.equal(ledger.transactions.length, 2);
assert.equal(ledger.transactions.some((tx) => tx.type === 'income'), true);
assert.equal(ledger.transactions.some((tx) => tx.special === true), true);
assert.equal(ledger.assets.totalCents, 100000);
console.log('✓ 删除普通支出并恢复资产/预算，特别支出仍保留');

// 7) 历史页面：月份汇总、展开明细、切换月份（注入一笔上月记录）
await evaluate(`(() => {
  const key = 'pocket-ledger:v1';
  const ledger = JSON.parse(localStorage.getItem(key));
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  const date = prev.getFullYear() + '-' + String(prev.getMonth() + 1).padStart(2, '0') + '-15';
  ledger.transactions.push({
    id: 'history-past-1',
    type: 'expense',
    amountCents: 5000,
    category: 'food',
    date,
    note: '上月测试',
    special: false,
    createdAt: new Date().toISOString(),
  });
  ledger.assets.totalCents -= 5000;
  ledger.updatedAt = new Date().toISOString();
  localStorage.setItem(key, JSON.stringify(ledger));
})()`);
await reloadApp();
await click('.nav-btn[data-target="history"]');
assert.equal(await text('#historyCount'), '2 个月');
assert.equal(await evaluate(`document.querySelectorAll('.history-month').length`), 2);
assert.equal(await evaluate(`document.querySelectorAll('.history-month.is-open').length`), 0);
const historyInfo = await evaluate(`(() => {
  const cards = [...document.querySelectorAll('.history-month')];
  return cards.map((card) => ({
    totals: card.querySelector('.history-month-totals')?.textContent || '',
    open: card.classList.contains('is-open'),
    hidden: card.querySelector('.history-month-body')?.hidden,
    items: card.querySelectorAll('.tx-item').length,
    text: card.textContent,
  }));
})()`);
assert.equal(historyInfo[0].totals.includes('收入 ¥100.00'), true);
assert.equal(historyInfo[0].totals.includes('支出 ¥100.00'), true);
assert.equal(historyInfo[0].open, false);
assert.equal(historyInfo[0].hidden, true);
assert.equal(historyInfo[0].items, 2);
assert.equal(historyInfo[1].totals.includes('收入 ¥0.00'), true);
assert.equal(historyInfo[1].totals.includes('支出 ¥50.00'), true);
assert.equal(historyInfo[1].open, false);
assert.equal(historyInfo[1].hidden, true);
assert.equal(historyInfo[1].text.includes('上月测试'), true);
await click('.history-month:nth-child(1) .history-month-head');
assert.equal(await evaluate(`document.querySelectorAll('.history-month.is-open').length`), 1);
assert.equal(await evaluate(`document.querySelector('.history-month.is-open .history-month-body').hidden`), false);
await click('.history-month:nth-child(2) .history-month-head');
assert.equal(await evaluate(`document.querySelectorAll('.history-month.is-open').length`), 1);
assert.equal(await evaluate(`document.querySelector('.history-month.is-open .history-month-totals').textContent.includes('支出 ¥50.00')`), true);
assert.equal(await evaluate(`document.querySelector('.history-month.is-open .history-month-body').hidden`), false);
await click('.history-month:nth-child(2) .history-month-head');
assert.equal(await evaluate(`document.querySelectorAll('.history-month.is-open').length`), 0);
console.log('✓ 历史页面按月汇总、展开明细并切换月份');

// 8) 本地自动快照与恢复
await click('.nav-btn[data-target="record"]');
await click('.seg-btn[data-type="expense"]');
await setValue('#amountInput', '10');
await setValue('#noteInput', '快照测试');
await click('#saveBtn');
await click('#dataBtn');
let snapshotsReady = false;
for (let i = 0; i < 25; i += 1) {
  snapshotsReady = await evaluate(`document.querySelectorAll('#snapshotList .snapshot-item').length > 0`);
  if (snapshotsReady) break;
  await sleep(100);
}
assert.equal(snapshotsReady, true, '自动快照列表没有加载出来');
assert.equal(await evaluate(`document.querySelector('#backupStatus').textContent.includes('还没有导出过备份')`), true);
assert.equal(await evaluate(`document.querySelectorAll('#snapshotList .snapshot-item').length <= 5`), true);
const latestSnapshotMeta = await evaluate(`document.querySelector('#snapshotList .snapshot-item .snapshot-meta')?.textContent || ''`);
assert.equal(latestSnapshotMeta.includes('3 笔'), true);
assert.equal(latestSnapshotMeta.includes('资产 ¥950.00'), true);
assert.equal(latestSnapshotMeta.includes('黄金 12.5 克'), true);
await click('#snapshotList .snapshot-restore');
await sleep(200);
assert.equal(await evaluate(`document.querySelector('#confirmDialog').open`), true, '应弹出恢复确认框');
await click('#confirmOk');
await sleep(300);
assert.equal(await evaluate(`document.querySelectorAll('#transactionList .tx-item').length`), 3);
assert.equal(await evaluate(`!document.querySelector('#transactionList').textContent.includes('快照测试')`), true);
ledger = await readLedger();
assert.equal(ledger.transactions.length, 3);
assert.equal(ledger.assets.totalCents, 95000);
console.log('✓ 自动快照生成并恢复上一版本');

// 9) 超过 30 天未导出提醒，导出后提醒消失
await evaluate(`localStorage.setItem('pocket-ledger:last-export:v1', new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString())`);
await reloadApp();
assert.equal(await evaluate(`document.querySelector('#dataBtn').classList.contains('has-backup-reminder')`), true);
await click('#dataBtn');
assert.equal(await evaluate(`document.querySelector('#backupStatus').textContent.includes('超过 30 天')`), true);
await click('#exportJsonBtn');
await sleep(300);
assert.equal(await evaluate(`document.querySelector('#dataBtn').classList.contains('has-backup-reminder')`), false);
await click('#dataBtn');
assert.equal(await evaluate(`document.querySelector('#backupStatus').textContent.includes('上次导出备份')`), true);
await click('#dataClose');
console.log('✓ 超过 30 天未导出提醒，导出后提醒消失');

assert.deepEqual(pageErrors, [], `页面出现脚本错误: ${pageErrors.join('; ')}`);
console.log('\nE2E 全部通过');

ws.close();
await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
