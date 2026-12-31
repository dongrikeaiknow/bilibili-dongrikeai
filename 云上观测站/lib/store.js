'use strict';

/**
 * 轻量 JSON 存储：没有数据库依赖，所有写入都先落到临时文件，再原子替换。
 * 数据文件默认是 <项目>/data/state.json，只保存在本机。
 */

const fs = require('fs/promises');
const path = require('path');

const METRIC_KEYS = [
  'fans',
  'following',
  'total_play',
  'total_like',
  'total_comment',
  'total_coin',
];

const SOURCES = new Set(['sync', 'manual', 'csv', 'import']);
const COVERAGES = new Set(['full', 'partial', 'none']);
const LIMITS = {
  records: 5000,
  videos: 2000,
  importBatch: 5000,
};

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
  }
}

function emptyState() {
  return { version: 1, activeUid: null, accounts: {} };
}

function normalizeUid(value) {
  const uid = String(value == null ? '' : value).trim();
  if (!/^\d{1,20}$/.test(uid)) {
    throw new ValidationError('UID 需要是 1–20 位数字');
  }
  return uid;
}

function normalizeDate(value) {
  const date = String(value == null ? '' : value).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100) return null;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function toCount(value, label) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') {
    throw new ValidationError(`${label}需要是非负整数`);
  }
  const number = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim());
  if (!Number.isFinite(number) || number < 0) {
    throw new ValidationError(`${label}需要是非负整数`);
  }
  if (number > 9e14) {
    throw new ValidationError(`${label}的数值过大`);
  }
  return Math.round(number);
}

function cleanText(value, maxLength) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, maxLength);
}

function safeHttpUrl(value) {
  const text = cleanText(value, 600);
  if (!text) return '';
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.toString();
  } catch {
    return '';
  }
}

function normalizeProfile(profile) {
  if (!profile || typeof profile !== 'object') return null;
  const name = cleanText(profile.name, 80);
  if (!name) return null;
  const levelValue = toCount(profile.level, '等级');
  const archiveValue = toCount(profile.archiveCount, '作品数');
  return {
    name,
    face: safeHttpUrl(profile.face),
    sign: cleanText(profile.sign, 300),
    level: levelValue == null ? null : Math.min(levelValue, 10),
    archiveCount: archiveValue,
    fetchedAt: Number.isFinite(Number(profile.fetchedAt)) ? Math.round(Number(profile.fetchedAt)) : Date.now(),
  };
}

function normalizeVideo(video) {
  if (!video || typeof video !== 'object') return null;
  const bvid = cleanText(video.bvid, 32);
  if (!/^BV[0-9A-Za-z]{6,20}$/.test(bvid)) return null;
  const title = cleanText(video.title, 300) || bvid;
  const pubdate = Number(video.pubdate);
  const normalized = {
    bvid,
    title,
    pubdate: Number.isFinite(pubdate) && pubdate > 0 ? Math.round(pubdate) : 0,
  };
  for (const key of ['view', 'like', 'reply', 'coin', 'favorite', 'danmaku']) {
    // 没取到的统计保留 null，不用 0 冒充
    normalized[key] = toCount(video[key], `视频 ${key}`);
  }
  return normalized;
}

function normalizeVideos(videos) {
  if (!Array.isArray(videos)) return [];
  const seen = new Map();
  const score = (video) => (video.view || 0) + (video.like || 0);
  for (const raw of videos.slice(0, LIMITS.videos * 2)) {
    const video = normalizeVideo(raw);
    if (!video) continue;
    const previous = seen.get(video.bvid);
    // 同一视频出现多次时，保留数字更大的一份，避免合并时把已有数据改小。
    if (!previous || score(video) >= score(previous)) {
      seen.set(video.bvid, video);
    }
  }
  return Array.from(seen.values()).slice(0, LIMITS.videos);
}

function normalizeRecord(input) {
  if (!input || typeof input !== 'object') {
    throw new ValidationError('记录格式不正确');
  }
  const date = normalizeDate(input.date);
  if (!date) {
    throw new ValidationError('日期需要是 YYYY-MM-DD 格式的有效日期');
  }
  const record = { date };
  for (const key of METRIC_KEYS) {
    record[key] = toCount(input[key], key);
  }
  const timestamp = Number(input.ts);
  record.ts = Number.isFinite(timestamp) && timestamp > 0 ? Math.round(timestamp) : Date.now();
  record.source = SOURCES.has(input.source) ? input.source : 'import';

  const videos = normalizeVideos(input.videos);
  record.videos = videos.length ? videos : null;
  record.videoCoverage = COVERAGES.has(input.videoCoverage)
    ? input.videoCoverage
    : videos.length
      ? 'partial'
      : 'none';
  const videoCount = toCount(input.videoCount, '作品数');
  record.videoCount = videoCount;
  const note = cleanText(input.note, 240);
  if (note) record.note = note;
  return record;
}

