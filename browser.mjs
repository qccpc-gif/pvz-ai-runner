import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

function findBrowser() {
  if (process.env.PVZ_BROWSER) return process.env.PVZ_BROWSER;

  const installations = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA];
  const browsers = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe'];
  for (const browser of browsers) {
    for (const directory of installations.filter(Boolean)) {
      const executable = join(directory, browser);
      if (existsSync(executable)) return executable;
    }
  }
  throw new Error('找不到 Chrome 或 Edge。请将 PVZ_BROWSER 设为 Chromium 浏览器的可执行文件路径。');
}

async function pageSocket(profile, browser) {
  const portFile = join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (browser.exitCode !== null) throw new Error(`浏览器启动失败，退出代码 ${browser.exitCode}。`);
    const lines = await readFile(portFile, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    const port = Number(lines.split(/\r?\n/)[0]);
    if (port) {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) })
        .catch(() => null);
      if (response?.ok) {
        const pages = await response.json();
        const page = pages.find(target => target.type === 'page' && target.url === 'about:blank');
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    }
    await delay(150);
  }
  throw new Error('等待浏览器调试连接超时。');
}

async function connect(url) {
  const socket = new WebSocket(url);
  const pending = new Map();
  let nextId = 0;

  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const request = pending.get(message.id);
    if (!request) return;
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });
  socket.addEventListener('close', () => {
    for (const request of pending.values()) request.reject(new Error('浏览器连接已关闭。'));
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('浏览器调试连接超时。'));
    }, 5000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('无法连接浏览器调试接口。'));
    }, { once: true });
  });

  return {
    close() { socket.close(); },
    async send(method, params = {}, timeout = 10_000) {
      if (socket.readyState !== WebSocket.OPEN) throw new Error('浏览器连接已关闭。');
      const id = ++nextId;
      let timer;
      try {
        return await new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          timer = setTimeout(() => reject(new Error(`浏览器命令超时（${method}）。`)), timeout);
          socket.send(JSON.stringify({ id, method, params }));
        });
      } finally {
        clearTimeout(timer);
        pending.delete(id);
      }
    },
  };
}

export async function openBrowser({ profile, headless, url }) {
  const executable = findBrowser();
  await mkdir(profile, { recursive: true });
  // Ignore a port file left behind by a previous browser session.
  await rm(join(profile, 'DevToolsActivePort'), { force: true });
  const browserEnvironment = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'DEEPSEEK_API_KEY'),
  );
  const browser = spawn(executable, [
    `--user-data-dir=${profile}`,
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--autoplay-policy=no-user-gesture-required',
    ...(headless ? ['--headless', '--mute-audio'] : ['--new-window']),
    'about:blank',
  ], { env: browserEnvironment, stdio: 'ignore', windowsHide: true });

  let connection;
  const navigate = async targetUrl => {
    const navigation = await connection.send('Page.navigate', { url: targetUrl });
    if (navigation.errorText) throw new Error(`无法打开游戏网页（${navigation.errorText}）。`);
  };
  try {
    const endpoint = await Promise.race([
      pageSocket(profile, browser),
      new Promise((_, reject) => browser.once('error', error => reject(new Error(`无法启动浏览器（${error.code}）。`)))),
    ]);
    connection = await connect(endpoint);
    await navigate(url);
    if (!headless) await connection.send('Page.bringToFront');
  } catch (error) {
    connection?.close();
    browser.kill();
    throw error;
  }

  return {
    navigate,
    async setFileInput(selector, path) {
      const { root } = await connection.send('DOM.getDocument', { depth: 0 });
      const { nodeId } = await connection.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId) throw new Error('游戏页面缺少资源文件导入控件。');
      await connection.send('DOM.setFileInputFiles', { nodeId, files: [path] });
    },
    async pressEnter() {
      const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
      await connection.send('Input.dispatchKeyEvent', { ...key, type: 'rawKeyDown' });
      await connection.send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
    },
    async evaluate(expression, timeout) {
      const response = await connection.send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true,
      }, timeout);
      if (response.exceptionDetails) {
        throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
      }
      return response.result.value;
    },
    async close() {
      try {
        if (browser.exitCode === null) await connection.send('Browser.close', {}, 2000);
      } catch {
        browser.kill();
      } finally {
        connection.close();
      }
    },
  };
}
