'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BiliClient,
  BiliError,
  getMixinKey,
  signWbi,
  normalizeVideo,
} = require('../lib/bilibili');

const WBI_IMG = 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png';
const WBI_SUB = 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png';

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
  };
}

function makeFetch(routes, calls = []) {
  return async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push({ url, path: parsed.pathname, search: parsed.search, headers: options.headers || {} });
    const handler = routes[parsed.pathname];
    if (!handler) return jsonResponse({ code: -404, message: 'not mocked' }, 404);
    return typeof handler === 'function' ? handler(parsed, options) : jsonResponse(handler);
  };
}

function baseRoutes() {
  return {
    '/x/frontend/finger/spi': { code: 0, data: { b_3: 'b3-value', b_4: 'b4-value' } },
    '/x/web-interface/nav': {
      code: -101,
      data: { wbi_img: { img_url: WBI_IMG, sub_url: WBI_SUB } },
    },
  };
}

function cardPayload({ name = '测试观测员', archiveCount = 2, likeNum = 30 } = {}) {
  return {
    code: 0,
    data: {
      card: {
        name,
        face: 'http://i0.hdslb.com/bfs/face/demo.jpg',
        sign: '把每一次更新记成线',
        level_info: { current_level: 5 },
        fans: 100,
        friend: 2,
      },
      follower: 100,
      archive_count: archiveCount,
      like_num: likeNum,
    },
  };
}

test('WBI：mixin key 使用官方置换表，签名参数排序且大小写正确', () => {
  assert.equal(
    getMixinKey('7cd084941338484aae1ad9425b84077c', '4932caff0ff746eab6f01bf08b70ac45'),
    'ea1db124af3c7062474693fa704f4ff8'
  );
  const mixin = 'ea1db124af3c7062474693fa704f4ff8';
  const query = signWbi({ mid: '123', pn: 1, keyword: '', order_avoided: 'true' }, mixin, 1700000000);
  assert.match(query, /^keyword=&mid=123&order_avoided=true&pn=1&wts=1700000000&w_rid=[0-9a-f]{32}$/);
  const other = signWbi({ mid: '123', pn: 1, keyword: '', order_avoided: 'true' }, mixin, 1700000001);
  assert.notEqual(query, other);
});

test('normalizeVideo：读取 stat 统计，缺失字段留 null，vlist 顶层字段可读', () => {
  const video = normalizeVideo({
    bvid: 'BV1xx411c7mD',
    title: '测试视频',
    pubdate: '1700000000',
    stat: { view: '12', like: 3, reply: 2, coin: 1, favorite: 4, danmaku: 5 },
  });
  assert.deepEqual(video, {
    bvid: 'BV1xx411c7mD',
    title: '测试视频',
    pubdate: 1700000000,
    view: 12,
    like: 3,
    reply: 2,
    coin: 1,
    favorite: 4,
    danmaku: 5,
  });
  // 作品列表（vlist）只给 play/comment/video_review，缺的点赞、投币等留 null，不能补 0
  const listed = normalizeVideo({
    bvid: 'BV1yy411c7mE',
    title: '列表里的视频',
    created: 1700000000,
    play: 100,
    comment: 5,
    video_review: 7,
  });
  assert.equal(listed.view, 100);
  assert.equal(listed.reply, 5);
  assert.equal(listed.danmaku, 7);
  assert.equal(listed.like, null);
  assert.equal(listed.coin, null);
  assert.equal(listed.favorite, null);
  assert.equal(normalizeVideo({ bvid: 'nope', title: 'x' }), null);
});

