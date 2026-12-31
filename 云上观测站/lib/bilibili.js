'use strict';

/**
 * B 站公开接口客户端：
 * - 粉丝/关注：/x/relation/stat
 * - 昵称/头像/总获赞兜底：/x/web-interface/card
 * - 完整作品列表：WBI 签名的 /x/space/wbi/arc/search（住宅网络通常可用）
 * - 风控时的降级：动态 / 合集系列 + 逐视频 view 详情，只作“部分作品”展示
 *
 * 说明：B 站对机房 IP 的 WBI 接口经常返回 -412 / -352。这里不会绕过验证，
 * 只是把能拿到的数据如实返回，并把拿不到的指标留空。
 */

const crypto = require('crypto');

const API = 'https://api.bilibili.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const WBI_ENC = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
  26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
];

const RISKY_CODES = new Set([-412, -352, -799, -509, -799]);
const CODE_HINTS = {
  '-412': 'B 站风控拦截（-412）',
  '-352': 'B 站风控校验（-352）',
  '-799': 'B 站请求过于频繁（-799）',
  '-509': 'B 站接口暂时异常（-509）',
  '-404': 'B 站上找不到这个内容（-404）',
};

class BiliError extends Error {
  constructor(message, { code = null, status = 502, cause = null } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'BiliError';
    this.code = code;
    this.status = status;
  }
}

function safeNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number);
}

function pickNumber(...values) {
  for (const value of values) {
    const number = safeNumber(value);
    if (number != null) return number;
  }
  return 0;
}

function getMixinKey(imgKey, subKey) {
  const origin = `${imgKey || ''}${subKey || ''}`;
  return WBI_ENC.map((index) => origin[index] || '').join('').slice(0, 32);
}

/**
 * 生成 B 站 WBI 查询串。
 * @param {Record<string, unknown>} params
 * @param {string} mixinKey
 * @param {number} [wts]
 */
