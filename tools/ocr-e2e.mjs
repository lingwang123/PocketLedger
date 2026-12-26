// 端到端自检（文字识别）：粘贴文字识别 + 真实图片 OCR。
// 前置：预览服务器（8765）和带调试端口的 Edge（9333）已启动，且本机可访问 CDN。
import assert from 'node:assert/strict';
import path from 'node:path';

const base = process.env.LEDGER_URL || 'http://127.0.0.1:8765/';
const port = process.env.CDP_PORT || 9333;
const wechatBill = path.resolve('tests/fixtures/bill-wechat.png');
const incomeBill = path.resolve('tests/fixtures/bill-alipay-income.png');
const darkBill = path.resolve('tests/fixtures/bill-wechat-dark.png');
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

function waitForLoad(timeout = 15000) {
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

async function click(selector) {
  const clicked = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  assert.equal(clicked, true, `找不到可点击元素: ${selector}`);
  await sleep(180);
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

async function captureDebug(name) {
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  const { writeFile } = await import('node:fs/promises');
  await writeFile(`preview/${name}.png`, Buffer.from(shot.data, 'base64'));
}

await send('Page.enable');
await send('Runtime.enable');
await send('Network.enable');
await send('DOM.enable');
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

let loaded = waitForLoad();
await send('Page.navigate', { url: base });
await loaded;
await sleep(500);
await evaluate(`localStorage.clear()`);
await reloadApp();

// 1) 粘贴文字识别（不依赖网络）
await click('#textBtn');
assert.equal(await evaluate(`document.querySelector('#textDialog').open`), true);
await setValue('#textInput', `微信支付
支付成功
付款金额 ¥25.50
商户：食堂
2026-12-26 12:30:00`);
await click('#textParse');
assert.equal(await evaluate(`document.querySelector('#textDialog').open`), false);
assert.equal(await evaluate(`document.querySelector('#amountInput').value`), '25.50');
assert.equal(await evaluate(`document.querySelector('#dateInput').value`), '2026-12-26');
assert.equal(await evaluate(`document.querySelector('#noteInput').value`), '食堂');
assert.equal(await evaluate(`document.querySelector('.seg-btn[data-type="expense"]').classList.contains('is-active')`), true);
assert.equal(await evaluate(`document.querySelector('.chip[data-category="food"]').classList.contains('is-active')`), true);
await click('#saveBtn');
let ledger = await readLedger();
assert.equal(ledger.transactions.length, 1);
assert.equal(ledger.transactions[0].amountCents, 2550);
console.log('✓ 粘贴文字识别并记账');

await evaluate(`localStorage.clear()`);
await reloadApp();

async function runOcrWithFile(filePath) {
  await click('#ocrBtn');
  assert.equal(await evaluate(`document.querySelector('#ocrDialog').open`), true);
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#imageInput' });
  await send('DOM.setFileInputFiles', { files: [filePath], nodeId });

  let lastStatus = '';
  let outcome = null;
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    await sleep(1000);
    const snapshot = await evaluate(`({
      dialogOpen: !!document.querySelector('#ocrDialog')?.open,
      amount: document.querySelector('#amountInput')?.value,
      status: document.querySelector('#ocrStatus')?.textContent,
      note: document.querySelector('#ocrNote')?.textContent,
    })`);
    if (snapshot.status !== lastStatus) {
      console.log(`OCR: ${snapshot.status} | 金额=${snapshot.amount || '-'} | 弹窗=${snapshot.dialogOpen}`);
      lastStatus = snapshot.status;
    }
    if (!snapshot.dialogOpen && snapshot.amount) {
      outcome = snapshot;
      break;
    }
    if (snapshot.dialogOpen && /识别失败|没有识别到|图片太大|请选择图片/.test(snapshot.status || '')) {
      await captureDebug('ocr-error');
      throw new Error(`OCR 失败：${snapshot.status} / ${snapshot.note}`);
    }
  }
  if (!outcome) {
    await captureDebug('ocr-timeout');
    throw new Error('OCR 超时');
  }
  return outcome;
}

// 2) 微信支出截图
let outcome = await runOcrWithFile(wechatBill);
console.log('OCR raw text:', JSON.stringify(await evaluate('window.__lastOcrText')));
assert.equal(outcome.amount, '25.50');
assert.equal(await evaluate(`document.querySelector('#dateInput').value`), '2026-12-26');
assert.equal(await evaluate(`document.querySelector('#noteInput').value`), '食堂');
assert.equal(await evaluate(`document.querySelector('.seg-btn[data-type="expense"]').classList.contains('is-active')`), true);
assert.equal(await evaluate(`document.querySelector('.chip[data-category="food"]').classList.contains('is-active')`), true);
await sleep(400);
await captureDebug('ocr-result-expense');
await click('#saveBtn');
ledger = await readLedger();
assert.equal(ledger.transactions.length, 1);
assert.equal(ledger.transactions[0].amountCents, 2550);
assert.equal(ledger.transactions[0].category, 'food');
console.log('✓ 截图 OCR（支出）识别并记账');

// 3) 支付宝收入截图
outcome = await runOcrWithFile(incomeBill);
console.log('OCR raw text:', JSON.stringify(await evaluate('window.__lastOcrText')));
assert.equal(outcome.amount, '1234.50');
assert.equal(await evaluate(`document.querySelector('#dateInput').value`), '2026-12-25');
assert.equal(await evaluate(`document.querySelector('#noteInput').value`), '张三');
assert.equal(await evaluate(`document.querySelector('.seg-btn[data-type="income"]').classList.contains('is-active')`), true);
await sleep(400);
await captureDebug('ocr-result-income');
await click('#saveBtn');
ledger = await readLedger();
assert.equal(ledger.transactions.length, 2);
assert.equal(ledger.transactions[1].type, 'income');
assert.equal(ledger.transactions[1].amountCents, 123450);
assert.equal(ledger.transactions[1].note, '张三');
assert.equal(ledger.assets.totalCents, 120900);
console.log('✓ 截图 OCR（收入）识别并记账，资产联动正确');

// 4) 深色模式截图（白字黑底）也能识别
outcome = await runOcrWithFile(darkBill);
console.log('OCR raw text:', JSON.stringify(await evaluate('window.__lastOcrText')));
assert.equal(outcome.amount, '25.50');
assert.equal(await evaluate(`document.querySelector('#dateInput').value`), '2026-12-26');
assert.equal(await evaluate(`document.querySelector('#noteInput').value`), '食堂');
assert.equal(await evaluate(`document.querySelector('.seg-btn[data-type="expense"]').classList.contains('is-active')`), true);
await click('#saveBtn');
ledger = await readLedger();
assert.equal(ledger.transactions.length, 3);
assert.equal(ledger.transactions[2].type, 'expense');
assert.equal(ledger.assets.totalCents, 118350);
console.log('✓ 深色账单截图 OCR 识别成功');

assert.deepEqual(pageErrors, [], `页面出现脚本错误: ${pageErrors.join('; ')}`);
console.log('\nOCR E2E 全部通过');

ws.close();
await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
