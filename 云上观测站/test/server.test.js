'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { JsonStore } = require('../lib/store');
const { createApp, todayInShanghai } = require('../server');

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yunduo-server-'));
  const publicDir = path.join(dir, 'public');
  await fs.mkdir(publicDir);
  await fs.writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>云上观测站</title>hello', 'utf8');
  const store = await new JsonStore(path.join(dir, 'state.json')).init();
  const now = Date.now();
  const fakeBili = {
    async sync(uid) {
      return {
        uid,
        profile: { name: '云朵观测员', face: '', sign: '测试签名', level: 3, archiveCount: 2, fetchedAt: now },
        metrics: { fans: 10, following: 1, total_play: 100, total_like: 5, total_comment: 2, total_coin: 1 },
        videos: [
          { bvid: 'BV1xx411c7mD', title: '视频一', pubdate: 100, view: 60, like: 3, reply: 1, coin: 1, favorite: 0, danmaku: 0 },
          { bvid: 'BV1yy411c7mE', title: '视频二', pubdate: 200, view: 40, like: 2, reply: 1, coin: 0, favorite: 0, danmaku: 0 },
        ],
        videoCoverage: 'full',
        videoCount: 2,
        warnings: [],
        fetchedAt: now,
        source: 'arc-search',
      };
    },
  };
  const app = createApp({ store, bili: fakeBili, publicDir });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { base, port, store };
}

async function api(base, pathname, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const response = await fetch(base + pathname, { method: options.method || 'GET', headers, body });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

test('HTTP 接口：同步 → 手动补录 → 导入 → 删除 → 导出完整流程', async (t) => {
  const { base, port, store } = await setup(t);

  const health = await api(base, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.app, '云上观测站');

  const initial = await api(base, '/api/state');
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.json.state.accounts, {});

  const activated = await api(base, '/api/activate', { method: 'POST', body: { uid: '123' } });
  assert.equal(activated.status, 200);
  assert.equal(activated.json.state.activeUid, '123');

  const synced = await api(base, '/api/sync', { method: 'POST', body: { uid: '123' } });
  assert.equal(synced.status, 200);
  assert.equal(synced.json.ok, true);
  assert.equal(synced.json.created, true);
  assert.equal(synced.json.record.date, todayInShanghai());
  assert.equal(synced.json.record.fans, 10);
  assert.equal(synced.json.record.total_play, 100);
  assert.equal(synced.json.record.videos.length, 2);
  assert.equal(synced.json.record.source, 'sync');
  assert.equal(synced.json.state.accounts['123'].profile.name, '云朵观测员');

  const manual = await api(base, '/api/records', {
    method: 'POST',
    body: { uid: '123', date: '2026-01-01', fans: '20', total_play: '', note: '手动补录' },
  });
  assert.equal(manual.status, 200);
  assert.equal(manual.json.created, true);
  assert.equal(manual.json.record.fans, 20);
  assert.equal(manual.json.record.total_play, null);
  assert.equal(manual.json.record.note, '手动补录');
  assert.equal(manual.json.record.source, 'manual');
  assert.equal(manual.json.state.accounts['123'].records.length, 2);

  const noValue = await api(base, '/api/records', {
    method: 'POST',
    body: { uid: '123', date: '2026-01-03', fans: '', total_play: '' },
  });
  assert.equal(noValue.status, 400);
  assert.match(noValue.json.error, /至少填写一项/);

  const badDate = await api(base, '/api/records', {
    method: 'POST',
    body: { uid: '123', date: '2026-02-30', fans: 1 },
  });
  assert.equal(badDate.status, 400);

  const negative = await api(base, '/api/records', {
    method: 'POST',
    body: { uid: '123', date: '2026-01-03', total_like: -5 },
  });
  assert.equal(negative.status, 400);
  assert.equal(store.getAccount('123').records.length, 2);

  const imported = await api(base, '/api/import', {
    method: 'POST',
    body: {
      uid: '123',
      records: [
        { date: '2026-01-02', fans: '30', source: 'csv' },
        { date: 'bad', fans: 1 },
        { date: '2026-01-04', total_coin: 7, source: 'csv' },
      ],
    },
  });
  assert.equal(imported.status, 200);
  assert.deepEqual(imported.json.summary, { added: 2, updated: 0, skipped: 1 });
  assert.equal(imported.json.state.accounts['123'].records.length, 4);

  const removed = await api(base, '/api/records?uid=123&date=2026-01-02', { method: 'DELETE' });
  assert.equal(removed.status, 200);
  assert.equal(removed.json.deleted, true);
  assert.equal(removed.json.state.accounts['123'].records.length, 3);

  const exported = await api(base, '/api/export?uid=123');
  assert.equal(exported.status, 200);
  assert.equal(exported.json.uid, '123');
  assert.equal(exported.json.records.length, 3);
  assert.match(exported.headers.get('content-disposition') || '', /attachment; filename="yunduo-observatory-123\.json"/);

  const missingExport = await api(base, '/api/export?uid=999');
  assert.equal(missingExport.status, 404);
  const badUid = await api(base, '/api/activate', { method: 'POST', body: { uid: 'abc' } });
  assert.equal(badUid.status, 400);
  const unknownApi = await api(base, '/api/nope');
  assert.equal(unknownApi.status, 404);
});