function signWbi(params, mixinKey, wts) {
  const signed = { ...params };
  signed.wts = wts == null ? Math.floor(Date.now() / 1000) : wts;
  const query = Object.keys(signed)
    .sort()
    .map((key) => {
      const value = String(signed[key] == null ? '' : signed[key]).replace(/[!'()*]/g, '');
      return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
    })
    .join('&');
  const wRid = crypto.createHash('md5').update(query + mixinKey).digest('hex');
  return `${query}&w_rid=${wRid}`;
}

function describeCode(json) {
  const code = json && json.code != null ? String(json.code) : '';
  const hint = CODE_HINTS[code] || `B 站接口返回错误（${code || '未知'}）`;
  const message = json && typeof json.message === 'string' && json.message ? `：${json.message.slice(0, 120)}` : '';
  return hint + message;
}

const VIDEO_STAT_KEYS = ['view', 'like', 'reply', 'coin', 'favorite', 'danmaku'];

/** 缺字段时返回 null，不用 0 冒充拿不到的数据 */
function pickStat(...values) {
  for (const value of values) {
    const number = safeNumber(value);
    if (number != null) return number;
  }
  return null;
}

function cleanCookie(value) {
  return String(value == null ? '' : value)
    .replace(/^\s*cookie\s*:\s*/i, '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 8192);
}

function normalizeVideo(raw) {
  const stat = (raw && raw.stat) || {};
  const bvid = String((raw && raw.bvid) || '').trim();
  if (!/^BV[0-9A-Za-z]{6,20}$/.test(bvid)) return null;
  return {
    bvid,
    title: String((raw && raw.title) || bvid).slice(0, 300),
    pubdate: pickNumber(raw && raw.pubdate, raw && raw.created, raw && raw.ctime),
    // 作品列表（vlist）只给顶层 play/comment/video_review，点赞、投币等要另外调 view 才有
    view: pickStat(stat.view, stat.play, raw && raw.play),
    like: pickStat(stat.like),
    reply: pickStat(stat.reply, stat.comment, raw && raw.comment),
    coin: pickStat(stat.coin),
    favorite: pickStat(stat.favorite, stat.fav),
    danmaku: pickStat(stat.danmaku, stat.dm, raw && raw.video_review),
  };
}

function mergeVideoStats(base, viewData) {
  const fresh = normalizeVideo(viewData);
  if (!fresh) return null;
  const merged = { ...fresh };
  for (const key of VIDEO_STAT_KEYS) {
    if (fresh[key] == null && base && base[key] != null) merged[key] = base[key];
  }
  merged.title = base && base.title ? base.title : fresh.title;
  merged.pubdate = base && base.pubdate ? base.pubdate : fresh.pubdate;
  return merged;
}

class BiliClient {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now || (() => Date.now());
    this.timeoutMs = options.timeoutMs || 12000;
    this.maxVideoPages = options.maxVideoPages || 30;
    this.partialLimit = options.partialLimit || 40;
    this._manualCookie = cleanCookie(options.cookie);
    this._cookieCache = null;
    this._cookieCacheAt = 0;
    this._cookiePromise = null;
    this._wbiCache = null;
  }

  /** 设置（或清除）B 站登录 Cookie；传空值恢复为未登录的公开访问 */
  setCookie(cookie) {
    const cleaned = cleanCookie(cookie);
    this._manualCookie = cleaned;
    if (cleaned) {
      this._cookieCache = cleaned;
      this._cookieCacheAt = this.now();
    } else {
      this._cookieCache = null;
      this._cookieCacheAt = 0;
    }
    return this._manualCookie;
  }

  async _ensureCookie() {
    if (this._manualCookie) {
      this._cookieCache = this._manualCookie;
      return this._manualCookie;
    }
    const age = this.now() - this._cookieCacheAt;
    if (this._cookieCache != null && age >= 0 && age < 12 * 3600 * 1000) return this._cookieCache;
    if (this._cookiePromise) return this._cookiePromise;
    this._cookiePromise = (async () => {
      let cookie = '';
      try {
        const json = await this._requestJson(`${API}/x/frontend/finger/spi`, {
          referer: 'https://www.bilibili.com/',
          useCookie: false,
          retries: 0,
        });
        const data = (json && json.data) || {};
        if (json && json.code === 0 && data.b_3) {
          const nut = Math.floor(this.now() / 1000);
          cookie = `buvid3=${data.b_3}; buvid4=${data.b_4 || ''}; b_nut=${nut}`;
        }
      } catch {
        cookie = '';
      }
      this._cookieCache = cookie;
      this._cookieCacheAt = this.now();
      return cookie;
    })().finally(() => {
      this._cookiePromise = null;
    });
    return this._cookiePromise;
  }

  async _requestJson(url, options = {}) {
    if (!this.fetchImpl) {
      throw new BiliError('当前 Node 版本不支持 fetch，请使用 Node 18 或更高版本', { status: 500 });
    }
    const retries = options.retries == null ? 1 : options.retries;
    const useCookie = options.useCookie !== false;
    if (useCookie) await this._ensureCookie();
    const headers = {
      'User-Agent': UA,
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: options.referer || 'https://space.bilibili.com/',
    };
    if (useCookie && this._cookieCache) headers.Cookie = this._cookieCache;

    let lastError = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await this.fetchImpl(url, { headers, signal: controller.signal });
        const text = await response.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        if (!response.ok) {
          throw new BiliError(
            `B 站接口请求失败（HTTP ${response.status}）`,
            { status: 502, code: json && json.code != null ? json.code : null }
          );
        }
        if (!json || typeof json !== 'object') {
          throw new BiliError('B 站返回了无法解析的内容', { status: 502 });
        }
        if (RISKY_CODES.has(Number(json.code)) && attempt < retries) {
          await this.sleep(Math.round(650 * (attempt + 1)));
          continue;
        }
        return json;
      } catch (error) {
        if (error instanceof BiliError) {
          lastError = error;
        } else if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
          lastError = new BiliError('连接 B 站超时，请稍后再试', { status: 504 });
        } else {
          lastError = new BiliError('无法连接 B 站，请检查网络后重试', { status: 502, cause: error });
        }
        if (attempt < retries) {
          await this.sleep(Math.round(650 * (attempt + 1)));
          continue;
        }
        throw lastError;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError || new BiliError('B 站请求失败', { status: 502 });
  }

  async wbiKey() {
    if (this._wbiCache && this.now() - this._wbiCache.at < 20 * 60 * 1000) {
      return this._wbiCache.mixinKey;
    }
    const json = await this._requestJson(`${API}/x/web-interface/nav`, {
      referer: 'https://www.bilibili.com/',
      retries: 1,
    });
    const wbiImg = json && json.data && json.data.wbi_img;
    if (!wbiImg || !wbiImg.img_url || !wbiImg.sub_url) {
      throw new BiliError('B 站没有返回签名参数，稍后再试', { code: json && json.code });
    }
    const basename = (url) => String(url).split('/').pop().split('.')[0];
    const mixinKey = getMixinKey(basename(wbiImg.img_url), basename(wbiImg.sub_url));
    this._wbiCache = { mixinKey, at: this.now() };
    return mixinKey;
  }

  async whoami() {
    const json = await this._requestJson(`${API}/x/web-interface/nav`, {
      referer: 'https://www.bilibili.com/',
      retries: 0,
    });
    const data = (json && json.data) || {};
    if (json && json.code === 0 && data.isLogin) {
      return {
        isLogin: true,
        uname: String(data.uname || ''),
        mid: data.mid != null ? String(data.mid) : '',
      };
    }
    return {
      isLogin: false,
      uname: '',
      mid: '',
      message: describeCode(json),
    };
  }

  async getRelation(uid) {
    const json = await this._requestJson(
      `${API}/x/relation/stat?vmid=${encodeURIComponent(uid)}&web_location=333.1387`,
      { referer: `https://space.bilibili.com/${uid}/`, retries: 1 }
    );
    if (!json || json.code !== 0 || !json.data) {
      throw new BiliError(describeCode(json), { code: json && json.code });
    }
    return {
      fans: safeNumber(json.data.follower),
      following: safeNumber(json.data.following),
    };
  }

  async getCard(uid) {
    const json = await this._requestJson(
      `${API}/x/web-interface/card?mid=${encodeURIComponent(uid)}&photo=true`,
      { referer: `https://space.bilibili.com/${uid}/`, retries: 1 }
    );
    if (!json || json.code !== 0 || !json.data || !json.data.card) {
      throw new BiliError(describeCode(json), { code: json && json.code });
    }
    const data = json.data;
    const card = data.card;
    const levelInfo = card.level_info || {};
    return {
      profile: {
        name: String(card.name || '').trim(),
        face: card.face || '',
        sign: card.sign || '',
        level: safeNumber(levelInfo.current_level),
        archiveCount: safeNumber(data.archive_count),
      },
      fans: safeNumber(data.follower) ?? safeNumber(card.fans),
      following: safeNumber(card.friend) ?? safeNumber(card.attention),
      likeNum: safeNumber(data.like_num),
    };
  }

  async _arcSearch(uid, mixinKey) {
    const pageSize = 50;
    const seen = new Map();
    let totalCount = null;
    let pagesFetched = 0;
    let full = false;

    for (let page = 1; page <= this.maxVideoPages; page += 1) {
      const query = signWbi(
        {
          mid: uid,
          pn: page,
          ps: pageSize,
          order: 'pubdate',
          order_avoided: 'true',
          platform: 'web',
          web_location: '333.1007',
          tid: 0,
          keyword: '',
        },
        mixinKey,
        Math.floor(this.now() / 1000)
      );
      const json = await this._requestJson(`${API}/x/space/wbi/arc/search?${query}`, {
        referer: `https://space.bilibili.com/${uid}/video`,
        retries: 0,
      });
      if (!json || json.code !== 0 || !json.data) {
        throw new BiliError(describeCode(json), { code: json && json.code });
      }
      const pageData = json.data.page || {};
      const pageCount = safeNumber(pageData.count);
      if (pageCount != null) totalCount = pageCount;
      const vlist = (json.data.list && json.data.list.vlist) || [];
      if (!Array.isArray(vlist)) {
        throw new BiliError('B 站作品列表格式发生了变化', { status: 502 });
      }
      pagesFetched = page;
      for (const raw of vlist) {
        const video = normalizeVideo(raw);
        if (video && !seen.has(video.bvid)) seen.set(video.bvid, video);
      }
      if (totalCount != null && seen.size >= totalCount) {
        full = true;
        break;
      }
      if (vlist.length === 0) {
        full = totalCount == null || seen.size >= totalCount;
        break;
      }
      if (vlist.length < pageSize) {
        full = totalCount == null || seen.size >= totalCount;
        break;
      }
      await this.sleep(180 + Math.floor(Math.random() * 140));
    }
    if (!full && totalCount != null && seen.size >= totalCount) full = true;
    return {
      videos: Array.from(seen.values()).sort((a, b) => b.pubdate - a.pubdate),
      coverage: full ? 'full' : 'partial',
      totalCount,
      pagesFetched,
    };
  }

  async _enrichVideos(uid, candidates, limit) {
    const targets = candidates
      .filter((video) => video && video.bvid)
      .sort((a, b) => b.pubdate - a.pubdate)
      .slice(0, limit);
    const results = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < targets.length) {
        const target = targets[cursor];
        cursor += 1;
        await this.sleep(90 + Math.floor(Math.random() * 80));
        try {
          const json = await this._requestJson(
            `${API}/x/web-interface/view?bvid=${encodeURIComponent(target.bvid)}`,
            { referer: `https://www.bilibili.com/video/${target.bvid}`, retries: 0 }
          );
          if (!json || json.code !== 0 || !json.data) continue;
          const merged = mergeVideoStats(target, json.data);
          if (merged) results.push(merged);
        } catch {
          // 单条视频取不到就跳过，不影响其它作品。
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return results.sort((a, b) => b.pubdate - a.pubdate);
  }

  /** 逐条补全作品统计；取不到明细的作品保留原样（统计仍是 null，不会被当成 0） */
  async _enrichAll(uid, videos) {
    if (!videos.length) return videos;
    const enriched = await this._enrichVideos(uid, videos, videos.length);
    if (!enriched.length) return videos;
    const byBvid = new Map(enriched.map((video) => [video.bvid, video]));
    return videos.map((video) => byBvid.get(video.bvid) || video);
  }

  async _dynamicSearch(uid) {
    const found = new Map();
    let offset = '';
    let hasMore = false;
    let complete = false;
    for (let page = 0; page < 3; page += 1) {
      const params = new URLSearchParams({
        host_mid: uid,
        timezone_offset: '-480',
        features: 'itemOpusStyle',
      });
      if (offset) params.set('offset', offset);
      const json = await this._requestJson(
        `${API}/x/polymer/web-dynamic/v1/feed/space?${params.toString()}`,
        { referer: `https://space.bilibili.com/${uid}/dynamic`, retries: 0 }
      );
      if (!json || json.code !== 0 || !json.data) {
        throw new BiliError(describeCode(json), { code: json && json.code });
      }
      const data = json.data;
      const items = Array.isArray(data.items) ? data.items : [];
      for (const item of items) {
        if (!item || item.type !== 'DYNAMIC_TYPE_AV') continue;
        const archive = item.modules && item.modules.module_dynamic &&
          item.modules.module_dynamic.major && item.modules.module_dynamic.major.archive;
        if (!archive || !archive.bvid) continue;
        const video = normalizeVideo(archive);
        if (video) {
          if (!video.pubdate) {
            const author = item.modules && item.modules.module_author;
            video.pubdate = pickNumber(author && author.pub_ts);
          }
          found.set(video.bvid, video);
        }
      }
      hasMore = Boolean(data.has_more);
      offset = data.offset || '';
      if (!hasMore || !offset) {
        complete = true;
        break;
      }
      await this.sleep(320);
    }
    const videos = Array.from(found.values());
    return { videos, hasMore, complete };
  }

  async _seriesSearch(uid) {
    const found = new Map();
    for (let page = 1; page <= 3; page += 1) {
      const json = await this._requestJson(
        `${API}/x/polymer/web-space/seasons_series_list?mid=${encodeURIComponent(uid)}&page_num=${page}&page_size=20`,
        { referer: `https://space.bilibili.com/${uid}/`, retries: 0 }
      );
      if (!json || json.code !== 0 || !json.data) {
        throw new BiliError(describeCode(json), { code: json && json.code });
      }
      const data = json.data;
      const seasons = (data.items_lists && data.items_lists.seasons_list) || [];
      if (!Array.isArray(seasons) || seasons.length === 0) break;
      for (const season of seasons) {
        const archives = (season && season.archives) || [];
        for (const raw of archives) {
          const video = normalizeVideo(raw);
          if (video && !found.has(video.bvid)) found.set(video.bvid, video);
        }
      }
      const total = Number(data.page && data.page.total);
      if (Number.isFinite(total) && page >= total) break;
      await this.sleep(280);
    }
    return { videos: Array.from(found.values()) };
  }

  async listVideos(uid, { archiveCount = null } = {}) {
    const errors = [];
    // 1) 完整列表主源：WBI 作品搜索
    try {
      const mixinKey = await this.wbiKey();
      const result = await this._arcSearch(uid, mixinKey);
      // 列表接口只给播放/评论/弹幕，点赞、投币等明细要继续逐条调 view 补全
      const needsDetail = result.videos.some((video) => VIDEO_STAT_KEYS.some((key) => video[key] == null));
      const videos = needsDetail ? await this._enrichAll(uid, result.videos) : result.videos;
      return { ...result, videos, source: 'arc-search', errors };
    } catch (error) {
      errors.push(error);
    }

    // 2) 动态列表降级
    try {
      const dynamic = await this._dynamicSearch(uid);
      const videos = await this._enrichVideos(uid, dynamic.videos, this.partialLimit);
      if (videos.length) {
        const complete = dynamic.complete && archiveCount != null && videos.length >= archiveCount;
        return {
          videos,
          coverage: complete ? 'full' : 'partial',
          totalCount: archiveCount,
          source: 'dynamic+view',
          errors,
        };
      }
    } catch (error) {
      errors.push(error);
    }

    // 3) 合集/系列列表降级
    try {
      const series = await this._seriesSearch(uid);
      const videos = await this._enrichVideos(uid, series.videos, this.partialLimit);
      if (videos.length) {
        const complete = archiveCount != null && videos.length >= archiveCount;
        return {
          videos,
          coverage: complete ? 'full' : 'partial',
          totalCount: archiveCount,
          source: 'series+view',
          errors,
        };
      }
    } catch (error) {
      errors.push(error);
    }

    return {
      videos: [],
      coverage: 'none',
      totalCount: archiveCount,
      source: 'none',
      errors,
    };
  }

  async sync(uid) {
    const [relationResult, cardResult] = await Promise.allSettled([
      this.getRelation(uid),
      this.getCard(uid),
    ]);
    const relation = relationResult.status === 'fulfilled' ? relationResult.value : null;
    const card = cardResult.status === 'fulfilled' ? cardResult.value : null;
    if (!relation && !card) {
      throw new BiliError('未能从 B 站取得这位 UP 主的信息，请稍后再试', { status: 502 });
    }
    const warnings = [];
    if (!relation) warnings.push('关注数与粉丝数本次没有取到，已有记录不会被改动。');
    if (!card) warnings.push('UP 主资料卡本次没有取到，昵称和头像先保留上一次的样子。');
    if (relation && relation.fans == null) warnings.push('B 站本次没有返回粉丝数。');
    if (relation && relation.following == null) warnings.push('B 站本次没有返回关注数。');

    const archiveCount = card && card.profile ? card.profile.archiveCount : null;
    const list = await this.listVideos(uid, { archiveCount });
    const full = list.coverage === 'full';
    const videos = list.coverage === 'full' || list.coverage === 'partial' ? list.videos : [];
    // 任何一条作品缺了这个字段，总量就留空，不拿"部分之和"冒充完整总量
    const sumStat = (key) => {
      let total = 0;
      let missing = 0;
      for (const video of videos) {
        const value = safeNumber(video && video[key]);
        if (value == null) missing += 1;
        else total += value;
      }
      return missing ? null : total;
    };
    const cardLike = card && card.likeNum != null ? card.likeNum : null;

    const metrics = {
      fans: relation ? relation.fans : card ? card.fans : null,
      following: relation ? relation.following : card ? card.following : null,
      total_play: null,
      total_like: null,
      total_comment: null,
      total_coin: null,
    };
    if (full) {
      metrics.total_play = sumStat('view');
      metrics.total_like = sumStat('like');
      metrics.total_comment = sumStat('reply');
      metrics.total_coin = sumStat('coin');
      if (metrics.total_like == null) metrics.total_like = cardLike;
    } else if (cardLike != null) {
      metrics.total_like = cardLike;
    }

    if (full) {
      if (archiveCount != null && videos.length !== archiveCount) {
        warnings.push(`B 站资料卡显示 ${archiveCount} 条作品，本次列表取得 ${videos.length} 条，两项会以列表为准。`);
      }
      const missingDetail = videos.filter((video) =>
        ['view', 'like', 'reply', 'coin'].some((key) => safeNumber(video[key]) == null)
      ).length;
      if (missingDetail) {
        warnings.push(`有 ${missingDetail} 条作品的互动明细本次没有取到，受影响的总播放、总评论、总投币会留空，已有数据不会被改小。`);
      }
    } else if (list.coverage === 'partial' && videos.length) {
      warnings.push(
        `作品列表只取到最近 ${videos.length} 条可读作品，作品排行先展示这些；总播放、总评论、总投币本次留空，已有数据不会被改小。`
      );
    } else {
      warnings.push('作品列表本次没有读取成功，作品排行先留空；总播放、总评论、总投币本次留空，已有记录不会被改动。');
    }
    if (!full && card && card.likeNum == null) {
      warnings.push('B 站本次没有返回总获赞数。');
    }

    const profile = card && card.profile && card.profile.name
      ? { ...card.profile, fetchedAt: this.now() }
      : null;

    return {
      uid: String(uid),
      profile,
      metrics,
      videos,
      videoCoverage: videos.length ? list.coverage : 'none',
      videoCount: archiveCount != null ? archiveCount : list.totalCount,
      warnings: Array.from(new Set(warnings)),
      fetchedAt: this.now(),
      source: list.source,
      errors: list.errors || [],
    };
  }
}

module.exports = {
  BiliClient,
  BiliError,
  getMixinKey,
  signWbi,
  normalizeVideo,
  describeCode,
  WBI_ENC,
};
