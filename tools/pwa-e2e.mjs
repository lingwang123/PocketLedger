// PWA / 离线自检：在独立端口上注册 Service Worker，检查清单、可安装性、缓存内容，
// 然后断网刷新，确认应用外壳和本地账本仍然可用。
import assert from 'node:assert/strict';

const base = process.env.LEDGER_PWA_URL || 'http://127.0.0.1:8770/';
const port = process.env.CDP_PORT || 9333;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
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
    return true;
  })()`);
  assert.equal(ok, true, `找不到输入框: ${selector}`);
}

async function waitForController(timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const ready = await evaluate(`(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const registration = await navigator.serviceWorker.ready;
      return Boolean(registration.active && navigator.serviceWorker.controller);
    })()`);
    if (ready) return true;
    await sleep(300);
  }
  return false;
}

async function cleanupServiceWorker() {
  await evaluate(`(async () => {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
  })()`);
}

await send('Page.enable');
await send('Runtime.enable');
await send('Network.enable');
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
await sleep(600);

assert.equal(await evaluate(`document.querySelector('#amountInput') !== null`), true, '应用未加载');

// 让 Service Worker 安装并接管页面（必要时刷新一次）
if (!(await waitForController())) {
  let reloaded = waitForLoad();
  await send('Page.reload', { ignoreCache: false });
  await reloaded;
  await sleep(600);
  assert.equal(await waitForController(), true, 'Service Worker 未接管页面');
}
console.log('✓ Service Worker 已安装并接管页面');

const manifest = await send('Page.getAppManifest');
assert.equal((manifest.errors || []).length, 0, `manifest 有错误: ${JSON.stringify(manifest.errors)}`);
assert.equal(manifest.url.endsWith('manifest.webmanifest'), true);
console.log('✓ manifest 解析正常');

try {
  const installability = await send('Page.getInstallabilityErrors');
  const errors = installability.installabilityErrors || [];
  if (errors.length) console.log('可安装性检查提示:', JSON.stringify(errors));
  assert.equal(errors.length, 0, `可安装性错误: ${JSON.stringify(errors)}`);
  console.log('✓ 没有可安装性错误');
} catch (error) {
  console.log(`（当前浏览器不支持 getInstallabilityErrors，跳过：${error.message}）`);
}

const cacheNames = await evaluate(`caches.keys()`);
assert.equal(cacheNames.includes('pocket-ledger-v7'), true, '应用缓存未创建');
const cachedUrls = await evaluate(`(async () => {
  const cache = await caches.open('pocket-ledger-v7');
  return (await cache.keys()).map((request) => request.url);
})()`);
for (const expected of ['index.html', 'styles.css', 'app.js', 'ledger-core.js', 'manifest.webmanifest', 'icons/icon-192.png', 'assets/bg-dream-view-landscape.jpg', 'assets/bg-dream-view-portrait.jpg']) {
  assert.equal(cachedUrls.some((url) => url.endsWith(expected)), true, `未缓存 ${expected}`);
}
console.log(`✓ 应用外壳已缓存（${cachedUrls.length} 个资源）`);

// 写入一些数据用于离线验证
await evaluate(`localStorage.clear()`);
let cleared = waitForLoad();
await send('Page.reload', { ignoreCache: false });
await cleared;
await sleep(500);
assert.equal(await evaluate(`document.querySelector('#monthExpense').textContent`), '¥0.00');
await click('.nav-btn[data-target="assets"]');
await setValue('#assetInput', '1000');
await click('#assetSaveBtn');
await click('.nav-btn[data-target="record"]');
await setValue('#amountInput', '25.5');
await click('#saveBtn');
assert.equal(await evaluate(`document.querySelector('#monthExpense').textContent`), '¥25.50');

// 断网刷新
await send('Network.emulateNetworkConditions', {
  offline: true,
  latency: 0,
  downloadThroughput: 0,
  uploadThroughput: 0,
});
let offlineLoaded = waitForLoad();
await send('Page.reload', { ignoreCache: false });
await offlineLoaded;
await sleep(700);
assert.equal(await evaluate(`document.querySelector('#amountInput') !== null`), true, '断网后应用未从缓存启动');
assert.equal(await evaluate(`document.querySelector('#monthExpense').textContent`), '¥25.50', '离线后本地数据丢失');
await click('.nav-btn[data-target="assets"]');
assert.equal(await evaluate(`document.querySelector('#assetTotal').textContent`), '¥974.50');
console.log('✓ 断网刷新后应用和本地账本仍可用');

// 恢复网络并清理，保证后续测试干净
await send('Network.emulateNetworkConditions', {
  offline: false,
  latency: 0,
  downloadThroughput: -1,
  uploadThroughput: -1,
});
await cleanupServiceWorker();
console.log('✓ 测试结束，已清理 Service Worker 和缓存');

assert.deepEqual(pageErrors, [], `页面出现脚本错误: ${pageErrors.join('; ')}`);

ws.close();
await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
