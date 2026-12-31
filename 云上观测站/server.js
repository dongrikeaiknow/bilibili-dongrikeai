'use strict';

/**
 * 云上观测站 · 本地服务
 * 仅使用 Node 内置模块。默认监听 127.0.0.1:8787，数据保存在 ./data/state.json。
 */

const http = require('http');
const fs = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const {
  JsonStore,
  ValidationError,
  METRIC_KEYS,
  normalizeUid,
  normalizeDate,
} = require('./lib/store');
const { BiliClient, BiliError } = require('./lib/bilibili');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'web');
const DEFAULT_DATA_FILE = path.join(ROOT, 'data', 'state.json');
const DEFAULT_COOKIE_FILE = path.join(ROOT, 'data', 'bili-cookie.txt');
const BODY_LIMIT = 5 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json; charset=utf-8',
};

const shanghaiFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function todayInShanghai(date = new Date()) {
  const parts = Object.fromEntries(
    shanghaiFormatter.formatToParts(date).map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.headersSent) return;
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function readJson(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        fail(httpError(413, '请求内容过大'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (size === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(httpError(400, '请求内容需要是 JSON 对象'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(httpError(400, '请求不是有效的 JSON'));
      }
    });
    req.on('error', () => fail(httpError(400, '读取请求失败')));
  });
}

function assertSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    throw httpError(403, '请求来源不被允许');
  }
  const host = String(req.headers.host || '').toLowerCase();
  if (!parsed.host || parsed.host.toLowerCase() !== host) {
    throw httpError(403, '只允许看板页面自身发起操作');
  }
}

function normalizeCookieInput(raw) {
  const text = String(raw == null ? '' : raw)
    .replace(/^\s*cookie\s*:\s*/i, '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  if (!text) throw new ValidationError('请先粘贴 B 站 Cookie');
  if (text.length > 8192) throw new ValidationError('Cookie 内容过长，请只复制需要的那一段');
  if (/[^\x20-\x7e]/.test(text)) throw new ValidationError('Cookie 里含有无法识别的字符，请重新复制');
  if (!/(?:^|;\s*)SESSDATA=[^;\s]+/.test(text)) {
    throw new ValidationError('Cookie 需要包含 SESSDATA（登录 B 站后才有）');
  }
  return text;
}

async function serveStatic(req, res, pathname, publicDir) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    throw httpError(405, '不支持的请求方式');
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw httpError(400, '路径格式不正确');
  }
  if (decoded.includes('\0') || decoded.includes('\\')) throw httpError(400, '路径格式不正确');
  const relative = decoded === '/' ? '/index.html' : decoded;
  const segments = relative.split('/').filter(Boolean);
  if (!segments.length || segments.some((segment) => segment === '..' || segment === '.')) {
    throw httpError(403, '不能访问这个路径');
  }
  const root = path.resolve(publicDir);
  const filePath = path.resolve(root, ...segments);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    throw httpError(403, '不能访问这个路径');
  }
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat || !stat.isFile()) throw httpError(404, '没有找到这个文件');
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || 'application/octet-stream';
  const data = await fs.readFile(filePath);
  const isHtml = ext === '.html';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': data.length,
    'Cache-Control': isHtml ? 'no-store' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