function hasUsefulData(record) {
  return METRIC_KEYS.some((key) => record[key] != null) || Array.isArray(record.videos);
}

const VIDEO_STAT_KEYS = ['view', 'like', 'reply', 'coin', 'favorite', 'danmaku'];

// 同日同一条视频合并：新值覆盖旧值，这次没取到的统计（null）保留旧值
function mergeVideoList(existing, incoming) {
  const previous = new Map((Array.isArray(existing) ? existing : []).map((video) => [video.bvid, video]));
  return incoming.map((video) => {
    const old = previous.get(video.bvid);
    if (!old) return video;
    const merged = { ...video };
    for (const key of VIDEO_STAT_KEYS) {
      if (merged[key] == null && old[key] != null) merged[key] = old[key];
    }
    if (!merged.title) merged.title = old.title;
    if (!merged.pubdate) merged.pubdate = old.pubdate;
    return merged;
  });
}

function mergeRecord(existing, incoming) {
  if (!existing) return incoming;
  const merged = { ...existing };
  for (const key of METRIC_KEYS) {
    if (incoming[key] != null) merged[key] = incoming[key];
  }
  // 新记录如果没抓取到视频明细，就保留上一次的明细，避免被覆盖成空。
  if (Array.isArray(incoming.videos) && incoming.videos.length) {
    merged.videos = mergeVideoList(existing.videos, incoming.videos);
    merged.videoCoverage = incoming.videoCoverage || 'partial';
  }
  if (incoming.videoCount != null) merged.videoCount = incoming.videoCount;
  if (incoming.note != null) merged.note = incoming.note;
  merged.source = incoming.source || existing.source || 'import';
  merged.ts = incoming.ts || existing.ts || Date.now();
  return merged;
}

function upsertIntoList(records, incoming) {
  const index = records.findIndex((record) => record.date === incoming.date);
  if (index >= 0) {
    const merged = mergeRecord(records[index], incoming);
    records[index] = merged;
    records.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return { record: merged, created: false };
  }
  records.push(incoming);
  records.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { record: incoming, created: true };
}

function ensureAccount(state, uid) {
  const id = normalizeUid(uid);
  if (!state.accounts[id]) {
    const now = Date.now();
    state.accounts[id] = {
      uid: id,
      profile: null,
      records: [],
      createdAt: now,
      updatedAt: now,
    };
  }
  return state.accounts[id];
}

function normalizeAccount(uid, raw) {
  const now = Date.now();
  const account = {
    uid: normalizeUid(uid),
    profile: normalizeProfile(raw && raw.profile),
    records: [],
    createdAt: Number(raw && raw.createdAt) || now,
    updatedAt: Number(raw && raw.updatedAt) || now,
  };
  if (raw && Array.isArray(raw.records)) {
    for (const item of raw.records) {
      try {
        const record = normalizeRecord(item);
        if (!hasUsefulData(record)) continue;
        upsertIntoList(account.records, record);
      } catch {
        // 单条坏数据不影响整个数据文件加载。
      }
    }
  }
  return account;
}

function sanitizeState(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object') return state;
  if (raw.accounts && typeof raw.accounts === 'object') {
    for (const [uid, account] of Object.entries(raw.accounts)) {
      try {
        state.accounts[uid] = normalizeAccount(uid, account);
      } catch {
        // 忽略不合法的账号键
      }
    }
  }
  if (raw.activeUid != null) {
    const active = String(raw.activeUid);
    if (state.accounts[active]) state.activeUid = active;
  }
  return state;
}

class JsonStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = emptyState();
    this._queue = Promise.resolve();
    this._initialized = false;
  }

  async init() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const text = await fs.readFile(this.filePath, 'utf8');
      this.state = sanitizeState(JSON.parse(text));
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        this.state = emptyState();
      } else {
        // 数据文件损坏时不要直接覆盖：先另存一份，方便以后人工找回。
        const brokenName = `${this.filePath}.broken-${Date.now()}`;
        try {
          await fs.rename(this.filePath, brokenName);
          console.warn(`[存储] 原数据文件无法解析，已另存为 ${brokenName}`);
        } catch {
          console.warn('[存储] 原数据文件无法解析，本次将以空数据启动');
        }
        this.state = emptyState();
      }
    }
    this._initialized = true;
    return this;
  }

  _ensureReady() {
    if (!this._initialized) throw new Error('数据存储尚未初始化');
  }

  _enqueue(task) {
    const run = this._queue.then(task, task);
    this._queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async _writeState(state) {
    const temp = `${this.filePath}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    await fs.writeFile(temp, JSON.stringify(state, null, 2), 'utf8');
    await fs.rename(temp, this.filePath);
  }

  async _mutate(mutator) {
    this._ensureReady();
    return this._enqueue(async () => {
      const draft = structuredClone(this.state);
      const result = await mutator(draft);
      await this._writeState(draft);
      this.state = draft;
      return result;
    });
  }

  getState() {
    return structuredClone(this.state);
  }

  getAccount(uid) {
    const id = normalizeUid(uid);
    const account = this.state.accounts[id];
    return account ? structuredClone(account) : null;
  }

  async activateAccount(uid) {
    return this._mutate((draft) => {
      const account = ensureAccount(draft, uid);
      draft.activeUid = account.uid;
      return structuredClone(account);
    });
  }

  async updateProfile(uid, profile) {
    return this._mutate((draft) => {
      const account = ensureAccount(draft, uid);
      const normalized = normalizeProfile({ ...profile, uid: undefined });
      if (normalized) {
        account.profile = { ...(account.profile || {}), ...normalized };
        account.updatedAt = Date.now();
      }
      return structuredClone(account);
    });
  }

  async saveRecord(uid, rawRecord) {
    return this._mutate((draft) => {
      const account = ensureAccount(draft, uid);
      const incoming = normalizeRecord(rawRecord);
      if (!hasUsefulData(incoming)) {
        throw new ValidationError('请至少填写一项指标');
      }
      const result = upsertIntoList(account.records, incoming);
      if (account.records.length > LIMITS.records) {
        throw new ValidationError(`记录数量超过上限（${LIMITS.records} 条）`);
      }
      account.updatedAt = Date.now();
      return {
        record: structuredClone(result.record),
        created: result.created,
        account: structuredClone(account),
      };
    });
  }

  async deleteRecord(uid, date) {
    const normalizedDate = normalizeDate(date);
    if (!normalizedDate) throw new ValidationError('日期格式不正确');
    return this._mutate((draft) => {
      const id = normalizeUid(uid);
      const account = draft.accounts[id];
      if (!account) return { deleted: false, account: null };
      const before = account.records.length;
      account.records = account.records.filter((record) => record.date !== normalizedDate);
      if (account.records.length !== before) account.updatedAt = Date.now();
      return { deleted: account.records.length !== before, account: structuredClone(account) };
    });
  }

  async importRecords(uid, rawRecords) {
    if (!Array.isArray(rawRecords)) throw new ValidationError('导入内容需要是记录数组');
    if (!rawRecords.length) throw new ValidationError('没有可导入的记录');
    if (rawRecords.length > LIMITS.importBatch) {
      throw new ValidationError(`一次最多导入 ${LIMITS.importBatch} 条记录`);
    }
    return this._mutate((draft) => {
      const account = ensureAccount(draft, uid);
      const summary = { added: 0, updated: 0, skipped: 0 };
      for (const raw of rawRecords) {
        let incoming;
        try {
          incoming = normalizeRecord(raw);
        } catch {
          summary.skipped += 1;
          continue;
        }
        if (!hasUsefulData(incoming)) {
          summary.skipped += 1;
          continue;
        }
        const result = upsertIntoList(account.records, incoming);
        if (result.created) summary.added += 1;
        else summary.updated += 1;
      }
      if (account.records.length > LIMITS.records) {
        throw new ValidationError(`导入后记录数量超过上限（${LIMITS.records} 条），请先删除部分旧记录`);
      }
      if (summary.added + summary.updated === 0) {
        throw new ValidationError('没有识别到有效的日期和数据');
      }
      account.updatedAt = Date.now();
      return { summary, account: structuredClone(account) };
    });
  }

  exportAccount(uid) {
    const account = this.getAccount(uid);
    if (!account) return null;
    return {
      app: '云上观测站',
      version: 1,
      exportedAt: new Date().toISOString(),
      uid: account.uid,
      profile: account.profile,
      records: account.records,
    };
  }
}

module.exports = {
  JsonStore,
  ValidationError,
  METRIC_KEYS,
  LIMITS,
  emptyState,
  normalizeUid,
  normalizeDate,
  normalizeRecord,
  normalizeVideos,
  normalizeProfile,
  sanitizeState,
};