test('BiliClient.sync：完整作品列表成功时四项总量按列表求和', async () => {
  const calls = [];
  const routes = {
    ...baseRoutes(),
    '/x/relation/stat': { code: 0, data: { follower: 100, following: 2 } },
    '/x/web-interface/card': cardPayload({ archiveCount: 2, likeNum: 999 }),
    '/x/space/wbi/arc/search': {
      code: 0,
      data: {
        page: { count: 2 },
        list: {
          vlist: [
            {
              bvid: 'BV1xx411c7mD',
              title: '视频 A',
              pubdate: 100,
              stat: { view: 10, like: 2, reply: 1, coin: 1, favorite: 2, danmaku: 1 },
            },
            {
              bvid: 'BV1yy411c7mE',
              title: '视频 B',
              pubdate: 200,
              stat: { view: 20, like: 3, reply: 2, coin: 4, favorite: 5, danmaku: 2 },
            },
          ],
        },
      },
    },
  };
  const client = new BiliClient({
    fetchImpl: makeFetch(routes, calls),
    sleep: async () => {},
    now: () => 1700000000000,
  });
  const result = await client.sync('123');
  assert.equal(result.profile.name, '测试观测员');
  assert.equal(result.profile.face, 'http://i0.hdslb.com/bfs/face/demo.jpg');
  assert.equal(result.profile.level, 5);
  assert.deepEqual(result.metrics, {
    fans: 100,
    following: 2,
    total_play: 30,
    total_like: 5,
    total_comment: 3,
    total_coin: 5,
  });
  assert.equal(result.videoCoverage, 'full');
  assert.equal(result.videos.length, 2);
  assert.equal(result.videoCount, 2);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.source, 'arc-search');

  const arcCall = calls.find((call) => call.path === '/x/space/wbi/arc/search');
  assert.ok(arcCall);
  const params = new URLSearchParams(arcCall.search);
  assert.equal(params.get('mid'), '123');
  assert.equal(params.get('order_avoided'), 'true');
  assert.equal(params.get('platform'), 'web');
  assert.match(params.get('w_rid'), /^[0-9a-f]{32}$/);
  assert.equal(params.get('wts'), '1700000000');
  assert.match(arcCall.headers.Cookie, /buvid3=b3-value/);
});

test('BiliClient.sync：主源被风控时降级合集+view，总量留空而不伪造', async () => {
  const calls = [];
  const routes = {
    ...baseRoutes(),
    '/x/relation/stat': { code: 0, data: { follower: 100, following: 2 } },
    '/x/web-interface/card': cardPayload({ archiveCount: 50, likeNum: 777 }),
    '/x/space/wbi/arc/search': { code: -412, message: 'request was banned' },
    '/x/polymer/web-dynamic/v1/feed/space': { code: -352, message: 'risk control' },
    '/x/polymer/web-space/seasons_series_list': {
      code: 0,
      data: {
        page: { total: 1 },
        items_lists: {
          seasons_list: [
            {
              archives: [
                {
                  bvid: 'BV1xx411c7mD',
                  title: '合集里的旧视频',
                  pubdate: 50,
                  stat: { view: 7 },
                },
              ],
            },
          ],
        },
      },
    },
    '/x/web-interface/view': function (parsed) {
      assert.equal(parsed.searchParams.get('bvid'), 'BV1xx411c7mD');
      return jsonResponse({
        code: 0,
        data: {
          bvid: 'BV1xx411c7mD',
          title: '合集里的旧视频',
          pubdate: 50,
          stat: { view: 7, like: 2, reply: 1, coin: 1, favorite: 0, danmaku: 0 },
        },
      });
    },
  };
  const client = new BiliClient({
    fetchImpl: makeFetch(routes, calls),
    sleep: async () => {},
    now: () => 1700000000000,
    partialLimit: 5,
  });
  const result = await client.sync('123');
  assert.equal(result.videoCoverage, 'partial');
  assert.equal(result.source, 'series+view');
  assert.equal(result.videos.length, 1);
  assert.equal(result.videos[0].like, 2);
  assert.equal(result.videos[0].view, 7);
  assert.deepEqual(result.metrics, {
    fans: 100,
    following: 2,
    total_play: null,
    total_like: 777,
    total_comment: null,
    total_coin: null,
  });
  assert.equal(result.videoCount, 50);
  assert.ok(result.warnings.some((warning) => warning.includes('只取到最近 1 条')));
  assert.ok(result.warnings.some((warning) => warning.includes('已有数据不会被改小')));
  assert.ok(!calls.some((call) => call.path === '/x/space/upstat'), '不应调用已失效的 upstat');
});