function createApp({ store, bili, publicDir = PUBLIC_DIR, cookieFile = DEFAULT_COOKIE_FILE } = {}) {
  if (!store) throw new Error('createApp 需要 store');
  if (!bili) bili = new BiliClient();
  const syncLocks = new Map();
  let activeCookie = '';
  let cookieLoaded = null;

  function applyCookie(cookie) {
    activeCookie = cookie || '';
    if (typeof bili.setCookie === 'function') bili.setCookie(activeCookie);
  }

  function ensureCookieLoaded() {
    if (!cookieLoaded) {
      cookieLoaded = fs
        .readFile(cookieFile, 'utf8')
        .then((text) => {
          let cookie = '';
          try {
            cookie = normalizeCookieInput(text);
          } catch {
            cookie = '';
          }
          if (cookie) applyCookie(cookie);
        })
        .catch(() => {});
    }
    return cookieLoaded;
  }

  async function authSummary() {
    if (!activeCookie) return { saved: false, status: null };
    if (typeof bili.whoami !== 'function') return { saved: true, status: null };
    try {
      const status = await bili.whoami();
      if (status && status.isLogin) return { saved: true, status };
      return {
        saved: true,
        status: null,
        warning: '已保存的登录 Cookie 好像失效了，请重新登录 B 站后再粘贴一次。',
      };
    } catch (error) {
      return {
        saved: true,
        status: null,
        warning: `暂时没能向 B 站核对登录状态：${(error && error.message) || '请稍后再试'}`,
      };
    }
  }

  async function handleSync(req, res) {
    const body = await readJson(req);
    const uid = normalizeUid(body.uid);
    let task = syncLocks.get(uid);
    if (!task) {
      task = (async () => {
        const data = await bili.sync(uid);
        await store.activateAccount(uid);
        if (data.profile) await store.updateProfile(uid, data.profile);
        const date = todayInShanghai(new Date(data.fetchedAt || Date.now()));
        const record = {
          date,
          ts: data.fetchedAt || Date.now(),
          source: 'sync',
          ...data.metrics,
          videos: Array.isArray(data.videos) && data.videos.length ? data.videos : null,
          videoCoverage: data.videoCoverage || 'none',
          videoCount: data.videoCount == null ? null : data.videoCount,
        };
        const saved = await store.saveRecord(uid, record);
        return {
          ok: true,
          state: store.getState(),
          record: saved.record,
          created: saved.created,
          warnings: data.warnings || [],
          syncedAt: data.fetchedAt || Date.now(),
          videoCoverage: data.videoCoverage || 'none',
          videoCount: data.videoCount == null ? null : data.videoCount,
        };
      })().finally(() => {
        syncLocks.delete(uid);
      });
      syncLocks.set(uid, task);
    }
    const result = await task;
    sendJson(res, 200, { ...result, state: store.getState() });
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method || 'GET';

    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, { ok: true, app: '云上观测站', time: new Date().toISOString() });
      return;
    }
    if (pathname === '/api/state' && method === 'GET') {
      sendJson(res, 200, { ok: true, state: store.getState(), today: todayInShanghai() });
      return;
    }
    if (pathname === '/api/export' && method === 'GET') {
      const uid = normalizeUid(url.searchParams.get('uid'));
      const exported = store.exportAccount(uid);
      if (!exported) throw httpError(404, '这个账号还没有保存过记录');
      sendJson(res, 200, exported, {
        'Content-Disposition': `attachment; filename="yunduo-observatory-${uid}.json"`,
      });
      return;
    }

    if (pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') assertSameOrigin(req);
      await ensureCookieLoaded();

      if (pathname === '/api/auth' && method === 'GET') {
        const summary = await authSummary();
        sendJson(res, 200, { ok: true, ...summary });
        return;
      }

      if (pathname === '/api/auth/cookie' && method === 'POST') {
        const body = await readJson(req);
        const cookie = normalizeCookieInput(body.cookie);
        const previous = activeCookie;
        applyCookie(cookie);
        let status = null;
        try {
          if (typeof bili.whoami !== 'function') throw new BiliError('当前客户端不支持核对登录状态');
          status = await bili.whoami();
        } catch (error) {
          applyCookie(previous);
          if (error instanceof BiliError || error instanceof ValidationError) throw error;
          throw new BiliError(`没能向 B 站核对登录状态：${(error && error.message) || '请稍后重试'}`, { status: 502 });
        }
        if (!status || !status.isLogin) {
          applyCookie(previous);
          throw new ValidationError('B 站没有认出这段 Cookie：可能复制不完整，或者登录已经过期，请重新登录后再复制一次。');
        }
        await fs.mkdir(path.dirname(cookieFile), { recursive: true });
        await fs.writeFile(cookieFile, cookie, { encoding: 'utf8', mode: 0o600 });
        sendJson(res, 200, { ok: true, saved: true, status });
        return;
      }

      if (pathname === '/api/auth/cookie' && method === 'DELETE') {
        applyCookie('');
        await fs.rm(cookieFile, { force: true });
        sendJson(res, 200, { ok: true, saved: false, status: null });
        return;
      }

      if (pathname === '/api/activate' && method === 'POST') {
        const body = await readJson(req);
        const uid = normalizeUid(body.uid);
        await store.activateAccount(uid);
        sendJson(res, 200, { ok: true, state: store.getState(), today: todayInShanghai() });
        return;
      }

      if (pathname === '/api/sync' && method === 'POST') {
        await handleSync(req, res);
        return;
      }

      if (pathname === '/api/records' && method === 'POST') {
        const body = await readJson(req);
        const uid = normalizeUid(body.uid);
        const date = normalizeDate(body.date);
        if (!date) throw new ValidationError('日期需要是 YYYY-MM-DD 格式的有效日期');
        const record = { date, ts: Date.now(), source: 'manual' };
        let hasValue = false;
        for (const key of METRIC_KEYS) {
          if (body[key] !== undefined && body[key] !== null && body[key] !== '') {
            hasValue = true;
            record[key] = body[key];
          }
        }
        if (!hasValue) throw new ValidationError('请至少填写一项指标');
        if (typeof body.note === 'string') record.note = body.note;
        const saved = await store.saveRecord(uid, record);
        await store.activateAccount(uid);
        sendJson(res, 200, {
          ok: true,
          state: store.getState(),
          record: saved.record,
          created: saved.created,
        });
        return;
      }

      if (pathname === '/api/records' && method === 'DELETE') {
        const uid = normalizeUid(url.searchParams.get('uid'));
        const date = normalizeDate(url.searchParams.get('date'));
        if (!date) throw new ValidationError('日期需要是 YYYY-MM-DD 格式的有效日期');
        const result = await store.deleteRecord(uid, date);
        sendJson(res, 200, {
          ok: true,
          deleted: result.deleted,
          state: store.getState(),
        });
        return;
      }

      if (pathname === '/api/import' && method === 'POST') {
        const body = await readJson(req);
        const uid = normalizeUid(body.uid);
        const result = await store.importRecords(uid, body.records);
        await store.activateAccount(uid);
        sendJson(res, 200, {
          ok: true,
          summary: result.summary,
          state: store.getState(),
        });
        return;
      }

      throw httpError(404, '没有这个接口');
    }

    await serveStatic(req, res, pathname, publicDir);
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      const status = Number.isInteger(error && error.status) ? error.status : 500;
      if (status >= 500 && !(error instanceof BiliError)) {
        console.error('[服务端错误]', error);
      }
      const message =
        status >= 500 && !(error instanceof ValidationError) && !(error instanceof BiliError) && !(error && error.status)
          ? '服务端开小差了，请稍后再试'
          : (error && error.message) || '请求失败';
      const payload = { ok: false, error: message };
      if (error && error.code != null) payload.code = error.code;
      try {
        sendJson(res, status, payload);
      } catch {
        res.end();
      }
    });
  });

  return { server, store, bili };
}

