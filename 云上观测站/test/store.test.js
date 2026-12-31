'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const {
  JsonStore,
  ValidationError,
  normalizeUid,
  normalizeDate,
  normalizeRecord,
} = require('../lib/store');

async function tempFile(name = 'state.json') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yunduo-store-'));
  return { dir, file: path.join(dir, name) };
}

test('normalizeUid / normalizeDate 校验输入', () => {
  assert.equal(normalizeUid(' 12345 '), '12345');
  assert.throws(() => normalizeUid('abc'), ValidationError);
  assert.throws(() => normalizeUid(''), ValidationError);
  assert.equal(normalizeDate('2024-02-29'), '2024-02-29');
  assert.equal(normalizeDate('2023-02-29'), null);
  assert.equal(normalizeDate('2026-13-01'), null);
  assert.equal(normalizeDate('2026/01/01'), null);
});

test('normalizeRecord 清洗数字、备注和视频', () => {
  const record = normalizeRecord({
    date: '2026-12-23',
    fans: '1,234',
    following: 2,
    total_play: '',
    total_like: null,
    videos: [
      { bvid: 'BV1xx411c7mD', title: ' 标题 ', pubdate: 100, view: '9', like: 2 },
      { bvid: 'not-a-bvid', view: 1 },
    ],
    videoCoverage: 'partial',
    note: '  手动补录  ',
  });
  assert.equal(record.fans, 1234);
  assert.equal(record.following, 2);
  assert.equal(record.total_play, null);
  assert.equal(record.videos.length, 1);
  assert.equal(record.videos[0].title, '标题');
  assert.equal(record.videos[0].view, 9);
  assert.equal(record.note, '手动补录');
  assert.throws(() => normalizeRecord({ date: '2026-12-23', fans: -1 }), ValidationError);
  assert.throws(() => normalizeRecord({ date: 'bad', fans: 1 }), ValidationError);
});

test('JsonStore：保存、同日合并保留旧数据、删除与持久化', async (t) => {
  const { dir, file } = await tempFile();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = await new JsonStore(file).init();
  assert.deepEqual(store.getState(), { version: 1, activeUid: null, accounts: {} });

  await store.activateAccount('100');
  await store.updateProfile('100', { name: '云朵', face: 'http://i0.hdslb.com/a.jpg', archiveCount: 3 });
  const first = await store.saveRecord('100', {
    date: '2026-12-20',
    fans: 100,
    total_play: 1000,
    videos: [{ bvid: 'BV1xx411c7mD', title: '旧视频', view: 1000, like: 10 }],
    videoCoverage: 'partial',
    source: 'sync',
  });
  assert.equal(first.created, true);

  const second = await store.saveRecord('100', {
    date: '2026-12-20',
    fans: 120,
    source: 'manual',
    note: '修正粉丝',
  });
  assert.equal(second.created, false);
  assert.equal(second.record.fans, 120);
  assert.equal(second.record.total_play, 1000);
  assert.equal(second.record.videos.length, 1);
  assert.equal(second.record.note, '修正粉丝');
  assert.equal(second.record.source, 'manual');

  // 再次同步但列表失败：不应清掉已有总播放和视频。
  await store.saveRecord('100', {
    date: '2026-12-20',
    fans: 121,
    source: 'sync',
    videoCoverage: 'none',
  });
  const account = store.getAccount('100');
  assert.equal(account.records.length, 1);
  assert.equal(account.records[0].fans, 121);
  assert.equal(account.records[0].total_play, 1000);
  assert.equal(account.records[0].videos.length, 1);

  // 重新从磁盘加载
  const reloaded = await new JsonStore(file).init();
  const persisted = reloaded.getAccount('100');
  assert.equal(persisted.profile.name, '云朵');
  assert.equal(persisted.profile.face, 'https://i0.hdslb.com/a.jpg');
  assert.equal(persisted.records[0].fans, 121);
  assert.equal(reloaded.getState().activeUid, '100');

  const deleted = await reloaded.deleteRecord('100', '2026-12-20');
  assert.equal(deleted.deleted, true);
  assert.equal(reloaded.getAccount('100').records.length, 0);
});

test('JsonStore：批量导入、跳过无效行、保留已有值和并发写入', async (t) => {
  const { dir, file } = await tempFile();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = await new JsonStore(file).init();
  await store.saveRecord('200', { date: '2026-11-01', fans: 10, total_play: 50, source: 'sync' });
  const result = await store.importRecords('200', [
    { date: '2026-11-01', fans: 12, source: 'csv' },
    { date: '2026-11-02', fans: 14, total_like: 3, source: 'csv' },
    { date: 'bad', fans: 1 },
    { date: '2026-11-03' },
  ]);
  assert.deepEqual(result.summary, { added: 1, updated: 1, skipped: 2 });
  const account = store.getAccount('200');
  assert.equal(account.records.length, 2);
  assert.equal(account.records[0].fans, 12);
  assert.equal(account.records[0].total_play, 50);
  assert.equal(account.records[1].fans, 14);
  assert.equal(account.records[1].total_like, 3);

  await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      store.saveRecord('300', {
        date: `2026-10-${String(index + 1).padStart(2, '0')}`,
        fans: index,
      })
    )
  );
  assert.equal(store.getAccount('300').records.length, 12);
  await assert.rejects(
    () => store.saveRecord('300', { date: '2026-10-01', total_play: -1 }),
    ValidationError
  );
  assert.equal(store.getAccount('300').records[0].total_play, null);
});

test('JsonStore：同日合并视频时，没取到的统计不覆盖旧值', async (t) => {
  const { dir, file } = await tempFile();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = await new JsonStore(file).init();
  await store.saveRecord('500', {
    date: '2026-12-20',
    source: 'sync',
    videos: [{ bvid: 'BV1xx411c7mD', title: '旧视频', pubdate: 100, view: 1000, like: 10, coin: 2 }],
    videoCoverage: 'full',
  });
  const merged = await store.saveRecord('500', {
    date: '2026-12-20',
    source: 'sync',
    videos: [{ bvid: 'BV1xx411c7mD', title: '旧视频', pubdate: 100, view: 1200, like: null, coin: null }],
    videoCoverage: 'full',
  });
  const video = merged.record.videos[0];
  assert.equal(video.view, 1200);
  assert.equal(video.like, 10);
  assert.equal(video.coin, 2);
});

test('JsonStore：损坏的数据文件会被另存而不是直接覆盖', async (t) => {
  const { dir, file } = await tempFile();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(file, '{broken json', 'utf8');
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const store = await new JsonStore(file).init();
    assert.deepEqual(store.getState(), { version: 1, activeUid: null, accounts: {} });
  } finally {
    console.warn = originalWarn;
  }
  const files = await fs.readdir(dir);
  assert.ok(files.some((name) => name.startsWith('state.json.broken-')));
});

test('JsonStore：导出包含账号资料与全部记录', async (t) => {
  const { dir, file } = await tempFile();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = await new JsonStore(file).init();
  await store.activateAccount('400');
  await store.updateProfile('400', { name: '观测员', level: 4, archiveCount: 12 });
  await store.saveRecord('400', { date: '2026-12-23', fans: 5 });
  const exported = store.exportAccount('400');
  assert.equal(exported.uid, '400');
  assert.equal(exported.profile.name, '观测员');
  assert.equal(exported.records.length, 1);
  assert.equal(store.exportAccount('999'), null);
});