test('BiliClient：手动 Cookie 优先，whoami 核对登录态', async () => {
  const calls = [];
  const routes = {
    '/x/web-interface/nav': {
      code: 0,
      data: { isLogin: true, uname: '观测员本人', mid: 1943358001, wbi_img: { img_url: WBI_IMG, sub_url: WBI_SUB } },
    },
  };
  const client = new BiliClient({
    fetchImpl: makeFetch(routes, calls),
    sleep: async () => {},
    now: () => 1700000000000,
    cookie: 'SESSDATA=abc123; bili_jct=def',
  });
  const me = await client.whoami();
  assert.deepEqual(me, { isLogin: true, uname: '观测员本人', mid: '1943358001' });
  assert.equal(calls.length, 1);
  assert.match(calls[0].headers.Cookie, /SESSDATA=abc123/);
  assert.ok(!calls.some((call) => call.path === '/x/frontend/finger/spi'), '有登录 Cookie 时不用再申请游客 buvid');

  // 未登录时 whoami 如实返回
  const guestCalls = [];
  const guest = new BiliClient({
    fetchImpl: makeFetch({ '/x/web-interface/nav': { code: -101, data: { isLogin: false } } }, guestCalls),
    sleep: async () => {},
  });
  const anon = await guest.whoami();
  assert.equal(anon.isLogin, false);

  // 清除 Cookie 后回到游客模式：不再带登录 Cookie，重新走游客 buvid
  client.setCookie('');
  await client.whoami();
  assert.ok(calls.some((call) => call.path === '/x/frontend/finger/spi'));
  const lastNav = [...calls].reverse().find((call) => call.path === '/x/web-interface/nav');
  assert.equal(lastNav.headers.Cookie, undefined);
});

test('BiliClient.sync：完整列表缺互动明细时逐条 view 补全，再汇总总量', async () => {
  const calls = [];
  const routes = {
    ...baseRoutes(),
    '/x/relation/stat': { code: 0, data: { follower: 39, following: 420 } },
    '/x/web-interface/card': cardPayload({ archiveCount: 2, likeNum: 395 }),
    '/x/space/wbi/arc/search': {
      code: 0,
      data: {
        page: { count: 2 },
        list: {
          vlist: [
            { bvid: 'BV1Y3f1YuEW3', title: '视频一', created: 100, play: 162, comment: 0, video_review: 0 },
            { bvid: 'BV1Mt4we2Eih', title: '视频二', created: 200, play: 14, comment: 0, video_review: 0 },
          ],
        },
      },
    },
    '/x/web-interface/view': function (parsed) {
      const bvid = parsed.searchParams.get('bvid');
      const stat = bvid === 'BV1Y3f1YuEW3'
        ? { view: 162, like: 4, reply: 0, coin: 0, favorite: 0, danmaku: 0 }
        : { view: 14, like: 3, reply: 0, coin: 1, favorite: 0, danmaku: 0 };
      return jsonResponse({ code: 0, data: { bvid, stat } });
    },
  };
  const client = new BiliClient({
    fetchImpl: makeFetch(routes, calls),
    sleep: async () => {},
    now: () => 1700000000000,
    cookie: 'SESSDATA=abc123',
  });
  const result = await client.sync('1943358001');
  assert.equal(result.videoCoverage, 'full');
  assert.equal(result.source, 'arc-search');
  assert.equal(result.videos.length, 2);
  const byBvid = Object.fromEntries(result.videos.map((video) => [video.bvid, video]));
  assert.equal(byBvid.BV1Y3f1YuEW3.like, 4);
  assert.equal(byBvid.BV1Mt4we2Eih.coin, 1);
  assert.deepEqual(result.metrics, {
    fans: 39,
    following: 420,
    total_play: 176,
    total_like: 7,
    total_comment: 0,
    total_coin: 1,
  });
  assert.deepEqual(result.warnings, []);
  assert.equal(calls.filter((call) => call.path === '/x/web-interface/view').length, 2);
  const arcCall = calls.find((call) => call.path === '/x/space/wbi/arc/search');
  assert.match(arcCall.headers.Cookie, /SESSDATA=abc123/);
});