test('HTTP：B 站登录 Cookie 的保存、核对、启动加载与清除', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yunduo-auth-'));
  const publicDir = path.join(dir, 'public');
  await fs.mkdir(publicDir);
  await fs.writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>云上观测站</title>hello', 'utf8');
  const store = await new JsonStore(path.join(dir, 'state.json')).init();
  const cookieFile = path.join(dir, 'bili-cookie.txt');

  function fakeBili() {
    const state = { cookie: '', whoamiCalls: 0 };
    return {
      state,
      setCookie(value) { state.cookie = value || ''; },
      async whoami() {
        state.whoamiCalls += 1;
        if (/SESSDATA=good/.test(state.cookie)) return { isLogin: true, uname: '观测员本人', mid: '1943358001' };
        return { isLogin: false, uname: '', mid: '' };
      },
      async sync() { throw new Error('这个测试不调用同步'); },
    };
  }

  async function boot(bili) {
    const app = createApp({ store, bili, publicDir, cookieFile });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const base = `http://127.0.0.1:${app.server.address().port}`;
    return { base, close: () => new Promise((resolve) => app.server.close(resolve)) };
  }

  const bili = fakeBili();
  const first = await boot(bili);
  t.after(async () => {
    await first.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  });

  const empty = await api(first.base, '/api/auth');
  assert.equal(empty.status, 200);
  assert.equal(empty.json.saved, false);
  assert.equal(empty.json.status, null);

  const missing = await api(first.base, '/api/auth/cookie', { method: 'POST', body: { cookie: 'foo=1' } });
  assert.equal(missing.status, 400);
  assert.match(missing.json.error, /SESSDATA/);

  const rejected = await api(first.base, '/api/auth/cookie', { method: 'POST', body: { cookie: 'SESSDATA=bad' } });
  assert.equal(rejected.status, 400);
  assert.match(rejected.json.error, /没有认出/);
  assert.equal(bili.state.cookie, '');

  const saved = await api(first.base, '/api/auth/cookie', { method: 'POST', body: { cookie: 'SESSDATA=good; bili_jct=abc' } });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.saved, true);
  assert.equal(saved.json.status.uname, '观测员本人');
  assert.equal(bili.state.cookie, 'SESSDATA=good; bili_jct=abc');
  assert.equal(await fs.readFile(cookieFile, 'utf8'), 'SESSDATA=good; bili_jct=abc');

  const info = await api(first.base, '/api/auth');
  assert.equal(info.json.saved, true);
  assert.equal(info.json.status.isLogin, true);

  // 重新起一个 app 实例，模拟重启：应能从本机文件加载 Cookie
  const secondBili = fakeBili();
  const second = await boot(secondBili);
  const afterRestart = await api(second.base, '/api/auth');
  assert.equal(afterRestart.json.saved, true);
  assert.equal(afterRestart.json.status.uname, '观测员本人');
  assert.equal(secondBili.state.cookie, 'SESSDATA=good; bili_jct=abc');
  await second.close();

  const cleared = await api(first.base, '/api/auth/cookie', { method: 'DELETE' });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.saved, false);
  assert.equal(bili.state.cookie, '');
  const fileGone = await fs.access(cookieFile).then(() => false, () => true);
  assert.equal(fileGone, true);
  const finalInfo = await api(first.base, '/api/auth');
  assert.equal(finalInfo.json.saved, false);
});

test('HTTP：同源校验与静态文件边界', async (t) => {
  const { base, port } = await setup(t);
  const goodOrigin = await api(base, '/api/activate', {
    method: 'POST',
    body: { uid: '123' },
    headers: { Origin: `http://127.0.0.1:${port}` },
  });
  assert.equal(goodOrigin.status, 200);

  const evilOrigin = await api(base, '/api/activate', {
    method: 'POST',
    body: { uid: '456' },
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(evilOrigin.status, 403);

  const home = await api(base, '/');
  assert.equal(home.status, 200);
  assert.match(home.text, /云上观测站/);
  assert.match(home.headers.get('content-type') || '', /text\/html/);

  const missing = await api(base, '/missing.js');
  assert.equal(missing.status, 404);

  const traversal = await fetch(`${base}/%2e%2e/%2e%2e/server.js`);
  assert.equal(traversal.status, 404);

  const wrongMethod = await api(base, '/api/state', { method: 'POST', body: {} });
  assert.equal(wrongMethod.status, 404);
});
