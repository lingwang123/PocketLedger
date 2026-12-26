// 用 CDP 在手机视口下截图并打印布局指标（开发自检用）。
// 用法: node tools/preview.mjs <url> <outFile> [width] [height] [light|dark] [scale]
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const url = process.argv[2] || 'http://127.0.0.1:8765/?demo=1';
const outFile = process.argv[3] || 'preview/shot.png';
const width = Number(process.argv[4] || 390);
const height = Number(process.argv[5] || 844);
const colorScheme = process.argv[6] || 'light';
const scale = Number(process.argv[7] || 2);
const navPage = process.argv[8] || '';
const scrollTarget = process.argv[9] || '';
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
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(`${message.error.code}: ${message.error.message}`));
    else resolve(message.result);
  }
};

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'evaluate failed');
  return result.result?.value;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', {
  width,
  height,
  deviceScaleFactor: scale,
  mobile: true,
  screenWidth: width,
  screenHeight: height,
});
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-color-scheme', value: colorScheme }],
});
await send('Page.navigate', { url });

let ready = false;
for (let i = 0; i < 100; i += 1) {
  await sleep(150);
  try {
    ready = await evaluate(`(document.readyState === 'complete' && location.href.startsWith(${JSON.stringify(url.split('?')[0])}))`);
  } catch {
    ready = false;
  }
  if (ready) break;
}
await sleep(900);

if (navPage) {
  await evaluate(`document.querySelector('.nav-btn[data-target="${navPage}"]')?.click()`);
  await sleep(500);
}

if (scrollTarget) {
  if (/^\d+$/.test(scrollTarget)) {
    await evaluate(`window.scrollTo(0, ${Number(scrollTarget)})`);
  } else {
    await evaluate(`document.querySelector(${JSON.stringify(scrollTarget)})?.scrollIntoView({ block: 'start' })`);
  }
  await sleep(400);
}

const metrics = await evaluate(`(() => {
  const rect = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  };
  return {
    innerWidth, innerHeight, dpr: devicePixelRatio,
    docScrollWidth: document.documentElement.scrollWidth,
    docClientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
    app: rect('.app'), hero: rect('.hero-card'), nav: rect('.bottom-nav'),
    composer: rect('.composer'), chips: rect('#categoryChips'),
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
  };
})()`);

const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
await mkdir(path.dirname(outFile), { recursive: true });
await writeFile(outFile, Buffer.from(shot.data, 'base64'));
console.log(JSON.stringify(metrics, null, 2));
console.log(`screenshot -> ${outFile}`);
ws.close();
await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