test('BiliClient.sync：部分作品明细取不到时总量留空，总获赞回退资料卡', async () => {
  const routes = {
    ...baseRoutes(),
    '/x/relation/stat': { code: 0, data: { follower: 39, following: 420 } },
    '/x/web-interface/card': cardPayload({ archiveCount: 2, likeNum: 395 }),
    '/x/space/wbi/arc/search': {
      code: 0,
      data: {
        page: { count: 2 },
        list: {
          vlist: [
            { bvid: 'BV1Y3f1YuEW3', title: '视频一', created: 100, play: 162, comment: 0 },
            { bvid: 'BV1Mt4we2Eih', title: '视频二', created: 200, play: 14, comment: 0 },
          ],
        },
      },
    },
    '/x/web-interface/view': function (parsed) {
      if (parsed.searchParams.get('bvid') === 'BV1Y3f1YuEW3') {
        return jsonResponse({
          code: 0,
          data: { bvid: 'BV1Y3f1YuEW3', stat: { view: 162, like: 4, reply: 0, coin: 0, favorite: 0, danmaku: 0 } },
        });
      }
      return jsonResponse({ code: -352, message: '风控' });
    },
  };
  const client = new BiliClient({
    fetchImpl: makeFetch(routes),
    sleep: async () => {},
    now: () => 1700000000000,
  });
  const result = await client.sync('1943358001');
  assert.equal(result.videoCoverage, 'full');
  assert.equal(result.videos.find((video) => video.bvid === 'BV1Mt4we2Eih').like, null);
  assert.deepEqual(result.metrics, {
    fans: 39,
    following: 420,
    total_play: 176,
    total_like: 395,
    total_comment: 0,
    total_coin: null,
  });
  assert.ok(result.warnings.some((warning) => warning.includes('互动明细')));
});

test('BiliClient.sync：关系接口和资料卡都失败时抛出 BiliError', async () => {
  const calls = [];
  const routes = {
    ...baseRoutes(),
    '/x/relation/stat': { code: -404, message: '啥都木有' },
    '/x/web-interface/card': { code: -404, message: '啥都木有' },
  };
  const client = new BiliClient({
    fetchImpl: makeFetch(routes, calls),
    sleep: async () => {},
    now: () => 1700000000000,
  });
  await assert.rejects(() => client.sync('123'), (error) => {
    assert.ok(error instanceof BiliError);
    assert.equal(error.status, 502);
    return true;
  });
  // -404 属于明确的业务错误，不浪费重试；各调用一次即可。
  assert.equal(calls.filter((call) => call.path === '/x/relation/stat').length, 1);
  assert.equal(calls.filter((call) => call.path === '/x/web-interface/card').length, 1);
});

test('BiliClient.sync：资料卡失败但关系接口成功时仍记录粉丝与关注', async () => {
  const calls = [];
  const routes = {
    ...baseRoutes(),
    '/x/relation/stat': { code: 0, data: { follower: 88, following: 9 } },
    '/x/web-interface/card': { code: -404, message: '啥都木有' },
    '/x/space/wbi/arc/search': { code: -412, message: 'ban' },
    '/x/polymer/web-dynamic/v1/feed/space': { code: -352, message: 'risk' },
    '/x/polymer/web-space/seasons_series_list': { code: 0, data: { items_lists: { seasons_list: [] } } },
  };
  const client = new BiliClient({
    fetchImpl: makeFetch(routes, calls),
    sleep: async () => {},
    now: () => 1700000000000,
  });
  const result = await client.sync('123');
  assert.equal(result.profile, null);
  assert.equal(result.metrics.fans, 88);
  assert.equal(result.metrics.following, 9);
  assert.equal(result.metrics.total_play, null);
  assert.equal(result.metrics.total_like, null);
  assert.equal(result.videoCoverage, 'none');
  assert.ok(result.warnings.some((warning) => warning.includes('资料卡')));
  assert.ok(result.warnings.some((warning) => warning.includes('作品列表本次没有读取成功')));
});