function openBrowser(url) {
  try {
    let command;
    let args;
    if (process.platform === 'win32') {
      command = 'cmd';
      args = ['/c', 'start', '', url];
    } else if (process.platform === 'darwin') {
      command = 'open';
      args = [url];
    } else {
      command = 'xdg-open';
      args = [url];
    }
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // 打不开浏览器时不影响服务，用户可手动复制地址。
  }
}

async function main() {
  const dataFile = process.env.DATA_FILE ? path.resolve(process.env.DATA_FILE) : DEFAULT_DATA_FILE;
  const cookieFile = process.env.COOKIE_FILE
    ? path.resolve(process.env.COOKIE_FILE)
    : process.env.DATA_FILE
      ? path.join(path.dirname(dataFile), 'bili-cookie.txt')
      : DEFAULT_COOKIE_FILE;
  const host = process.env.HOST || '127.0.0.1';
  const port = process.env.PORT ? Number(process.env.PORT) : 8787;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT 需要是 1–65535 的整数');
  }
  const store = new JsonStore(dataFile);
  await store.init();
  const { server } = createApp({ store, bili: new BiliClient(), cookieFile });
  server.on('error', (error) => {
    if (error && error.code === 'EADDRINUSE') {
      console.error(`[启动失败] 端口 ${port} 已被占用。`);
      console.error('可以关闭占用该端口的窗口，或在启动脚本前设置 PORT=其它端口。');
    } else {
      console.error(`[启动失败] ${error && error.message ? error.message : '未知错误'}`);
    }
    process.exitCode = 1;
  });
  const cookieSaved = await fs.access(cookieFile).then(() => true, () => false);
  server.listen(port, host, () => {
    const url = `http://${host === '127.0.0.1' ? '127.0.0.1' : host}:${port}`;
    console.log('────────────────────────────────────────');
    console.log(' 云上观测站 · UP OBSERVATORY 已启动');
    console.log(` 打开地址：${url}`);
    console.log(` 数据文件：${dataFile}`);
    console.log(` 登录 Cookie：${cookieSaved ? `已保存（${cookieFile}）` : '未设置，只读公开数据'}`);
    console.log(' 关闭这个窗口即可停止服务。');
    console.log('────────────────────────────────────────');
    if (process.env.AUTO_OPEN === '1' || process.argv.includes('--open')) openBrowser(url);
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1200).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return server;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[启动失败] ${error && error.message ? error.message : '未知错误'}`);
    process.exit(1);
  });
}

module.exports = {
  createApp,
  main,
  openBrowser,
  todayInShanghai,
  readJson,
  serveStatic,
  normalizeCookieInput,
  DEFAULT_DATA_FILE,
  DEFAULT_COOKIE_FILE,
  PUBLIC_DIR,
};
