/* 云上观测站 · 前端交互与可视化
 * 所有观测数据都来自同源的本地服务；界面里的文本一律转义后再写入 innerHTML。
 */
(() => {
  'use strict';

  const DEMO_UID = 'demo';
  const THEME_KEY = 'cloud-observatory:theme';
  const OFFLINE_MESSAGE = '连不上本地服务了。请确认启动看板的窗口还开着，再刷新页面，或点这里重新连接。';
  const DEFAULT_UID_HELP = '在 B 站个人空间网址里就能找到，例如 <b>space.bilibili.com/546195</b>。数据只保存在这台电脑。';
  const MAX_IMPORT_BATCH = 5000;
  const MAX_FILE_BYTES = 5 * 1024 * 1024;
  const ECHARTS_SOURCES = [
    '/vendor/echarts.min.js',
    'https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.min.js',
    'https://unpkg.com/echarts@6.1.0/dist/echarts.min.js',
  ];

  const SOURCE_LABEL = {
    sync: '自动同步',
    manual: '手动补录',
    csv: 'CSV 导入',
    import: 'JSON 导入',
    demo: '示例',
  };

  const METRICS = [
    { key: 'fans', label: '粉丝', colorVar: '--coral' },
    { key: 'following', label: '关注', colorVar: '--butter' },
    { key: 'total_play', label: '总播放', colorVar: '--sky' },
    { key: 'total_like', label: '总点赞', colorVar: '--rose' },
    { key: 'total_comment', label: '总评论', colorVar: '--sage' },
    { key: 'total_coin', label: '总投币', colorVar: '--lilac' },
  ];
  const METRIC_BY_KEY = Object.fromEntries(METRICS.map((metric) => [metric.key, metric]));

  const VIDEO_METRICS = [
    { key: 'view', label: '播放', colorVar: '--sky' },
    { key: 'like', label: '点赞', colorVar: '--rose' },
    { key: 'reply', label: '评论', colorVar: '--sage' },
    { key: 'coin', label: '投币', colorVar: '--butter' },
    { key: 'favorite', label: '收藏', colorVar: '--lilac' },
  ];
  const VIDEO_METRIC_BY_KEY = Object.fromEntries(VIDEO_METRICS.map((metric) => [metric.key, metric]));

  const RANGE_TABS = [
    { value: 7, label: '近 7 次' },
    { value: 30, label: '近 30 次' },
    { value: 'all', label: '全部' },
  ];

  const state = {
    data: null,
    viewUid: DEMO_UID,
    isDemo: true,
    offline: false,
    dataError: null,
    isSyncing: false,
    syncMessage: '',
    theme: 'light',
    trendMetric: 'fans',
    trendRange: 30,
    rankingMetric: 'view',
    search: '',
    videoSort: 'pubdate',
    videoSortDir: 'desc',
    trackBvid: null,
    trackMetric: 'view',
    chartLoading: false,
    chartError: null,
    charts: {},
    resizePending: false,
    warnings: [],
    warningUid: null,
    csv: emptyCsvState(),
    json: emptyJsonState(),
    pendingConfirm: null,
    exportBusy: false,
    toasts: 0,
    auth: { saved: false, status: null, warning: '' },
  };

  const byId = (id) => document.getElementById(id);
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ESC_MAP[char]);
  const isNum = (value) => typeof value === 'number' && Number.isFinite(value);
  const isReducedMotion = () => {
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  };

  function emptyCsvState() {
    return {
      fileName: '',
      encoding: '',
      rows: null,
      headers: [],
      mapping: {},
      records: [],
      issues: [],
      skipped: 0,
      busy: false,
    };
  }

  function emptyJsonState() {
    return { fileName: '', records: [], issues: [], skipped: 0, busy: false };
  }

  function formatNumber(value) {
    if (!isNum(value)) return '—';
    return Math.round(value).toLocaleString('en-US');
  }

  function formatSigned(value) {
    if (!isNum(value)) return '—';
    if (value === 0) return '0';
    return (value > 0 ? '+' : '') + formatNumber(value);
  }

  function formatCompact(value) {
    if (!isNum(value)) return '—';
    const abs = Math.abs(value);
    if (abs >= 100000000) return (value / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
    if (abs >= 10000) return (value / 10000).toFixed(1).replace(/\.0$/, '') + '万';
    return formatNumber(value);
  }

  function shortDate(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return match ? `${match[2]}/${match[3]}` : String(iso || '');
  }

  function dateZh(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return match ? `${Number(match[2])} 月 ${Number(match[3])} 日` : String(iso || '—');
  }

  function fullDateZh(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return match ? `${match[1]} 年 ${Number(match[2])} 月 ${Number(match[3])} 日` : String(iso || '');
  }

  function formatStamp(value) {
    if (value == null || value === '') return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    try {
      const parts = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false,
      }).formatToParts(date);
      const pick = (type) => (parts.find((part) => part.type === type) || {}).value || '';
      return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`;
    } catch {
      return date.toLocaleString('zh-CN', { hour12: false });
    }
  }

  function formatDayValue(value) {
    if (isNum(value)) {
      const date = new Date(value < 1e12 ? value * 1000 : value);
      if (!Number.isNaN(date.getTime())) {
        try {
          const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
          const pick = (type) => (parts.find((part) => part.type === type) || {}).value || '';
          return `${pick('year')}-${pick('month')}-${pick('day')}`;
        } catch {
          return date.toISOString().slice(0, 10);
        }
      }
    }
    if (typeof value === 'string') {
      const iso = value.match(/^(\d{4}-\d{2}-\d{2})/);
      if (iso) return iso[1];
      const date = new Date(value);
      if (!Number.isNaN(date.getTime())) return formatDayValue(date.getTime());
    }
    return '—';
  }

  function truncate(value, max) {
    const chars = Array.from(String(value == null ? '' : value));
    return chars.length > max ? chars.slice(0, Math.max(1, max - 1)).join('') + '…' : chars.join('');
  }

  function sparklineSvg(values) {
    const nums = values.filter(isNum);
    if (!nums.length) {
      return '<svg viewBox="0 0 96 32" preserveAspectRatio="none" aria-hidden="true"><line x1="4" y1="16" x2="92" y2="16" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 4" opacity=".35"/></svg>';
    }
    let min = Math.min(...nums);
    let max = Math.max(...nums);
    if (min === max) {
      min -= 1;
      max += 1;
    }
    const width = 96;
    const height = 32;
    const pad = 4;
    const points = nums.map((value, index) => ({
      x: nums.length === 1 ? width / 2 : pad + (index / (nums.length - 1)) * (width - pad * 2),
      y: height - pad - ((value - min) / (max - min)) * (height - pad * 2),
    }));
    const line = points.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
    const last = points[points.length - 1];
    return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><path d="${line}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>${nums.length === 1 ? `<circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="2.6" fill="currentColor"/>` : ''}</svg>`;
  }

  function currentAccount() {
    if (state.isDemo) return getDemoAccount();
    if (!state.data || !state.data.accounts) return null;
    return state.data.accounts[state.viewUid] || null;
  }

  const shanghaiDayFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  });

  function shanghaiDate(date) {
    const parts = Object.fromEntries(shanghaiDayFormatter.formatToParts(date).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function shanghaiToday() {
    return shanghaiDate(new Date());
  }

  function shanghaiDaysAgo(daysAgo) {
    return shanghaiDate(new Date(Date.now() - daysAgo * 86400000));
  }

  let demoAccountCache = null;

  function getDemoAccount() {
    if (demoAccountCache) return demoAccountCache;
    const videoDefs = [
      { title: '为什么隔夜饭更适合做炒饭？米粒里的淀粉小秘密', daysAgo: 39, base: 186000, rates: { like: 0.096, reply: 0.008, coin: 0.041, favorite: 0.072 } },
      { title: '零失败舒芙蕾：蛋白霜到底要打到什么程度', daysAgo: 33, base: 124000, rates: { like: 0.102, reply: 0.012, coin: 0.038, favorite: 0.083 } },
      { title: '用一碗面讲清楚：面团为什么需要「醒一醒」', daysAgo: 27, base: 86500, rates: { like: 0.088, reply: 0.009, coin: 0.056, favorite: 0.094 } },
      { title: '同样是番茄炒蛋，先炒蛋和先炒番茄差在哪', daysAgo: 22, base: 74200, rates: { like: 0.094, reply: 0.016, coin: 0.027, favorite: 0.046 } },
      { title: '在家做酸奶，温度计比食谱更重要', daysAgo: 18, base: 59300, rates: { like: 0.083, reply: 0.011, coin: 0.035, favorite: 0.068 } },
      { title: '焦糖化 vs 美拉德：同一口甜香从哪来', daysAgo: 14, base: 44800, rates: { like: 0.111, reply: 0.014, coin: 0.064, favorite: 0.102 } },
      { title: '把豆腐煎得完整，其实只要少翻一次', daysAgo: 10, base: 32700, rates: { like: 0.078, reply: 0.007, coin: 0.022, favorite: 0.051 } },
      { title: '低温慢煮鸡胸肉：一块肉从干柴到多汁', daysAgo: 7, base: 24800, rates: { like: 0.071, reply: 0.006, coin: 0.019, favorite: 0.057 } },
      { title: '手冲咖啡为什么有酸有苦？一张图看懂萃取', daysAgo: 4, base: 15600, rates: { like: 0.089, reply: 0.010, coin: 0.031, favorite: 0.076 } },
      { title: '自制面包为什么第二天就变硬？', daysAgo: 2, base: 9200, rates: { like: 0.075, reply: 0.008, coin: 0.024, favorite: 0.043 } },
    ];
    const videoUniverse = videoDefs.map((definition, index) => ({
      ...definition,
      bvid: `BV1Demo${String(index + 1).padStart(3, '0')}`,
      pubdate: shanghaiDaysAgo(definition.daysAgo),
    }));
    const notes = {
      0: '从这一天开始，把厨房里的每一次实验记下来。',
      13: '一条关于番茄炒蛋的视频被更多人看见了。',
      29: '满一个月，继续慢慢记。',
    };
    const records = [];
    for (let i = 0; i < 30; i += 1) {
      const daysAgo = 29 - i;
      const date = shanghaiDaysAgo(daysAgo);
      const stamp = Date.parse(`${date}T21:30:00+08:00`);
      const videos = [];
      for (const definition of videoUniverse) {
        if (definition.pubdate > date) continue;
        const elapsed = Math.max(0, Math.round((Date.parse(`${date}T00:00:00+08:00`) - Date.parse(`${definition.pubdate}T00:00:00+08:00`)) / 86400000));
        const progress = Math.min(1, 0.2 + Math.sqrt(elapsed / 55) * 0.86);
        const view = Math.round(definition.base * progress * (1 + Math.sin((i + elapsed) * 0.45) * 0.008));
        videos.push({
          bvid: definition.bvid,
          title: definition.title,
          pubdate: definition.pubdate,
          view,
          like: Math.round(view * definition.rates.like),
          reply: Math.round(view * definition.rates.reply),
          coin: Math.round(view * definition.rates.coin),
          favorite: Math.round(view * definition.rates.favorite),
        });
      }
      const record = {
        date,
        ts: stamp,
        updatedAt: new Date(stamp).toISOString(),
        source: 'demo',
        fans: 8260 + Math.round(i * 520 + i * i * 19 + Math.sin(i * 0.8) * 165),
        following: 96 + Math.floor(i / 6) + (i > 20 ? 1 : 0),
        total_play: 960000 + i * 16500 + Math.round(Math.sin(i * 0.65) * 5200) + Math.max(0, i - 16) * 6800,
        total_like: 86000 + i * 2100 + Math.round(Math.sin(i * 0.55) * 620) + Math.max(0, i - 16) * 900,
        total_comment: 5800 + i * 160 + Math.round(Math.sin(i * 0.4) * 80) + Math.max(0, i - 16) * 75,
        total_coin: 21500 + i * 620 + Math.round(Math.sin(i * 0.5) * 240) + Math.max(0, i - 16) * 250,
        videos,
        videoCoverage: 'full',
        videoCount: videos.length,
      };
      if (notes[i]) record.note = notes[i];
      records.push(record);
    }
    demoAccountCache = {
      uid: DEMO_UID,
      profile: {
        name: '麦穗观察室',
        level: 5,
        avatar: '',
        sign: '把厨房当成小小的实验室，认真记录每一次好吃的发生。',
      },
      createdAt: records[0].ts,
      updatedAt: Date.now(),
      records,
    };
    return demoAccountCache;
  }

  function recordsAsc() {
    const account = currentAccount();
    const records = account && Array.isArray(account.records) ? account.records : [];
    return [...records].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }

  function computeDeltas(records) {
    return records.map((record, index) => {
      const previous = index > 0 ? records[index - 1] : null;
      const delta = {};
      const pct = {};
      for (const metric of METRICS) {
        const current = isNum(record[metric.key]) ? record[metric.key] : null;
        const old = previous && isNum(previous[metric.key]) ? previous[metric.key] : null;
        if (current == null || old == null) {
          delta[metric.key] = null;
          pct[metric.key] = null;
        } else {
          delta[metric.key] = current - old;
          pct[metric.key] = old > 0 ? ((current - old) / old) * 100 : null;
        }
      }
      return { record, previous, delta, pct };
    });
  }

  function getTrendSeries(records) {
    const metric = METRIC_BY_KEY[state.trendMetric] || METRIC_BY_KEY.fans;
    const all = records
      .filter((record) => isNum(record[metric.key]))
      .map((record) => ({ date: record.date, value: record[metric.key] }));
    const points = state.trendRange === 'all' ? all : all.slice(-state.trendRange);
    return { metric, all, points };
  }

  function resetViewPrefs() {
    state.trendMetric = 'fans';
    state.trendRange = 30;
    state.rankingMetric = 'view';
    state.search = '';
    state.videoSort = 'pubdate';
    state.videoSortDir = 'desc';
    state.trackBvid = null;
    state.trackMetric = 'view';
    const search = byId('videoSearch');
    if (search) search.value = '';
  }

  function parseHashIntoState() {
    const raw = String(location.hash || '').replace(/^#/, '');
    if (!raw || !raw.includes('=')) return;
    const params = new URLSearchParams(raw);
    const metric = params.get('metric');
    if (METRIC_BY_KEY[metric]) state.trendMetric = metric;
    const range = params.get('range');
    if (range === 'all') state.trendRange = 'all';
    else if (range === '7' || range === '30') state.trendRange = Number(range);
  }

  function writeHash() {
    if (!window.history || typeof history.replaceState !== 'function') return;
    const params = new URLSearchParams();
    params.set('metric', state.trendMetric);
    params.set('range', String(state.trendRange));
    try {
      history.replaceState(null, '', '#' + params.toString());
    } catch {
      /* 某些内嵌浏览器禁止改写地址，不影响看板。 */
    }
  }

  function applyTheme(theme, persist) {
    const next = theme === 'night' ? 'night' : 'light';
    state.theme = next;
    document.documentElement.setAttribute('data-theme', next);
    const button = byId('themeToggle');
    if (button) {
      const night = next === 'night';
      button.setAttribute('aria-label', night ? '切换到日间观测' : '切换到夜间观测');
      button.title = night ? '切换到日间观测' : '切换到夜间观测';
    }
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        /* 隐私模式可能禁用 localStorage。 */
      }
    }
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem(THEME_KEY);
    } catch {
      saved = null;
    }
    if (saved === 'light' || saved === 'night') {
      applyTheme(saved, false);
      return;
    }
    const prefersDark = (() => {
      try {
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      } catch {
        return false;
      }
    })();
    applyTheme(prefersDark ? 'night' : 'light', false);
  }

  function setOffline(flag, message) {
    state.offline = !!flag;
    const banner = byId('offlineBanner');
    const text = byId('offlineText');
    if (text) text.textContent = message || OFFLINE_MESSAGE;
    if (banner) banner.hidden = !flag;
  }

  function toast(message, kind) {
    const region = byId('toastRegion');
    if (!region) return;
    const type = ['success', 'error', 'warn', 'info'].includes(kind) ? kind : 'info';
    const icon = type === 'success' ? '#i-check' : type === 'error' || type === 'warn' ? '#i-alert' : '#i-info';
    const element = document.createElement('div');
    element.className = `toast toast-${type}`;
    element.setAttribute('role', type === 'error' ? 'alert' : 'status');
    element.innerHTML = `<svg class="icon" aria-hidden="true"><use href="${icon}"></use></svg><span class="toast-text">${esc(message)}</span><button type="button" class="toast-close" aria-label="关闭提示">×</button>`;
    region.appendChild(element);
    while (region.children.length > 4) region.firstElementChild.remove();
    state.toasts += 1;
    let timer = null;
    const remove = () => {
      if (!element.isConnected) return;
      element.classList.add('is-leaving');
      setTimeout(() => element.remove(), 240);
    };
    timer = setTimeout(remove, type === 'error' ? 9000 : type === 'warn' ? 7000 : 5200);
    const close = element.querySelector('.toast-close');
    if (close) {
      close.addEventListener('click', () => {
        clearTimeout(timer);
        remove();
      });
    }
  }

  function setBtnBusy(button, busy, busyLabel, idleLabel) {
    if (!button) return;
    button.disabled = !!busy;
    button.classList.toggle('is-busy', !!busy);
    button.setAttribute('aria-busy', busy ? 'true' : 'false');
    const label = button.querySelector('.btn-label');
    if (busyLabel && idleLabel) {
      if (label) label.textContent = busy ? busyLabel : idleLabel;
      else if (!button.querySelector('svg')) button.textContent = busy ? busyLabel : idleLabel;
    }
  }

  function setUidHelp(html) {
    const help = byId('uidHelp');
    if (!help) return;
    help.innerHTML = html;
    help.classList.remove('is-error');
  }

  function setUidError(message) {
    const help = byId('uidHelp');
    if (help) {
      help.textContent = message;
      help.classList.add('is-error');
    }
    const wrap = byId('uidInputWrap');
    if (wrap) wrap.classList.add('is-error');
  }

  function restoreUidHelp() {
    const help = byId('uidHelp');
    if (help) {
      help.innerHTML = DEFAULT_UID_HELP;
      help.classList.remove('is-error');
    }
    const wrap = byId('uidInputWrap');
    if (wrap) wrap.classList.remove('is-error');
  }

  function parseUidInput(value) {
    const raw = String(value == null ? '' : value).trim();
    if (/^\d{1,20}$/.test(raw)) return raw;
    const space = raw.match(/(?:space\.bilibili\.com|bilibili\.com\/space)\/(\d{1,20})/i);
    if (space) return space[1];
    const mid = raw.match(/[?&]mid=(\d{1,20})/i);
    if (mid) return mid[1];
    return null;
  }

  function prefersHash() {
    return false;
  }

  function focusUidEntry(message) {
    const overview = byId('overview');
    if (overview) overview.scrollIntoView({ behavior: isReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    const focus = () => {
      const input = byId('uidInput');
      if (!input) return;
      try {
        input.focus({ preventScroll: true });
        input.select();
      } catch {
        input.focus();
      }
    };
    if (isReducedMotion()) focus();
    else setTimeout(focus, 360);
    if (message) toast(message, 'info');
  }

  function updateSyncState() {
    const element = byId('syncState');
    if (!element) return;
    if (state.isSyncing) {
      element.textContent = state.syncMessage || '正在读取公开数据，稍等一下…';
      element.className = 'sync-state';
      return;
    }
    if (state.offline) {
      element.textContent = state.dataError
        ? state.dataError
        : '本地服务没连上，当前显示的仍是已读到的内容。';
      element.className = 'sync-state is-error';
      return;
    }
    if (state.dataError) {
      element.textContent = state.dataError;
      element.className = 'sync-state is-error';
      return;
    }
    if (state.syncError) {
      element.textContent = state.syncError;
      element.className = 'sync-state is-error';
      return;
    }
    element.textContent = '';
    element.className = 'sync-state';
  }

  function updateSyncButtonMode() {
    const syncButton = byId('syncBtn');
    if (!syncButton) return;
    if (state.isSyncing) {
      syncButton.disabled = true;
      return;
    }
    if (state.isDemo) {
      syncButton.disabled = false;
      syncButton.title = '';
      const label = syncButton.querySelector('.btn-label');
      if (label) label.textContent = '开始记录自己的 UP 主';
      return;
    }
    const disabled = state.offline || !!state.dataError || !currentAccount();
    syncButton.disabled = disabled;
    syncButton.title = state.offline ? '本地服务没连上，暂时不能同步' : '';
    const label = syncButton.querySelector('.btn-label');
    if (label) label.textContent = '收下今天的记录';
  }

  function renderProfile(account, records) {
    const name = account ? String((account.profile && account.profile.name) || `UID ${account.uid}`) : '等待第一位观测对象';
    const avatar = byId('profileAvatar');
    const fallback = byId('avatarFallback');
    const nameElement = byId('profileName');
    if (nameElement) nameElement.textContent = name;
    if (fallback) fallback.textContent = Array.from(name)[0] || '云';
    const avatarUrl = account && account.profile ? String(account.profile.face || account.profile.avatar || '') : '';
    if (avatar && fallback) {
      if (avatarUrl && avatar.dataset.failedSrc !== avatarUrl) {
        avatar.src = avatarUrl;
        avatar.alt = `${name} 的头像`;
        avatar.hidden = false;
        fallback.hidden = true;
      } else {
        avatar.hidden = true;
        fallback.hidden = false;
      }
    }

    const level = byId('profileLevel');
    if (level) {
      const levelValue = account && account.profile ? account.profile.level : null;
      if (levelValue != null && String(levelValue).trim() !== '') {
        level.textContent = /^lv/i.test(String(levelValue)) ? String(levelValue) : `Lv.${levelValue}`;
        level.hidden = false;
      } else {
        level.hidden = true;
      }
    }
    const demoTag = byId('demoTag');
    if (demoTag) demoTag.hidden = !state.isDemo;

    const sign = byId('profileSign');
    if (sign) {
      sign.textContent = account && account.profile && account.profile.sign
        ? String(account.profile.sign)
        : account ? '这位 UP 主还没有留下签名。' : '输入一个 B 站 UID，开始记录属于自己的成长曲线。';
    }
    const uid = byId('profileUid');
    if (uid) uid.textContent = account ? `UID ${account.uid}` : 'UID 等待输入';
    const archive = byId('profileArchive');
    if (archive) archive.textContent = account ? (records.length ? `档案里记着 ${records.length} 天` : '档案还是空的') : '档案还没有建立';
    const latest = records.length ? records[records.length - 1] : null;
    const updated = byId('profileUpdated');
    if (updated) updated.textContent = `最近更新 ${latest ? formatStamp(latest.updatedAt || latest.ts || latest.date) : '—'}`;
    const lastSync = byId('lastSyncValue');
    if (lastSync) lastSync.textContent = latest ? fullDateZh(latest.date) : '—';
    const days = byId('daysCount');
    if (days) days.textContent = latest ? `共记下 ${records.length} 天观测` : '还没有读数';
    updateSyncState();
    updateSyncButtonMode();
  }

  function renderAlert(account, records) {
    const box = byId('alertBox');
    if (!box) return;
    const auth = state.auth || { saved: false, status: null, warning: '' };
    const signedIn = !!(auth.status && auth.status.isLogin);
    const canShow = !!account && !state.isDemo && !state.offline && !state.isSyncing;
    const syncAction = '<button type="button" class="btn btn-primary btn-sm" data-alert-action="sync">立即同步</button>';
    const authAction = '<button type="button" class="btn btn-soft btn-sm" data-alert-action="auth">更新登录</button>';
    let alert = null;

    if (canShow && state.syncError) {
      alert = {
        title: '这次没有取到数据',
        body: esc(state.syncError),
        actions: auth.saved && !signedIn ? `${syncAction}${authAction}` : syncAction,
      };
    } else if (canShow && auth.saved && !signedIn) {
      const message = auth.warning || '已保存的登录 Cookie 失效了，当前只能读取公开数据，作品列表和总量可能不全。';
      const expired = message.includes('失效');
      alert = {
        title: expired ? 'B 站登录已失效' : 'B 站登录状态没核对成功',
        body: `${esc(message)}${expired ? ' 到 B 站重新登录后，把新的 Cookie 粘贴到「登录状态」里即可。' : ''}`,
        actions: authAction,
      };
    } else if (canShow) {
      const today = shanghaiToday();
      const latest = records.length ? records[records.length - 1] : null;
      const latestDate = latest ? latest.date : '';
      if (latestDate !== today) {
        const dayLabel = `${Number(today.slice(5, 7))} 月 ${Number(today.slice(8, 10))} 日`;
        const hint = latestDate
          ? `最近一次记录停在 ${fullDateZh(latestDate)}。`
          : '这个账号还没有任何记录。';
        alert = {
          title: `今天（${dayLabel}）还没有收集数据`,
          body: `${esc(hint)} 点「立即同步」把今天的读数收进来；如果登录已过期，会在这里提示你更新 Cookie。`,
          actions: syncAction,
        };
      }
    }

    if (!alert) {
      box.hidden = true;
      box.innerHTML = '';
      box.onclick = null;
      return;
    }
    box.hidden = false;
    box.innerHTML =
      `<div class="notice-title"><svg class="icon" aria-hidden="true"><use href="#i-info"></use></svg>${esc(alert.title)}</div>` +
      `<p>${alert.body}</p>` +
      `<div class="alert-actions">${alert.actions}</div>`;
    box.onclick = (event) => {
      const button = event.target && event.target.closest ? event.target.closest('[data-alert-action]') : null;
      if (!button) return;
      if (button.dataset.alertAction === 'sync') runSync();
      else if (button.dataset.alertAction === 'auth') openAuthDialog();
    };
  }

  function renderWarnings(records) {
    const box = byId('warningBox');
    if (!box) return;
    const items = [];
    if (state.warnings && state.warnings.length && state.warningUid === state.viewUid) {
      items.push(...state.warnings.map(String));
    }
    const latest = records.length ? records[records.length - 1] : null;
    if (latest && latest.source === 'sync' && latest.videoCoverage && latest.videoCoverage !== 'full') {
      const errors = Array.isArray(latest.errors) ? latest.errors.map(String) : [];
      let text = latest.videoCoverage === 'partial'
        ? '本次自动同步只取到了部分数据：缺失的指标保持为空，不会被当作 0，旧记录里的数字也不会被清掉。'
        : '本次自动同步没有取到作品列表，只拿到粉丝等公开指标：缺失的指标保持为空，不会被当作 0，旧记录里的数字也不会被清掉。';
      if (errors.length) text += ` 接口提示：${errors.slice(0, 2).join('；')}${errors.length > 2 ? ` 等 ${errors.length} 项` : ''}。`;
      items.push(text);
    }
    const unique = [...new Set(items.filter(Boolean))];
    if (!unique.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    box.innerHTML = `<div class="notice-title"><svg class="icon" aria-hidden="true"><use href="#i-info"></use></svg>部分数据这次没有取到</div><ul>${unique.map((text) => `<li>${esc(text)}</li>`).join('')}</ul>`;
  }

  function renderKpi(account, records, deltas) {
    const grid = byId('kpiGrid');
    if (!grid) return;
    if (!account) {
      grid.innerHTML = '<div class="chart-empty" style="position:static;grid-column:1/-1;min-height:180px"><b>还没有核心指标</b><span>输入 UID 并完成第一次同步后，这里会出现六张指标卡。</span></div>';
      return;
    }
    const latest = records.length ? records[records.length - 1] : null;
    const lastDelta = deltas.length ? deltas[deltas.length - 1].delta : {};
    grid.innerHTML = METRICS.map((metric) => {
      const current = latest && isNum(latest[metric.key]) ? latest[metric.key] : null;
      const delta = current != null && lastDelta[metric.key] != null ? lastDelta[metric.key] : null;
      const hasPrevious = !!(latest && lastDelta[metric.key] != null);
      let numberClass = '';
      if (current == null) numberClass = ' is-empty';
      else if (String(Math.round(current)).length > 11) numberClass = ' is-long';
      let deltaClass = 'is-neutral';
      let deltaText = '—';
      let deltaLabel = '暂无读数';
      if (current != null) {
        if (!hasPrevious) {
          deltaLabel = latest && records.length === 1 ? '第一次读数' : '没有上期可比';
        } else if (delta === 0) {
          deltaLabel = '与上次持平';
          deltaText = '0';
        } else {
          deltaClass = delta > 0 ? 'is-up' : 'is-down';
          deltaText = formatSigned(delta);
          deltaLabel = delta > 0 ? '较上次' : '较上次';
        }
      }
      const values = records.map((record) => (isNum(record[metric.key]) ? record[metric.key] : null));
      return `<article class="kpi-card" style="--k-accent:var(${metric.colorVar});--k-soft:var(${metric.colorVar}-soft)">
        <div class="kpi-head">
          <span class="kpi-icon"><svg class="icon" aria-hidden="true"><use href="#${metric.key === 'fans' ? 'i-users' : metric.key === 'following' ? 'i-user-plus' : metric.key === 'total_play' ? 'i-play' : metric.key === 'total_like' ? 'i-heart' : metric.key === 'total_comment' ? 'i-comment' : 'i-coin'}"></use></svg></span>
          <span class="kpi-name">${esc(metric.label)}</span>
          <span class="kpi-spark" aria-hidden="true">${sparklineSvg(values)}</span>
        </div>
        <strong class="kpi-num${numberClass}">${current == null ? '—' : esc(formatNumber(current))}</strong>
        <div class="kpi-foot">
          <span class="kpi-delta ${deltaClass}">
            <span class="kpi-delta-num">${esc(deltaText)}</span>
            <span class="kpi-delta-label">${esc(deltaLabel)}</span>
          </span>
          <span class="kpi-latest">${latest ? `截至 ${esc(shortDate(latest.date))}` : '暂无观测日'}</span>
        </div>
      </article>`;
    }).join('');
  }

  function renderTrendMeta(account, records) {
    const { metric, points } = getTrendSeries(records);
    const summary = byId('trendSummary');
    if (summary) {
      if (!account && !points.length) summary.textContent = '把每个观测日连起来，看看哪一天悄悄多了一点。';
      else if (!points.length) summary.textContent = `还没有「${metric.label}」的有效读数；补录一笔，或者等下一次同步。`;
      else if (points.length === 1) summary.textContent = `正在看「${metric.label}」，目前只有 1 个有效读数，下一次观测后就能比较变化。`;
      else summary.textContent = `正在看「${metric.label}」在${state.trendRange === 'all' ? '全部观测' : `最近 ${points.length} 次有效观测`}里的变化。`;
    }
    const current = points.length ? points[points.length - 1].value : null;
    const first = points.length ? points[0].value : null;
    const values = points.map((point) => point.value);
    const currentEl = byId('trendCurrent');
    if (currentEl) currentEl.textContent = current == null ? '—' : formatNumber(current);
    const deltaEl = byId('trendDelta');
    if (deltaEl) {
      deltaEl.textContent = current == null || first == null || points.length < 2 ? '—' : formatSigned(current - first);
      deltaEl.style.color = current != null && first != null && points.length > 1 && current !== first
        ? (current > first ? 'var(--success)' : 'var(--danger)')
        : '';
    }
    const peakEl = byId('trendPeak');
    if (peakEl) peakEl.textContent = values.length ? formatNumber(Math.max(...values)) : '—';
  }

  function renderMetricPills() {
    const container = byId('metricPills');
    if (container) {
      container.innerHTML = METRICS.map((metric) => {
        const active = state.trendMetric === metric.key;
        return `<button type="button" data-metric="${metric.key}" class="${active ? 'is-active' : ''}" style="--pill-color:var(${metric.colorVar})" aria-pressed="${active ? 'true' : 'false'}">${esc(metric.label)}</button>`;
      }).join('');
    }
    const rangeTabs = byId('rangeTabs');
    if (rangeTabs) {
      rangeTabs.querySelectorAll('button[data-range]').forEach((button) => {
        const active = String(button.dataset.range) === String(state.trendRange);
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
    const videoPills = byId('videoMetricPills');
    if (videoPills) {
      videoPills.innerHTML = VIDEO_METRICS.map((metric) => {
        const active = state.rankingMetric === metric.key;
        return `<button type="button" data-vmetric="${metric.key}" class="${active ? 'is-active' : ''}" style="--pill-color:var(${metric.colorVar})" aria-pressed="${active ? 'true' : 'false'}">${esc(metric.label)}</button>`;
      }).join('');
    }
  }

  function videoUrl(video) {
    if (!video) return '';
    if (state.isDemo) return `https://search.bilibili.com/all?keyword=${encodeURIComponent(String(video.title || '美食'))}`;
    return `https://www.bilibili.com/video/${encodeURIComponent(String(video.bvid || ''))}`;
  }

  function filteredVideos(videos) {
    let list = Array.isArray(videos) ? [...videos] : [];
    const query = state.search.trim().toLowerCase();
    if (query) {
      list = list.filter((video) => String(video.title || '').toLowerCase().includes(query) || String(video.bvid || '').toLowerCase().includes(query));
    }
    const key = state.videoSort;
    const valueOf = (video) => {
      if (!video) return null;
      if (key === 'pubdate') {
        const stamp = Date.parse(`${video.pubdate || ''}T00:00:00+08:00`);
        return Number.isFinite(stamp) ? stamp : null;
      }
      return isNum(video[key]) ? video[key] : null;
    };
    list.sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return state.videoSortDir === 'asc' ? av - bv : bv - av;
    });
    return list;
  }

  function renderLibrary(account, records) {
    const latest = records.length ? records[records.length - 1] : null;
    const videos = latest && Array.isArray(latest.videos) ? latest.videos : [];
    const filtered = filteredVideos(videos);
    const desc = byId('libraryDesc');
    if (desc) {
      desc.textContent = videos.length
        ? `当前快照里的 ${videos.length} 条作品 · 点击标题去 B 站${state.isDemo ? '搜一搜' : '看一看'}。`
        : '点击标题去 B 站看一看。';
    }
    document.querySelectorAll('.sort-btn').forEach((button) => {
      const active = button.dataset.sort === state.videoSort;
      button.classList.toggle('is-sorted', active);
      button.classList.toggle('is-desc', active && state.videoSortDir === 'desc');
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
      const th = button.closest('th');
      if (th) {
        if (active) th.setAttribute('aria-sort', state.videoSortDir === 'asc' ? 'ascending' : 'descending');
        else th.removeAttribute('aria-sort');
      }
    });
    const tbody = byId('videoTableBody');
    if (!tbody) return;
    const scroll = tbody.closest('.table-scroll');
    const empty = byId('libraryEmpty');
    const foot = byId('libraryFoot');
    if (!videos.length) {
      tbody.innerHTML = '';
      if (scroll) scroll.hidden = true;
      if (empty) {
        empty.hidden = false;
        empty.innerHTML = '<b>作品小档案馆还是空的</b><span>收下一次今天的记录后，最近发布的作品会出现在这里。</span>';
      }
      if (foot) foot.innerHTML = '';
      return;
    }
    if (!filtered.length) {
      tbody.innerHTML = '';
      if (scroll) scroll.hidden = true;
      if (empty) {
        empty.hidden = false;
        empty.innerHTML = `<b>没有找到匹配的作品</b><span>作品里有 ${videos.length} 条，换个关键词试试，或者清空搜索框。</span>`;
      }
      if (foot) foot.innerHTML = `<span>搜索「${esc(truncate(state.search.trim(), 24))}」</span><span>0 / ${videos.length} 条作品</span>`;
      return;
    }
    if (scroll) scroll.hidden = false;
    if (empty) {
      empty.hidden = true;
      empty.innerHTML = '';
    }
    const partial = latest.videoCoverage === 'partial';
    tbody.innerHTML = filtered.map((video) => {
      const title = String(video.title || video.bvid || '未命名作品');
      const href = videoUrl(video);
      const titleHtml = href
        ? `<a class="video-title" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}">${esc(title)}<svg class="icon" aria-hidden="true"><use href="#i-arrow-up-right"></use></svg></a>`
        : `<span class="video-title">${esc(title)}</span>`;
      return `<tr>
        <td class="col-title">${titleHtml}<div class="video-meta"><span>${esc(video.bvid || '—')}</span>${partial ? '<span class="tag-partial" title="作品列表没有取全，单个作品的互动数据可能还在变化">仅部分作品</span>' : ''}</div></td>
        <td class="col-date">${esc(shortDate(video.pubdate))}</td>
        <td class="col-num">${isNum(video.view) ? esc(formatNumber(video.view)) : '—'}</td>
        <td class="col-num">${isNum(video.like) ? esc(formatNumber(video.like)) : '—'}</td>
        <td class="col-num">${isNum(video.reply) ? esc(formatNumber(video.reply)) : '—'}</td>
        <td class="col-num">${isNum(video.coin) ? esc(formatNumber(video.coin)) : '—'}</td>
        <td class="col-num">${isNum(video.favorite) ? esc(formatNumber(video.favorite)) : '—'}</td>
      </tr>`;
    }).join('');
    if (foot) {
      foot.innerHTML = `<span>${state.search.trim() ? `找到 ${filtered.length} / ${videos.length} 条作品` : `共 ${filtered.length} 条作品`}</span><span>截至 ${esc(fullDateZh(latest.date))} 的作品快照</span>`;
    }
  }

  function renderJournal(account, records) {
    const deltas = computeDeltas(records);
    const tbody = byId('journalBody');
    if (!tbody) return;
    const scroll = tbody.closest('.table-scroll');
    const empty = byId('journalEmpty');
    const foot = byId('journalFoot');
    if (!records.length) {
      tbody.innerHTML = '';
      if (scroll) scroll.hidden = true;
      if (empty) {
        empty.hidden = false;
        empty.innerHTML = `<b>观测日志还是空的</b><span>${state.isDemo ? '示例数据会在你开始记录自己的 UP 主后换下。' : '收下第一条记录，或者从补录、导入开始。'}</span>`;
      }
      if (foot) foot.textContent = '还没有观测记录';
      return;
    }
    const deleteDisabled = state.isDemo || state.offline || !!state.dataError || !account || state.isSyncing;
    const deleteTitle = state.isDemo
      ? '示例记录不会写进你的本机档案'
      : state.isSyncing
        ? '正在同步，等这一轮结束再删除'
        : state.offline
          ? '本地服务没连上，暂时不能删除记录'
          : '删除这一天的观测记录';
    const numberCell = (value) => (isNum(value) ? `<td>${esc(formatNumber(value))}</td>` : '<td class="j-empty">—</td>');
    const deltaCell = (value, label) => {
      if (value == null) return `<td><span class="j-muted" title="${esc(label)}">—</span></td>`;
      if (value === 0) return `<td><span class="j-muted" title="${esc(label)}">0</span></td>`;
      return `<td><span class="j-delta ${value > 0 ? 'is-up' : 'is-down'}" title="${esc(label)}">${esc(formatSigned(value))}</span></td>`;
    };
    tbody.innerHTML = [...deltas].reverse().map(({ record, delta }) => {
      const sourceKey = SOURCE_LABEL[record.source] ? record.source : 'manual';
      const sourceLabel = SOURCE_LABEL[record.source] || '手动补录';
      return `<tr>
        <td><span class="j-date">${esc(record.date)}</span>${record.note ? `<span class="journal-note">${esc(record.note)}</span>` : ''}</td>
        ${numberCell(record.fans)}
        ${deltaCell(delta.fans, '较上一观测日')}
        ${numberCell(record.total_play)}
        ${deltaCell(delta.total_play, '较上一观测日')}
        ${numberCell(record.total_like)}
        ${numberCell(record.total_comment)}
        ${numberCell(record.total_coin)}
        <td><span class="source-tag source-${sourceKey}">${esc(sourceLabel)}</span></td>
        <td><button type="button" class="del-btn js-delete-record" data-date="${esc(record.date)}" aria-label="删除 ${esc(record.date)} 的观测记录" title="${esc(deleteTitle)}"${deleteDisabled ? ' disabled' : ''}><svg class="icon" aria-hidden="true"><use href="#i-trash"></use></svg></button></td>
      </tr>`;
    }).join('');
    if (scroll) scroll.hidden = false;
    if (empty) {
      empty.hidden = true;
      empty.innerHTML = '';
    }
    if (foot) foot.textContent = `共 ${records.length} 天观测 · 最近一次 ${fullDateZh(records[records.length - 1].date)}`;
  }

  function renderAdvanced(account, records) {
    const panel = byId('advancedPanel');
    const hint = byId('advancedHint');
    if (hint) hint.textContent = panel && panel.open ? '收起' : '展开看看';
    const select = byId('trackVideoSelect');
    const metricSelect = byId('trackMetricSelect');
    const seen = new Map();
    for (const record of [...records].reverse()) {
      const videos = Array.isArray(record.videos) ? record.videos : [];
      for (const video of videos) {
        if (video && video.bvid && !seen.has(video.bvid)) seen.set(video.bvid, video.title || video.bvid);
      }
    }
    if (state.trackBvid && !seen.has(state.trackBvid)) state.trackBvid = null;
    if (!state.trackBvid && seen.size) state.trackBvid = seen.keys().next().value;
    if (select) {
      if (!seen.size) select.innerHTML = '<option value="">暂无作品可追踪</option>';
      else select.innerHTML = [...seen.entries()].map(([bvid, title]) => `<option value="${esc(bvid)}">${esc(truncate(title, 42))}</option>`).join('');
      select.value = state.trackBvid || '';
      select.disabled = !seen.size;
    }
    if (metricSelect) {
      metricSelect.value = state.trackMetric;
      metricSelect.disabled = !seen.size;
    }
  }

  function trackPoints(records, bvid, metricKey) {
    if (!bvid) return [];
    const points = [];
    for (const record of records) {
      const videos = Array.isArray(record.videos) ? record.videos : [];
      const video = videos.find((item) => item && item.bvid === bvid);
      if (video && isNum(video[metricKey])) points.push({ date: record.date, value: video[metricKey], title: video.title || bvid });
    }
    return points;
  }

  function readPalette() {
    const styles = getComputedStyle(document.documentElement);
    const read = (name, fallback) => {
      const value = styles.getPropertyValue(name).trim();
      return value || fallback;
    };
    return {
      ink: read('--ink', '#263D36'),
      inkSoft: read('--ink-soft', '#4F635B'),
      muted: read('--muted', '#6F7F77'),
      grid: read('--grid', 'rgba(47, 74, 63, 0.08)'),
      card: read('--card', '#FFFDF8'),
      bgSoft: read('--bg-soft', '#F3EDE1'),
      line: read('--line-strong', 'rgba(47, 74, 63, 0.19)'),
      tooltipBg: read('--tooltip-bg', '#FFFDF8'),
      tooltipBorder: read('--tooltip-border', 'rgba(47, 74, 63, 0.16)'),
      coral: read('--coral', '#E47C66'),
      sky: read('--sky', '#6AAEDB'),
      rose: read('--rose', '#D88AA2'),
      butter: read('--butter', '#E8BE55'),
      lilac: read('--lilac', '#9E88D3'),
      sage: read('--sage', '#7AA68C'),
    };
  }

  function hexToRgba(color, alpha) {
    const match = /^#([0-9a-f]{6})$/i.exec(String(color || '').trim());
    if (!match) return color;
    const value = parseInt(match[1], 16);
    const red = (value >> 16) & 255;
    const green = (value >> 8) & 255;
    const blue = value & 255;
    return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
  }

  function clearChart(id) {
    const chart = state.charts[id];
    if (chart) chart.clear();
  }

  function setChartEmpty(id, title, text, retry) {
    const box = byId(id);
    if (!box) return;
    box.hidden = false;
    box.innerHTML = `<b>${esc(title)}</b><span>${esc(text)}</span>${retry ? '<button type="button" class="btn btn-soft btn-sm js-retry-echarts">重新加载图表</button>' : ''}`;
  }

  function hideChartEmpty(id) {
    const box = byId(id);
    if (!box) return;
    box.hidden = true;
    box.innerHTML = '';
  }

  function initChart(id) {
    const element = byId(id);
    if (!element || !window.echarts) return null;
    let chart = window.echarts.getInstanceByDom(element);
    if (!chart) chart = window.echarts.init(element, null, { renderer: 'canvas' });
    state.charts[id] = chart;
    return chart;
  }

  function baseChartText(palette) {
    return { color: palette.muted, fontSize: 11, fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' };
  }

  function chartTooltip(palette) {
    return {
      trigger: 'axis',
      confine: true,
      backgroundColor: palette.tooltipBg,
      borderColor: palette.tooltipBorder,
      borderWidth: 1,
      padding: [9, 12],
      textStyle: { color: palette.ink, fontSize: 12, fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' },
      extraCssText: 'border-radius:12px;box-shadow:0 8px 24px rgba(38,61,54,.13);',
      axisPointer: { type: 'line', lineStyle: { color: palette.line, width: 1, type: 'dashed' } },
    };
  }

  function chartGrid(palette, overrides) {
    return {
      left: 12, right: 16, top: 18, bottom: 10, containLabel: true,
      ...(overrides || {}),
    };
  }

  function renderTrendChart(palette) {
    const chart = initChart('trendChart');
    if (!chart) return;
    const { metric, all, points } = getTrendSeries(recordsAsc());
    if (!all.length) {
      clearChart('trendChart');
      setChartEmpty('trendEmpty', '还没有可以连成线的数据', state.isDemo ? '示例档案里也没有这个指标；可以补录或导入，把这条线补起来。' : '先收下一次今天的记录，第一条曲线就会出现在这里。');
      return;
    }
    hideChartEmpty('trendEmpty');
    const color = palette[metric.colorVar.replace(/^--/, '')] || palette.coral;
    const reduced = isReducedMotion();
    const axisText = baseChartText(palette);
    const firstDate = fullDateZh(points[0].date);
    const lastDate = fullDateZh(points[points.length - 1].date);
    const label = `趋势图：${metric.label}，${firstDate} 到 ${lastDate}，共 ${points.length} 个观测点`;
    const chartEl = byId('trendChart');
    if (chartEl) chartEl.setAttribute('aria-label', label);
    chart.setOption({
      animation: !reduced,
      animationDuration: 480,
      textStyle: { fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' },
      grid: chartGrid(palette),
      tooltip: {
        ...chartTooltip(palette),
        formatter: (params) => {
          const point = params && params[0];
          if (!point) return '';
          const datum = point.data || {};
          return `<div style="font-weight:600;margin-bottom:3px">${esc(fullDateZh(datum.date || point.axisValue))}</div><div style="display:flex;align-items:center;gap:6px"><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${esc(color)}"></span><span>${esc(metric.label)}</span><b style="margin-left:12px">${esc(formatNumber(point.value))}</b></div>`;
        },
      },
      xAxis: {
        type: 'category',
        boundaryGap: points.length <= 1,
        data: points.map((point) => point.date),
        axisLine: { lineStyle: { color: palette.line } },
        axisTick: { show: false },
        axisLabel: {
          ...axisText,
          margin: 12,
          formatter: (value) => shortDate(value),
          hideOverlap: true,
        },
      },
      yAxis: {
        type: 'value',
        scale: true,
        splitNumber: 4,
        axisLabel: { ...axisText, formatter: (value) => formatCompact(value) },
        splitLine: { lineStyle: { color: palette.grid, type: 'dashed' } },
      },
      series: [{
        name: metric.label,
        type: 'line',
        data: points.map((point) => ({ value: point.value, date: point.date })),
        smooth: 0.32,
        showSymbol: points.length <= 20,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: { width: 3, color, cap: 'round', join: 'round' },
        itemStyle: { color, borderColor: palette.card, borderWidth: 2 },
        areaStyle: {
          color: new window.echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: hexToRgba(color, 0.25) },
            { offset: 1, color: hexToRgba(color, 0.01) },
          ]),
        },
        emphasis: { focus: 'series', scale: 1.2 },
      }],
    }, true);
  }

  function renderRankingChart(palette) {
    const chart = initChart('rankingChart');
    if (!chart) return;
    const records = recordsAsc();
    const latest = records.length ? records[records.length - 1] : null;
    const videos = latest && Array.isArray(latest.videos) ? latest.videos : [];
    const metric = VIDEO_METRIC_BY_KEY[state.rankingMetric] || VIDEO_METRIC_BY_KEY.view;
    const ranked = videos
      .filter((video) => video && isNum(video[metric.key]))
      .sort((a, b) => b[metric.key] - a[metric.key])
      .slice(0, 8)
      .reverse();
    const desc = byId('rankingDesc');
    if (desc) {
      desc.textContent = ranked.length
        ? `按${metric.label}排序的前 ${ranked.length} 条作品 · 截至 ${shortDate(latest.date)}`
        : '哪一条作品，被更多人看见了？';
    }
    if (!ranked.length) {
      clearChart('rankingChart');
      if (!videos.length) setChartEmpty('rankingEmpty', '还没有作品可以排队', '今天的作品列表还没读到。下次同步会重点补齐它。');
      else setChartEmpty('rankingEmpty', `这批作品还没有「${metric.label}」读数`, '换一个指标看看，或者等下一次同步补齐。');
      return;
    }
    hideChartEmpty('rankingEmpty');
    const color = palette[metric.colorVar.replace(/^--/, '')] || palette.sky;
    const axisText = baseChartText(palette);
    const chartEl = byId('rankingChart');
    if (chartEl) chartEl.setAttribute('aria-label', `作品${metric.label}排行，前 ${ranked.length} 条`);
    chart.setOption({
      animation: !isReducedMotion(),
      animationDuration: 460,
      textStyle: { fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' },
      grid: { left: 8, right: 50, top: 8, bottom: 4, containLabel: true },
      tooltip: {
        ...chartTooltip(palette),
        formatter: (params) => {
          const point = params && params[0];
          const datum = point && point.data;
          if (!datum) return '';
          return `<div style="max-width:250px;white-space:normal;font-weight:600;line-height:1.5;margin-bottom:4px">${esc(datum.title || '')}</div><div style="display:flex;align-items:center;gap:6px"><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${esc(color)}"></span><span>${esc(metric.label)}</span><b style="margin-left:12px">${esc(formatNumber(datum.value))}</b></div>`;
        },
      },
      xAxis: {
        type: 'value',
        splitNumber: 3,
        axisLabel: { ...axisText, formatter: (value) => formatCompact(value) },
        splitLine: { lineStyle: { color: palette.grid, type: 'dashed' } },
        axisLine: { show: false },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'category',
        data: ranked.map((video) => truncate(video.title || video.bvid || '未命名作品', 16)),
        axisLabel: { ...axisText, margin: 10, width: 134, overflow: 'truncate', interval: 0, color: palette.inkSoft },
        axisLine: { lineStyle: { color: palette.line } },
        axisTick: { show: false },
      },
      series: [{
        name: metric.label,
        type: 'bar',
        barWidth: 13,
        showBackground: true,
        backgroundStyle: { color: palette.bgSoft, borderRadius: 8 },
        data: ranked.map((video) => ({
          value: video[metric.key],
          bvid: video.bvid,
          title: video.title || video.bvid || '',
          pubdate: video.pubdate,
        })),
        itemStyle: {
          color: new window.echarts.graphic.LinearGradient(0, 0, 1, 0, [
            { offset: 0, color: hexToRgba(color, 0.55) },
            { offset: 1, color },
          ]),
          borderRadius: [0, 7, 7, 0],
        },
        emphasis: { itemStyle: { color } },
        label: {
          show: true,
          position: 'right',
          color: palette.muted,
          fontSize: 10,
          fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
          formatter: (params) => formatCompact(params.value),
        },
      }],
    }, true);
    chart.off('click');
    chart.on('click', (params) => {
      const target = params && params.data;
      if (!target) return;
      const url = videoUrl(target);
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
    });
  }

  function sumVideoField(videos, key) {
    let found = false;
    let sum = 0;
    for (const video of videos) {
      if (video && isNum(video[key])) {
        found = true;
        sum += video[key];
      }
    }
    return found ? sum : null;
  }

  function renderMixChart(palette) {
    const chart = initChart('mixChart');
    if (!chart) return;
    const records = recordsAsc();
    const latest = records.length ? records[records.length - 1] : null;
    const videos = latest && Array.isArray(latest.videos) ? latest.videos : [];
    const legend = byId('mixLegend');
    const chartEl = byId('mixChart');
    const clearLegend = () => {
      if (legend) legend.innerHTML = '';
    };
    if (!videos.length) {
      clearChart('mixChart');
      clearLegend();
      setChartEmpty('mixEmpty', '互动数据还没集齐', '作品列表还没读到。等下一次同步带回作品，这里就会出现构成。');
      if (chartEl) chartEl.setAttribute('aria-label', '互动构成环形图，暂无数据');
      return;
    }
    const allItems = [
      { key: 'like', label: '点赞', color: palette.rose },
      { key: 'reply', label: '评论', color: palette.sage },
      { key: 'coin', label: '投币', color: palette.butter },
      { key: 'favorite', label: '收藏', color: palette.lilac },
    ];
    const available = allItems
      .map((item) => ({ ...item, value: sumVideoField(videos, item.key) }))
      .filter((item) => item.value != null);
    if (!available.length) {
      clearChart('mixChart');
      clearLegend();
      setChartEmpty('mixEmpty', '互动数据还没集齐', '这批作品缺少点赞、评论、投币和收藏字段，等下一次同步再来看。');
      if (chartEl) chartEl.setAttribute('aria-label', '互动构成环形图，暂无数据');
      return;
    }
    const total = available.reduce((sum, item) => sum + item.value, 0);
    if (legend) {
      legend.innerHTML = available.map((item) => `<div class="mix-legend-item" style="--dot:${esc(item.color)}"><span class="mix-legend-dot"></span><span class="mix-legend-name">${esc(item.label)}</span><span class="mix-legend-value">${esc(formatNumber(item.value))}</span><span class="mix-legend-pct">${total > 0 ? `${((item.value / total) * 100).toFixed(1)}%` : '0%'}</span></div>`).join('');
    }
    if (total <= 0) {
      clearChart('mixChart');
      setChartEmpty('mixEmpty', '还没有人留下小回声', '点赞、评论、投币、收藏暂时都是 0；等下一次观测再来看。');
      if (chartEl) chartEl.setAttribute('aria-label', '互动构成环形图，互动暂时为 0');
      return;
    }
    hideChartEmpty('mixEmpty');
    if (chartEl) {
      chartEl.setAttribute('aria-label', `互动构成环形图，合计 ${formatNumber(total)}，${available.map((item) => `${item.label} ${((item.value / total) * 100).toFixed(1)}%`).join('、')}`);
    }
    chart.setOption({
      animation: !isReducedMotion(),
      animationDuration: 480,
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: palette.tooltipBg,
        borderColor: palette.tooltipBorder,
        borderWidth: 1,
        padding: [9, 12],
        textStyle: { color: palette.ink, fontSize: 12, fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' },
        extraCssText: 'border-radius:12px;box-shadow:0 8px 24px rgba(38,61,54,.13);',
        formatter: (params) => {
          const percent = total > 0 ? ((params.value / total) * 100).toFixed(1) : '0.0';
          return `<div style="display:flex;align-items:center;gap:6px"><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${esc(params.color)}"></span><span>${esc(params.name)}</span><b style="margin-left:12px">${esc(formatNumber(params.value))} · ${esc(percent)}%</b></div>`;
        },
      },
      series: [{
        name: '互动构成',
        type: 'pie',
        radius: ['58%', '79%'],
        center: ['50%', '52%'],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: palette.card, borderWidth: 2, borderRadius: 5 },
        label: { show: false },
        labelLine: { show: false },
        emphasis: { scale: true, scaleSize: 5 },
        data: available.map((item) => ({ name: item.label, value: item.value, itemStyle: { color: item.color } })),
      }],
    }, true);
  }

  function renderStreamChart(palette) {
    const chart = initChart('streamChart');
    if (!chart) return;
    const records = recordsAsc();
    const latest = records.length ? records[records.length - 1] : null;
    const videos = latest && Array.isArray(latest.videos) ? latest.videos : [];
    const top = videos
      .filter((video) => video && isNum(video.view) && video.view > 0)
      .sort((a, b) => b.view - a.view)
      .slice(0, 8)
      .reverse();
    if (!top.length) {
      clearChart('streamChart');
      setChartEmpty('streamEmpty', '播放构成还没有着落', '这一天的 Top 8 作品还不在档案里，下次同步读到作品列表时就会出现。');
      return;
    }
    const dates = [];
    const byDate = new Map();
    for (const record of records) {
      const list = Array.isArray(record.videos) ? record.videos : [];
      if (list.some((video) => video && top.some((item) => item.bvid === video.bvid))) {
        dates.push(record.date);
        byDate.set(record.date, list);
      }
    }
    if (!dates.length) {
      clearChart('streamChart');
      setChartEmpty('streamEmpty', '播放构成还没有着落', '这些作品还没有跨观测日的播放读数。');
      return;
    }
    hideChartEmpty('streamEmpty');
    const colors = [palette.sky, palette.coral, palette.sage, palette.butter, palette.rose, palette.lilac, '#7FB7A0', '#D9A47A'];
    const axisText = baseChartText(palette);
    const chartEl = byId('streamChart');
    if (chartEl) chartEl.setAttribute('aria-label', `播放构成堆叠图，最近一天 Top ${top.length} 作品的播放量变化`);
    chart.setOption({
      animation: !isReducedMotion(),
      animationDuration: 460,
      textStyle: { fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' },
      grid: { left: 8, right: 12, top: 14, bottom: 34, containLabel: true },
      legend: {
        type: 'scroll',
        bottom: 0,
        left: 0,
        right: 0,
        itemWidth: 8,
        itemHeight: 8,
        itemGap: 10,
        icon: 'roundRect',
        textStyle: { color: palette.muted, fontSize: 10, fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' },
        pageIconColor: palette.muted,
        pageIconInactiveColor: palette.line,
        pageTextStyle: { color: palette.muted, fontSize: 10 },
        formatter: (name) => truncate(name, 9),
      },
      tooltip: {
        ...chartTooltip(palette),
        extraCssText: 'border-radius:12px;box-shadow:0 8px 24px rgba(38,61,54,.13);max-width:310px;',
        formatter: (params) => {
          const list = Array.isArray(params) ? params : [params];
          if (!list.length) return '';
          const date = list[0].axisValue;
          const rows = list
            .filter((item) => item && item.value > 0)
            .sort((a, b) => b.value - a.value)
            .map((item) => `<div style="display:flex;align-items:center;gap:6px;margin-top:3px;font-size:11px"><span style="flex:none;display:inline-block;width:7px;height:7px;border-radius:50%;background:${esc(item.color)}"></span><span style="max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(item.seriesName)}</span><b style="margin-left:auto;padding-left:12px">${esc(formatNumber(item.value))}</b></div>`)
            .join('');
          return `<div style="font-weight:600;margin-bottom:2px">${esc(fullDateZh(date))}</div>${rows || '<div style="margin-top:3px">这一天还没有播放读数</div>'}`;
        },
      },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: palette.line } },
        axisTick: { show: false },
        axisLabel: { ...axisText, margin: 10, formatter: (value) => shortDate(value), hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        axisLabel: { ...axisText, formatter: (value) => formatCompact(value) },
        splitLine: { lineStyle: { color: palette.grid, type: 'dashed' } },
      },
      series: top.map((video, index) => ({
        name: video.title || video.bvid,
        type: 'bar',
        stack: 'stream',
        barMaxWidth: 28,
        itemStyle: {
          color: colors[index % colors.length],
          borderRadius: index === top.length - 1 ? [5, 5, 0, 0] : 0,
        },
        emphasis: { focus: 'series' },
        data: dates.map((date) => {
          const match = (byDate.get(date) || []).find((item) => item && item.bvid === video.bvid);
          return match && isNum(match.view) ? match.view : 0;
        }),
      })),
    }, true);
  }

  function renderTrackChart(palette) {
    const chart = initChart('trackChart');
    if (!chart) return;
    const records = recordsAsc();
    const metric = VIDEO_METRIC_BY_KEY[state.trackMetric] || VIDEO_METRIC_BY_KEY.view;
    const points = trackPoints(records, state.trackBvid, state.trackMetric);
    if (!state.trackBvid) {
      clearChart('trackChart');
      setChartEmpty('trackEmpty', '先挑一条想追的作品', '展开作品小档案馆看看，或者等下一次同步带回作品列表。');
      return;
    }
    if (!points.length) {
      clearChart('trackChart');
      setChartEmpty('trackEmpty', '这条作品还没有可比的数据', '它可能是最近才发布的，或者这一项互动指标还没有读到。');
      return;
    }
    hideChartEmpty('trackEmpty');
    const title = points[points.length - 1].title || state.trackBvid;
    const color = palette[metric.colorVar.replace(/^--/, '')] || palette.sage;
    const axisText = baseChartText(palette);
    const chartEl = byId('trackChart');
    if (chartEl) chartEl.setAttribute('aria-label', `单条作品追踪：${title} 的${metric.label}，共 ${points.length} 个观测点`);
    chart.setOption({
      animation: !isReducedMotion(),
      animationDuration: 460,
      textStyle: { fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' },
      grid: { left: 10, right: 16, top: 16, bottom: 48, containLabel: true },
      tooltip: {
        ...chartTooltip(palette),
        formatter: (params) => {
          const point = params && params[0];
          if (!point) return '';
          return `<div style="max-width:250px;white-space:normal;font-weight:600;line-height:1.5;margin-bottom:4px">${esc(title)}</div><div style="display:flex;align-items:center;gap:6px"><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${esc(color)}"></span><span>${esc(metric.label)}</span><b style="margin-left:12px">${esc(formatNumber(point.value))}</b></div><div style="margin-top:2px;color:${esc(palette.muted)};font-size:11px">${esc(fullDateZh(point.axisValue))}</div>`;
        },
      },
      xAxis: {
        type: 'category',
        boundaryGap: points.length <= 1,
        data: points.map((point) => point.date),
        axisLine: { lineStyle: { color: palette.line } },
        axisTick: { show: false },
        axisLabel: { ...axisText, margin: 10, formatter: (value) => shortDate(value), hideOverlap: true, rotate: points.length > 10 ? 32 : 0 },
      },
      yAxis: {
        type: 'value',
        scale: true,
        splitNumber: 3,
        axisLabel: { ...axisText, formatter: (value) => formatCompact(value) },
        splitLine: { lineStyle: { color: palette.grid, type: 'dashed' } },
      },
      series: [{
        name: metric.label,
        type: 'line',
        data: points.map((point) => point.value),
        smooth: 0.3,
        showSymbol: true,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: { width: 2.5, color },
        itemStyle: { color, borderColor: palette.card, borderWidth: 2 },
        areaStyle: {
          color: new window.echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: hexToRgba(color, 0.22) },
            { offset: 1, color: hexToRgba(color, 0.01) },
          ]),
        },
        emphasis: { focus: 'series', scale: 1.2 },
      }],
    }, true);
  }

  const CHART_IDS = ['trendChart', 'rankingChart', 'mixChart', 'streamChart', 'trackChart'];
  const CHART_EMPTY_IDS = ['trendEmpty', 'rankingEmpty', 'mixEmpty', 'streamEmpty', 'trackEmpty'];

  function showChartPlaceholders(title, text, retry) {
    for (const id of CHART_IDS) clearChart(id);
    for (const id of CHART_EMPTY_IDS) setChartEmpty(id, title, text, retry);
    const legend = byId('mixLegend');
    if (legend) legend.innerHTML = '';
  }

  function renderCharts() {
    const palette = readPalette();
    if (!window.echarts) {
      const loading = state.chartLoading || !state.chartError;
      if (loading) showChartPlaceholders('正在铺开图表…', '很快就好，数据已经先到了。', false);
      else showChartPlaceholders('图表引擎没有加载成功', state.chartError || '需要联网加载图表库；其余数据仍可正常查看。', true);
      return;
    }
    renderTrendChart(palette);
    renderRankingChart(palette);
    renderMixChart(palette);
    const panel = byId('advancedPanel');
    if (panel && panel.open) {
      renderStreamChart(palette);
      renderTrackChart(palette);
    }
  }

  function resizeCharts() {
    for (const chart of Object.values(state.charts)) {
      if (chart && typeof chart.resize === 'function' && !chart.isDisposed()) chart.resize();
    }
  }

  function resizeChartsSoon() {
    if (state.resizePending) return;
    state.resizePending = true;
    const run = () => {
      state.resizePending = false;
      resizeCharts();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  let echartsPromise = null;
  let echartsAttempt = 0;

  function loadECharts(force) {
    if (window.echarts) return Promise.resolve(window.echarts);
    if (echartsPromise && !force) return echartsPromise;
    state.chartLoading = true;
    state.chartError = null;
    renderCharts();
    const sources = [...ECHARTS_SOURCES];
    if (echartsAttempt % 2 !== 0) {
      const remote = sources.slice(1).reverse();
      sources.splice(1, remote.length, ...remote);
    }
    echartsAttempt += 1;
    const loadOne = (src) => new Promise((resolve, reject) => {
      const script = document.createElement('script');
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          script.remove();
          reject(error);
        } else if (window.echarts) {
          resolve(window.echarts);
        } else {
          script.remove();
          reject(new Error('图表引擎没有就绪'));
        }
      };
      const timer = setTimeout(() => finish(new Error('图表库加载超时')), 15000);
      script.src = src;
      script.async = true;
      script.dataset.echartsSrc = src;
      script.onload = () => finish(null);
      script.onerror = () => finish(new Error('图表库加载失败'));
      document.head.appendChild(script);
    });
    const attempt = async () => {
      let lastError = null;
      for (const src of sources) {
        try {
          return await loadOne(src);
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError || new Error('图表引擎没有加载成功');
    };
    echartsPromise = attempt()
      .then((engine) => {
        state.chartLoading = false;
        state.chartError = null;
        renderCharts();
        return engine;
      })
      .catch((error) => {
        state.chartLoading = false;
        state.chartError = '图表引擎没有加载成功，请检查本地文件或网络后重试。';
        renderCharts();
        throw error;
      });
    return echartsPromise;
  }

  // ---------------------------------------------------------------------------
  // 与本地服务交谈
  // ---------------------------------------------------------------------------
  async function apiRequest(path, options) {
    const settings = options || {};
    const init = {
      method: settings.method || 'GET',
      headers: { Accept: 'application/json' },
    };
    if (settings.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = typeof settings.body === 'string' ? settings.body : JSON.stringify(settings.body);
    }
    let response;
    try {
      response = await fetch(path, init);
    } catch (cause) {
      const error = new Error('本地服务暂时连不上');
      error.network = true;
      error.cause = cause;
      throw error;
    }
    const text = await response.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (!response.ok || !payload || payload.ok === false) {
      const error = new Error((payload && payload.error) || `请求没有成功（${response.status}）`);
      error.status = response.status;
      if (payload && payload.code != null) error.code = payload.code;
      throw error;
    }
    return payload;
  }

  function absorbServerState(serverState, preferredUid) {
    if (!serverState || typeof serverState !== 'object' || !serverState.accounts) return false;
    state.data = serverState;
    state.dataError = null;
    const accounts = serverState.accounts;
    let target = null;
    if (preferredUid && accounts[preferredUid]) target = preferredUid;
    else if (!state.isDemo && accounts[state.viewUid]) target = state.viewUid;
    else if (serverState.activeUid && accounts[serverState.activeUid]) target = serverState.activeUid;
    if (!target) {
      state.isDemo = true;
      state.viewUid = DEMO_UID;
      state.warnings = [];
      state.warningUid = null;
      return false;
    }
    const changed = state.isDemo || state.viewUid !== target;
    state.isDemo = false;
    state.viewUid = target;
    if (changed) {
      resetViewPrefs();
      state.warnings = [];
      state.warningUid = null;
      state.syncError = null;
    }
    const input = byId('uidInput');
    if (input && document.activeElement !== input) input.value = target;
    return true;
  }

  async function loadState() {
    try {
      const payload = await apiRequest('/api/state');
      setOffline(false);
      state.dataError = null;
      absorbServerState(payload.state);
      return true;
    } catch (error) {
      const message = error && error.network
        ? OFFLINE_MESSAGE
        : `本地服务暂时没有正常回应：${(error && error.message) || '请稍后重试'}。这里先放一份示例档案，连接恢复后点「重新连接」。`;
      state.data = null;
      state.isDemo = true;
      state.viewUid = DEMO_UID;
      state.warnings = [];
      state.warningUid = null;
      state.syncError = null;
      state.dataError = message;
      setOffline(true, message);
      return false;
    }
  }

  async function reconnect() {
    if (state.isSyncing) {
      toast('正在同步，等这一轮结束再重新连接吧。', 'info');
      return;
    }
    const button = byId('retryConnectBtn');
    setBtnBusy(button, true, '连接中…', '重新连接');
    try {
      const payload = await apiRequest('/api/state');
      setOffline(false);
      state.dataError = null;
      state.syncError = null;
      absorbServerState(payload.state);
      await loadAuth();
      render();
      toast('本地服务已重新连上。', 'success');
      if (!window.echarts) loadECharts(true).catch(() => {});
    } catch (error) {
      const message = error && error.network
        ? OFFLINE_MESSAGE
        : '本地服务暂时没有正常回应，请确认启动看板的窗口还开着，再点一次「重新连接」。';
      if (state.isDemo) state.dataError = message;
      setOffline(true, message);
      render();
      toast('仍然没有连上本地服务。', 'error');
    } finally {
      setBtnBusy(button, false, '连接中…', '重新连接');
      updateSyncButtonMode();
    }
  }

  // ---------------------------------------------------------------------------
  // B 站登录状态（可选 Cookie）
  // ---------------------------------------------------------------------------
  function renderAuth() {
    const auth = state.auth || { saved: false, status: null, warning: '' };
    const statusEl = byId('authStatus');
    const button = byId('authOpenBtn');
    const who = byId('authWho');
    const clearBtn = byId('authClearBtn');
    const signedIn = !!(auth.status && auth.status.isLogin);
    if (statusEl) {
      if (state.offline) statusEl.textContent = '本地服务没连上，暂时不能设置 B 站登录。';
      else if (signedIn) statusEl.textContent = `已登录：${auth.status.uname || auth.status.mid}（可读取完整作品列表）`;
      else if (auth.saved) statusEl.textContent = auth.warning || '已保存登录 Cookie，但还没核对成功。';
      else statusEl.textContent = '未登录 B 站：只读公开数据，作品列表可能不全。';
    }
    if (button) {
      button.disabled = !!state.offline;
      button.textContent = signedIn ? '登录状态' : '登录 B 站';
    }
    if (who) {
      who.hidden = !signedIn;
      who.innerHTML = signedIn
        ? `当前已登录：<b>${esc(auth.status.uname || '未知')}</b>（UID ${esc(auth.status.mid || '—')}）`
        : '';
    }
    if (clearBtn) clearBtn.hidden = !auth.saved;
  }

  async function loadAuth() {
    try {
      const payload = await apiRequest('/api/auth');
      state.auth = { saved: !!payload.saved, status: payload.status || null, warning: payload.warning || '' };
    } catch (error) {
      if (error && error.network) state.auth = { saved: false, status: null, warning: '' };
    }
    renderAuth();
  }

  function setAuthError(message) {
    const errorEl = byId('authError');
    if (!errorEl) return;
    errorEl.hidden = !message;
    errorEl.textContent = message || '';
  }

  function resetAuthDialogUi() {
    setAuthError('');
    const input = byId('authCookieInput');
    if (input) input.value = '';
  }

  function openAuthDialog() {
    if (state.offline) {
      toast('本地服务没连上，先启动看板再设置 B 站登录。', 'warn');
      return;
    }
    resetAuthDialogUi();
    renderAuth();
    openDialog('authDialog');
    const input = byId('authCookieInput');
    if (input) window.setTimeout(() => input.focus(), 30);
  }

  async function submitAuthCookie(event) {
    if (event) event.preventDefault();
    const input = byId('authCookieInput');
    const value = input ? input.value.trim() : '';
    if (!value) {
      setAuthError('先粘贴 B 站 Cookie，再点「验证并保存」。');
      return;
    }
    const button = byId('authSubmitBtn');
    setAuthError('');
    setBtnBusy(button, true, '正在核对…', '验证并保存');
    try {
      const payload = await apiRequest('/api/auth/cookie', { method: 'POST', body: { cookie: value } });
      state.auth = { saved: true, status: payload.status || null, warning: '' };
      if (input) input.value = '';
      setOffline(false);
      render();
      const name = (payload.status && payload.status.uname) || 'B 站账号';
      toast(`已登录：${name}。现在同步可以读取完整作品列表和总量。`, 'success');
      closeDialog('authDialog');
    } catch (error) {
      if (error && error.network) {
        setOffline(true, OFFLINE_MESSAGE);
        render();
      }
      setAuthError(`没有保存成功：${(error && error.message) || '请稍后再试'}`);
    } finally {
      setBtnBusy(button, false, '正在核对…', '验证并保存');
    }
  }

  async function clearAuthCookie() {
    const button = byId('authClearBtn');
    setAuthError('');
    setBtnBusy(button, true, '正在清除…', '清除登录');
    try {
      await apiRequest('/api/auth/cookie', { method: 'DELETE' });
      state.auth = { saved: false, status: null, warning: '' };
      render();
      toast('已清除登录 Cookie，后续只读取公开数据。', 'success');
    } catch (error) {
      if (error && error.network) {
        setOffline(true, OFFLINE_MESSAGE);
        render();
      }
      setAuthError(`没有清除成功：${(error && error.message) || '请稍后再试'}`);
    } finally {
      setBtnBusy(button, false, '正在清除…', '清除登录');
    }
  }

  function reportRequestError(error, prefix) {
    if (error && error.network) {
      setOffline(true, OFFLINE_MESSAGE);
      toast(`${prefix}：本地服务没有连上。`, 'error');
      render();
      return;
    }
    toast(`${prefix}：${(error && error.message) || '请稍后再试'}`, 'error');
  }

  // ---------------------------------------------------------------------------
  // 接收 UID 与同步
  // ---------------------------------------------------------------------------
  async function submitUid(value) {
    if (state.isSyncing) {
      toast('正在同步，等这一轮结束再换观测对象吧。', 'info');
      return;
    }
    const uid = parseUidInput(value);
    const input = byId('uidInput');
    if (!uid) {
      setUidError('这个 UID 不太好认。请填 1–20 位数字，或者直接粘贴 B 站个人空间链接。');
      if (input) {
        input.focus();
        try { input.select(); } catch { /* 忽略 */ }
      }
      return;
    }
    restoreUidHelp();
    const button = byId('startBtn');
    setBtnBusy(button, true, '正在建立档案…', '开始观测');
    let activated = false;
    try {
      const payload = await apiRequest('/api/activate', { method: 'POST', body: { uid } });
      setOffline(false);
      state.dataError = null;
      const found = absorbServerState(payload.state, uid);
      if (!found) throw new Error('没有找到刚建立的档案，请稍后再试');
      if (input) input.value = uid;
      state.syncError = null;
      state.warnings = [];
      state.warningUid = null;
      activated = true;
      render();
      const dashboard = byId('dashboard');
      if (dashboard) {
        dashboard.scrollIntoView({ behavior: isReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      }
      closeMobileMenu();
      await runSync(uid);
    } catch (error) {
      if (!activated) {
        if (error && error.network) {
          setOffline(true, OFFLINE_MESSAGE);
          state.dataError = state.isDemo ? OFFLINE_MESSAGE : state.dataError;
          toast('本地服务没有连上，档案还没有建立。', 'error');
        } else {
          setUidError(`没能建立这份档案：${(error && error.message) || '请稍后再试'}`);
        }
        const field = byId('uidInput');
        if (field) {
          field.focus();
          try { field.select(); } catch { /* 忽略 */ }
        }
      } else {
        const reason = (error && error.message) || '请稍后再试';
        state.syncError = `同步没有成功：${reason}。档案没有被改动。`;
        toast(`同步没有成功：${reason}`, 'error');
        if (error && error.network) setOffline(true, OFFLINE_MESSAGE);
      }
      render();
    } finally {
      setBtnBusy(button, false, '正在建立档案…', '开始观测');
      updateSyncButtonMode();
    }
  }

  async function runSync(uid) {
    if (state.isSyncing) return false;
    const target = uid || (state.isDemo ? null : state.viewUid);
    const account = target && state.data && state.data.accounts ? state.data.accounts[target] : null;
    if (!target || !account) {
      toast('先收一位自己的 UP 主，再同步数据吧。', 'info');
      return false;
    }
    const button = byId('syncBtn');
    state.isSyncing = true;
    state.syncError = null;
    state.warnings = [];
    state.warningUid = null;
    state.syncMessage = '正在读取公开数据，稍等一下…';
    setBtnBusy(button, true, '正在同步…', '收下今天的记录');
    render();
    let succeeded = false;
    try {
      const payload = await apiRequest('/api/sync', { method: 'POST', body: { uid: target } });
      setOffline(false);
      state.dataError = null;
      absorbServerState(payload.state, target);
      state.warnings = Array.isArray(payload.warnings) ? payload.warnings.map((item) => String(item)) : [];
      state.warningUid = target;
      state.syncError = null;
      succeeded = true;
      if (state.warnings.length) {
        toast(
          payload.created
            ? '今天的记录收下了，不过有些字段没取到，明细在提示里。'
            : '今天的记录更新了，不过有些字段没取到，明细在提示里。',
          'warn'
        );
      } else {
        toast(payload.created ? '今天的观测收下了。' : '今天的记录更新了。', 'success');
      }
    } catch (error) {
      const reason = (error && error.message) || '请稍后再试';
      if (error && error.network) {
        setOffline(true, OFFLINE_MESSAGE);
        state.syncError = '同步没有成功：本地服务暂时连不上，档案没有被改动。';
        toast('本地服务没有连上，同步没有完成。', 'error');
      } else {
        state.syncError = `同步没有成功：${reason}。档案没有被改动。`;
        toast(`同步没有成功：${reason}`, 'error');
      }
    } finally {
      state.isSyncing = false;
      state.syncMessage = '';
      setBtnBusy(button, false, '正在同步…', '收下今天的记录');
      // 同步失败或只拿到部分数据时，顺便核对登录态，及时提示 Cookie 失效
      if (!state.offline && (state.syncError || (state.warnings && state.warnings.length))) {
        await loadAuth();
      }
      render();
    }
    return succeeded;
  }

  // ---------------------------------------------------------------------------
  // 弹窗：补录、确认、导出
  // ---------------------------------------------------------------------------
  let recordSaving = false;
  const MAX_METRIC_VALUE = 9e14;

  function openDialog(id) {
    const dialog = byId(id);
    if (!dialog) return false;
    if (dialog.open) return true;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    return true;
  }

  function isDialogBusy(id) {
    if (id === 'recordDialog') return recordSaving;
    if (id === 'csvDialog') return !!(state.csv && state.csv.busy);
    if (id === 'jsonDialog') return !!(state.json && state.json.busy);
    if (id === 'confirmDialog') return !!(state.pendingConfirm && state.pendingConfirm.running);
    return false;
  }

  function closeDialog(id) {
    if (isDialogBusy(id)) return;
    const dialog = byId(id);
    if (!dialog) return;
    if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else {
        dialog.removeAttribute('open');
        dialog.dispatchEvent(new Event('close'));
      }
    }
  }

  function setRecordError(message) {
    const element = byId('recordFormError');
    if (!element) return;
    if (message) {
      element.textContent = message;
      element.hidden = false;
    } else {
      element.textContent = '';
      element.hidden = true;
    }
  }

  function resetRecordDialogUi() {
    const form = byId('recordForm');
    if (form) form.reset();
    setRecordError('');
    const button = byId('recordSubmitBtn');
    setBtnBusy(button, false, '正在保存…', '保存这一笔');
    if (button) {
      button.classList.remove('is-busy');
      button.setAttribute('aria-busy', 'false');
    }
  }

  function openRecordDialog() {
    if (state.isDemo) {
      closeDialog('recordDialog');
      focusUidEntry('先收一位自己的 UP 主，就能开始补录数据啦。');
      return;
    }
    if (state.isSyncing) {
      toast('正在同步，等这一轮结束再补录吧。', 'info');
      return;
    }
    if (!currentAccount()) return;
    resetRecordDialogUi();
    const today = shanghaiToday();
    const input = byId('recordDate');
    if (input) {
      input.value = today;
      input.max = today;
    }
    const hint = byId('recordDateHint');
    if (hint) hint.textContent = `默认是今天（${fullDateZh(today)}，上海时间）。补录旧数据也可以。`;
    setRecordError('');
    if (!openDialog('recordDialog')) return;
    const focus = byId('recFans');
    if (focus) setTimeout(() => { try { focus.focus(); } catch { /* 忽略 */ } }, 60);
  }

  const MANUAL_INPUT_IDS = {
    fans: 'recFans',
    following: 'recFollowing',
    total_play: 'recPlay',
    total_like: 'recLike',
    total_comment: 'recComment',
    total_coin: 'recCoin',
  };

  function readManualRecord() {
    const dateInput = byId('recordDate');
    const date = dateInput ? String(dateInput.value || '').trim() : '';
    if (!isValidIsoDate(date)) return { error: '请选择一个有效的观测日。' };
    if (date > shanghaiToday()) return { error: '未来日期的观测还没发生，等那天到来再记下吧。' };
    const record = { date, source: 'manual' };
    let hasMetric = false;
    for (const metric of METRICS) {
      const field = byId(MANUAL_INPUT_IDS[metric.key]);
      const raw = field ? String(field.value == null ? '' : field.value).trim() : '';
      if (!raw) continue;
      if (!/^\d+$/.test(raw)) return { error: `${metric.label}只能填非负整数，请检查一下。` };
      const value = Number(raw);
      if (!Number.isFinite(value) || value > MAX_METRIC_VALUE) {
        return { error: `${metric.label}的数值太大了，请检查一下。` };
      }
      record[metric.key] = value;
      hasMetric = true;
    }
    if (!hasMetric) return { error: '至少填写一项指标；空着的格子不会清掉旧数据。' };
    const noteField = byId('recNote');
    const note = noteField ? String(noteField.value || '').trim() : '';
    if (note) record.note = note;
    return { record };
  }

  async function submitManualRecord(event) {
    if (event) event.preventDefault();
    if (recordSaving) return;
    if (state.isDemo) {
      closeDialog('recordDialog');
      focusUidEntry('先收一位自己的 UP 主，就能开始补录数据啦。');
      return;
    }
    if (state.offline) {
      setRecordError('本地服务没连上，请先点页面顶部的「重新连接」再保存。');
      return;
    }
    if (!currentAccount()) return;
    const result = readManualRecord();
    if (!result || result.error) {
      setRecordError((result && result.error) || '这一笔记录还不太完整，请检查一下。');
      return;
    }
    const button = byId('recordSubmitBtn');
    const dialog = byId('recordDialog');
    const uid = state.viewUid;
    setRecordError('');
    recordSaving = true;
    setBtnBusy(button, true, '正在保存…', '保存这一笔');
    try {
      const payload = await apiRequest('/api/records', {
        method: 'POST',
        body: Object.assign({ uid }, result.record),
      });
      setOffline(false);
      state.dataError = null;
      state.syncError = null;
      absorbServerState(payload.state, uid);
      state.warnings = [];
      state.warningUid = null;
      toast(payload.created ? `记下了 ${dateZh(result.record.date)} 的读数。` : `更新了 ${dateZh(result.record.date)} 的读数。`, 'success');
      render();
      recordSaving = false;
      if (dialog && dialog.open) closeDialog('recordDialog');
    } catch (error) {
      if (error && error.network) {
        setOffline(true, OFFLINE_MESSAGE);
        setRecordError('本地服务没有连上，这一笔还没有保存。');
      } else {
        setRecordError(`保存没有成功：${(error && error.message) || '请稍后再试'}`);
      }
      render();
    } finally {
      recordSaving = false;
      setBtnBusy(button, false, '正在保存…', '保存这一笔');
      updateSyncButtonMode();
    }
  }

  function resetConfirmDialogUi() {
    state.pendingConfirm = null;
    const button = byId('confirmOkBtn');
    if (button) {
      setBtnBusy(button, false, '正在处理…', '确认');
      button.textContent = '确认';
      button.classList.remove('btn-danger');
      button.classList.add('btn-primary');
    }
  }

  function openConfirm(detail) {
    const dialog = byId('confirmDialog');
    const button = byId('confirmOkBtn');
    if (!dialog || !button || !detail || typeof detail.action !== 'function') return false;
    byId('confirmTitle').textContent = detail.title || '确认一下';
    byId('confirmText').textContent = detail.text || '';
    button.disabled = false;
    button.classList.remove('is-busy');
    button.setAttribute('aria-busy', 'false');
    button.textContent = detail.confirmLabel || '确认';
    button.classList.toggle('btn-danger', !!detail.danger);
    button.classList.toggle('btn-primary', !detail.danger);
    state.pendingConfirm = Object.assign({}, detail, { running: false });
    if (!openDialog('confirmDialog')) return false;
    try { button.focus(); } catch { /* 忽略 */ }
    return true;
  }

  async function handleConfirmOk() {
    const pending = state.pendingConfirm;
    if (!pending || pending.running) return;
    const button = byId('confirmOkBtn');
    pending.running = true;
    setBtnBusy(button, true, pending.busyLabel || '正在处理…', pending.confirmLabel || '确认');
    let proceed = false;
    try {
      proceed = await pending.action();
    } catch (error) {
      reportRequestError(error, '操作没有成功');
      proceed = false;
    }
    pending.running = false;
    if (state.pendingConfirm !== pending) return;
    if (proceed === false) {
      setBtnBusy(button, false, pending.busyLabel || '正在处理…', pending.confirmLabel || '确认');
      return;
    }
    closeDialog('confirmDialog');
  }

  function requestDeleteRecord(date) {
    if (state.isDemo) return;
    const account = currentAccount();
    if (!account || !date) return;
    const name = (account.profile && account.profile.name) || `UID ${account.uid}`;
    openConfirm({
      title: '删除这一天的记录？',
      text: `${fullDateZh(date)} 的读数会从「${name}」的档案里移除，删掉后不能恢复。之后可以重新同步或补录。`,
      confirmLabel: '删除这一笔',
      busyLabel: '正在删除…',
      danger: true,
      action: async () => {
        try {
          const payload = await apiRequest(
            `/api/records?uid=${encodeURIComponent(state.viewUid)}&date=${encodeURIComponent(date)}`,
            { method: 'DELETE' }
          );
          setOffline(false);
          state.dataError = null;
          state.syncError = null;
          absorbServerState(payload.state, state.viewUid);
          state.warnings = [];
          state.warningUid = null;
          render();
          toast(payload.deleted ? `已删除 ${fullDateZh(date)} 的记录。` : '这一天已经没有记录了。', 'success');
          return true;
        } catch (error) {
          reportRequestError(error, '删除没有成功');
          return false;
        }
      },
    });
  }

  function parseDownloadFilename(disposition, fallback) {
    const value = String(disposition || '');
    const star = /filename\*=UTF-8''([^;]+)/i.exec(value);
    if (star) {
      try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* 忽略 */ }
    }
    const plain = /filename="?([^";]+)"?/i.exec(value);
    if (plain) {
      try { return decodeURIComponent(plain[1].trim()); } catch { return plain[1].trim() || fallback; }
    }
    return fallback;
  }

  async function exportCurrent() {
    if (state.exportBusy) return;
    if (state.isDemo) {
      focusUidEntry('先收一位自己的 UP 主，再导出属于自己的档案。');
      return;
    }
    const account = currentAccount();
    if (!account) return;
    if (state.offline) {
      toast('本地服务没连上，暂时不能导出。', 'error');
      return;
    }
    const button = byId('exportJsonBtn');
    const uid = state.viewUid;
    state.exportBusy = true;
    if (button) {
      button.disabled = true;
      button.classList.add('is-busy');
      button.setAttribute('aria-busy', 'true');
    }
    try {
      let response;
      try {
        response = await fetch(`/api/export?uid=${encodeURIComponent(uid)}`);
      } catch (cause) {
        const error = new Error('本地服务暂时连不上');
        error.network = true;
        error.cause = cause;
        throw error;
      }
      if (!response.ok) {
        let message = `导出没有成功（${response.status}）`;
        try {
          const data = await response.json();
          if (data && data.error) message = data.error;
        } catch { /* 响应不是 JSON，用默认说明 */ }
        throw new Error(message);
      }
      const blob = await response.blob();
      const fallback = `bilibili-up-${uid}-${shanghaiToday()}.json`;
      const filename = parseDownloadFilename(response.headers.get('Content-Disposition'), fallback);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('已把当前档案导出成 JSON 文件。', 'success');
    } catch (error) {
      reportRequestError(error, '导出没有成功');
    } finally {
      state.exportBusy = false;
      if (button) {
        button.classList.remove('is-busy');
        button.setAttribute('aria-busy', 'false');
      }
      updateControls();
    }
  }

  // ---------------------------------------------------------------------------
  // CSV / JSON 导入
  // ---------------------------------------------------------------------------
  const CSV_FIELDS = [
    {
      key: 'date',
      label: '日期',
      aliases: ['date', 'day', '日期', '观测日', '观测日期', '记录日期', '日期时间', '时间'],
    },
    {
      key: 'fans',
      label: '粉丝',
      aliases: ['fans', 'fan', 'followers', 'follower', '粉丝', '粉丝数', '粉丝量', '粉丝总数'],
    },
    {
      key: 'following',
      label: '关注',
      aliases: ['following', 'follow', 'followings', '关注', '关注数', '关注量', '关注总数'],
    },
    {
      key: 'total_play',
      label: '总播放',
      aliases: ['total_play', 'totalplay', 'play', 'plays', 'view', 'views', 'totalviews', 'totalview', '总播放', '总播放量', '总播放数', '总播放次数', '播放', '播放量', '播放总数'],
    },
    {
      key: 'total_like',
      label: '总点赞',
      aliases: ['total_like', 'totallike', 'like', 'likes', '总点赞', '总点赞量', '总点赞数', '获赞', '获赞数', '获赞总数', '总获赞', '总获赞数', '点赞', '点赞数'],
    },
    {
      key: 'total_comment',
      label: '总评论',
      aliases: ['total_comment', 'totalcomment', 'comment', 'comments', '总评论', '总评论量', '总评论数', '评论', '评论数', '评论总数'],
    },
    {
      key: 'total_coin',
      label: '总投币',
      aliases: ['total_coin', 'totalcoin', 'coin', 'coins', '总投币', '总投币量', '总投币数', '投币', '投币数', '投币总数'],
    },
    {
      key: 'note',
      label: '备注',
      aliases: ['note', 'notes', 'remark', 'remarks', '备注', '小备注', '说明'],
    },
  ];
  const normalizeHeader = (value) => String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/[\s_\-./\\:：()（）\[\]【】]/g, '');
  const HEADER_ALIAS_TO_KEY = new Map();
  for (const field of CSV_FIELDS) {
    for (const alias of field.aliases) {
      const normalized = normalizeHeader(alias);
      if (normalized && !HEADER_ALIAS_TO_KEY.has(normalized)) HEADER_ALIAS_TO_KEY.set(normalized, field.key);
    }
  }
  const CSV_HINT_DEFAULT = '选择文件后，会自动识别表头并预览。没有日期或全部为空的行会被跳过，并在下方告诉你跳过了多少行。';
  const JSON_HINT_DEFAULT = '支持两种结构：<code>{ "records": [ { "date": "2026-12-23", "fans": 100, ... } ] }</code> 或直接是记录数组。';
  let csvReadToken = 0;
  let jsonReadToken = 0;

  function buildIsoDate(year, month, day) {
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
    if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function isValidIsoDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value == null ? '' : value).trim());
    if (!match) return false;
    return buildIsoDate(Number(match[1]), Number(match[2]), Number(match[3])) !== null;
  }

  function parseDateCell(raw) {
    if (raw == null) return null;
    const text = String(raw).trim();
    if (!text) return null;
    const full = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s]+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(text);
    if (full) return buildIsoDate(Number(full[1]), Number(full[2]), Number(full[3]));
    const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
    if (compact) return buildIsoDate(Number(compact[1]), Number(compact[2]), Number(compact[3]));
    if (/^\d{5}(?:\.\d+)?$/.test(text)) {
      const serial = Math.floor(Number(text));
      if (serial >= 36526 && serial <= 73415) {
        const date = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
        const iso = date.toISOString().slice(0, 10);
        return isValidIsoDate(iso) ? iso : null;
      }
    }
    if (/^\d{10}$/.test(text) || /^\d{13}$/.test(text)) {
      const ms = text.length === 10 ? Number(text) * 1000 : Number(text);
      if (Number.isFinite(ms)) {
        const date = new Date(ms + 8 * 3600000);
        if (!Number.isNaN(date.getTime())) {
          const iso = date.toISOString().slice(0, 10);
          return isValidIsoDate(iso) ? iso : null;
        }
      }
    }
    return null;
  }

  function parseCountCell(raw) {
    const original = String(raw == null ? '' : raw).trim();
    if (!original) return { empty: true };
    if (/^(?:-|—|–|n\/?a|null|无|暂无)$/i.test(original)) return { empty: true };
    const compact = original.replace(/[,，\s]/g, '');
    const match = /^\+?([0-9]+(?:\.[0-9]+)?|\.[0-9]+)(万|亿|千|[kKwWmM])?$/.exec(compact);
    if (!match) return { error: '不是有效的非负数字' };
    const unit = match[2];
    let multiplier = 1;
    if (unit === '万' || unit === 'w' || unit === 'W') multiplier = 10000;
    else if (unit === '亿') multiplier = 100000000;
    else if (unit === '千' || unit === 'k' || unit === 'K') multiplier = 1000;
    else if (unit === 'm' || unit === 'M') multiplier = 1000000;
    const value = Number(match[1]) * multiplier;
    if (!Number.isFinite(value)) return { error: '数字太大' };
    const rounded = Math.round(value);
    if (rounded > MAX_METRIC_VALUE) return { error: '数值超过上限（9e14）' };
    return { value: rounded };
  }

  function decodeCsvBytes(buffer, forcedEncoding) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(3)), encoding: 'utf-8' };
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return { text: new TextDecoder('utf-16le', { fatal: true }).decode(bytes.subarray(2)), encoding: 'utf-16le' };
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return { text: new TextDecoder('utf-16be', { fatal: true }).decode(bytes.subarray(2)), encoding: 'utf-16be' };
    }
    if (forcedEncoding === 'utf-8') {
      try {
        return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
      } catch {
        throw new Error('按 UTF-8 解码失败，文件里可能有 GBK 字符；请保持自动识别或改用 GB18030。');
      }
    }
    if (forcedEncoding === 'gb18030') {
      try {
        return { text: new TextDecoder('gb18030', { fatal: true }).decode(bytes), encoding: 'gb18030' };
      } catch {
        throw new Error('按 GB18030 解码失败，这份文件可能不是纯文本 CSV。');
      }
    }
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
    } catch { /* 继续尝试 GB 系编码 */ }
    try {
      return { text: new TextDecoder('gb18030', { fatal: true }).decode(bytes), encoding: 'gb18030' };
    } catch {
      throw new Error('这份文件不是 UTF-8 或 GB18030 编码，暂时读不出来。');
    }
  }

  function parseCsvText(text) {
    const source = String(text || '');
    const firstLine = source.split(/\r?\n/, 1)[0] || '';
    let delimiter = ',';
    if (!firstLine.includes(',')) {
      if (firstLine.includes('\t')) delimiter = '\t';
      else if (firstLine.includes(';')) delimiter = ';';
    }
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    let index = 0;
    while (index < source.length) {
      const char = source[index];
      if (inQuotes) {
        if (char === '"') {
          if (source[index + 1] === '"') {
            field += '"';
            index += 2;
            continue;
          }
          inQuotes = false;
          index += 1;
          continue;
        }
        field += char;
        index += 1;
        continue;
      }
      if (char === '"' && field === '') {
        inQuotes = true;
        index += 1;
        continue;
      }
      if (char === delimiter) {
        row.push(field);
        field = '';
        index += 1;
        continue;
      }
      if (char === '\r' || char === '\n') {
        if (char === '\r' && source[index + 1] === '\n') index += 1;
        row.push(field);
        field = '';
        if (row.some((cell) => cell.trim() !== '')) rows.push(row);
        row = [];
        index += 1;
        continue;
      }
      field += char;
      index += 1;
    }
    if (inQuotes) throw new Error('文件里的引号没有配对，无法可靠读取。');
    if (field !== '' || row.length) {
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
    }
    return { rows, delimiter };
  }

  function autoMapCsvHeaders(headers) {
    const mapping = {};
    for (const field of CSV_FIELDS) mapping[field.key] = -1;
    headers.forEach((header, index) => {
      const key = HEADER_ALIAS_TO_KEY.get(normalizeHeader(header));
      if (key && mapping[key] === -1) mapping[key] = index;
    });
    return mapping;
  }

  function rebuildCsvRecords() {
    const csv = state.csv;
    if (!csv || !csv.rows) return;
    const issues = [];
    const seen = new Map();
    let skipped = 0;
    let merged = 0;
    const dataRows = csv.rows.slice(1);
    for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex += 1) {
      const row = dataRows[rowIndex] || [];
      if (!row.some((cell) => String(cell == null ? '' : cell).trim() !== '')) continue;
      const lineNumber = rowIndex + 2;
      const dateColumn = Number(csv.mapping.date);
      const rawDate = Number.isInteger(dateColumn) && dateColumn >= 0 ? row[dateColumn] : '';
      const date = parseDateCell(rawDate);
      if (!date) {
        skipped += 1;
        if (issues.length < 6) {
          const display = String(rawDate == null ? '' : rawDate).trim().slice(0, 28);
          issues.push(`第 ${lineNumber} 行：日期「${display || '空'}」没读懂，跳过这一行。`);
        }
        continue;
      }
      const record = { date, source: 'csv' };
      let hasMetric = false;
      for (const metric of METRICS) {
        const column = Number(csv.mapping[metric.key]);
        if (!Number.isInteger(column) || column < 0) continue;
        const raw = row[column];
        if (raw == null || String(raw).trim() === '') continue;
        const parsed = parseCountCell(raw);
        if (parsed.empty) continue;
        if (parsed.error) {
          if (issues.length < 6) issues.push(`第 ${lineNumber} 行「${metric.label}」：${parsed.error}，这一列忽略了。`);
          continue;
        }
        record[metric.key] = parsed.value;
        hasMetric = true;
      }
      if (!hasMetric) {
        skipped += 1;
        if (issues.length < 6) issues.push(`第 ${lineNumber} 行：日期 ${date} 没有任何有效指标，跳过这一行。`);
        continue;
      }
      const noteColumn = Number(csv.mapping.note);
      if (Number.isInteger(noteColumn) && noteColumn >= 0) {
        const note = String(row[noteColumn] == null ? '' : row[noteColumn]).trim();
        if (note) record.note = note.slice(0, 500);
      }
      if (seen.has(date)) {
        merged += 1;
        Object.assign(seen.get(date), record);
      } else {
        seen.set(date, record);
      }
    }
    csv.records = Array.from(seen.values()).sort((a, b) => a.date.localeCompare(b.date));
    csv.issues = issues;
    csv.skipped = skipped;
    csv.merged = merged;
  }

  function setCsvError(message) {
    const element = byId('csvError');
    if (!element) return;
    if (message) {
      element.textContent = message;
      element.hidden = false;
    } else {
      element.textContent = '';
      element.hidden = true;
    }
  }

  function renderCsvDialog() {
    const csv = state.csv || emptyCsvState();
    const fileName = byId('csvFileName');
    if (fileName) fileName.textContent = csv.fileName || '还没有选择文件';
    const mappingSection = byId('csvMappingSection');
    const mappingGrid = byId('csvMappingGrid');
    const encodingBadge = byId('csvEncodingBadge');
    const issuesElement = byId('csvIssues');
    const previewTable = byId('csvPreviewTable');
    const countBadge = byId('csvCountBadge');
    const message = byId('csvMessage');
    const hasTable = !!(csv.rows && csv.rows.length && csv.headers.length);
    if (mappingSection) mappingSection.hidden = !hasTable;
    if (encodingBadge) {
      encodingBadge.hidden = !csv.encoding;
      encodingBadge.textContent = csv.encoding
        ? (csv.encoding === 'utf-8' ? 'UTF-8' : csv.encoding === 'gb18030' ? 'GB18030' : csv.encoding.toUpperCase())
        : '';
      encodingBadge.title = '文件编码是自动识别的';
    }
    if (mappingGrid) {
      if (hasTable) {
        mappingGrid.innerHTML = CSV_FIELDS.map((field) => {
          const options = ['<option value="-1">不导入</option>']
            .concat(csv.headers.map((header, index) => `<option value="${index}">第 ${index + 1} 列 · ${esc(header || '未命名列')}</option>`))
            .join('');
          return `<div class="mapping-item"><label for="csvMap_${field.key}">${esc(field.label)}</label><select id="csvMap_${field.key}" data-csv-map="${field.key}">${options}</select></div>`;
        }).join('');
        for (const field of CSV_FIELDS) {
          const select = byId(`csvMap_${field.key}`);
          if (!select) continue;
          const raw = Number(csv.mapping[field.key]);
          const current = Number.isInteger(raw) && raw >= 0 && raw < csv.headers.length ? raw : -1;
          select.value = String(current);
        }
      } else {
        mappingGrid.innerHTML = '';
      }
    }
    if (issuesElement) {
      const issues = csv.issues || [];
      issuesElement.hidden = !issues.length;
      issuesElement.innerHTML = issues.map((issue) => `<div>${esc(issue)}</div>`).join('');
    }
    if (previewTable) {
      if (hasTable) {
        const previewRows = csv.rows.slice(1, 6);
        let html = `<thead><tr>${csv.headers.map((header) => `<th>${esc(header || '未命名列')}</th>`).join('')}</tr></thead><tbody>`;
        if (previewRows.length) {
          html += previewRows.map((row) => `<tr>${csv.headers.map((header, index) => `<td>${esc(row[index] == null ? '' : row[index])}</td>`).join('')}</tr>`).join('');
        } else {
          html += `<tr><td colspan="${csv.headers.length}">表头之后还没有数据行。</td></tr>`;
        }
        html += '</tbody>';
        previewTable.innerHTML = html;
      } else {
        previewTable.innerHTML = '';
      }
    }
    if (countBadge) {
      countBadge.hidden = !hasTable;
      if (hasTable) {
        const tooMany = csv.records.length > MAX_IMPORT_BATCH;
        countBadge.textContent = tooMany
          ? `超过 ${MAX_IMPORT_BATCH} 天上限`
          : `${csv.records.length} 天可导入${csv.skipped ? ` · 跳过 ${csv.skipped} 行` : ''}`;
      } else {
        countBadge.textContent = '';
      }
    }
    if (message) {
      if (!csv.fileName) {
        message.textContent = CSV_HINT_DEFAULT;
      } else if (!hasTable) {
        message.textContent = '这个文件没有读到表格。请看下面的错误提示，或换一个 CSV 文件再试。';
      } else if (csv.records.length) {
        let text = `读到了 ${csv.records.length} 天记录`;
        if (csv.merged) text += `（合并了 ${csv.merged} 个同一天的重复行）`;
        text += csv.skipped ? `，跳过 ${csv.skipped} 行。` : '。';
        if (csv.records.length > MAX_IMPORT_BATCH) {
          text += ` 一次最多导入 ${MAX_IMPORT_BATCH} 天，请把文件拆开再试。`;
        } else {
          text += ' 确认列和预览无误后就可以导入。';
        }
        message.textContent = text;
      } else {
        message.textContent = '没有读到可导入的记录。请看一下上面的提示，或检查日期列和指标列有没有选对。';
      }
    }
    updateControls();
  }

  function resetCsvDialog() {
    csvReadToken += 1;
    state.csv = emptyCsvState();
    const input = byId('csvFileInput');
    if (input) input.value = '';
    setCsvError('');
    renderCsvDialog();
  }

  function openCsvDialog() {
    if (state.isDemo) {
      focusUidEntry('先收一位自己的 UP 主，就能导入历史记录啦。');
      return;
    }
    if (state.isSyncing) {
      toast('正在同步，等这一轮结束再导入吧。', 'info');
      return;
    }
    if (!currentAccount()) return;
    resetCsvDialog();
    openDialog('csvDialog');
  }

  async function handleCsvFile() {
    const input = byId('csvFileInput');
    const file = input && input.files && input.files[0];
    if (!file) return;
    const token = ++csvReadToken;
    state.csv = emptyCsvState();
    state.csv.fileName = file.name;
    setCsvError('');
    renderCsvDialog();
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('这个文件超过了 5 MB 的上限，请拆小一点再导入。');
      const buffer = await file.arrayBuffer();
      if (token !== csvReadToken) return;
      const decoded = decodeCsvBytes(buffer, null);
      const parsed = parseCsvText(decoded.text);
      const rows = parsed.rows;
      if (!rows.length) throw new Error('文件里没有读到任何内容。');
      if (rows.length < 2) throw new Error('只读到了表头，没有数据行。');
      const headers = rows[0].map((header, index) => String(header == null ? '' : header).trim() || `未命名列 ${index + 1}`);
      const next = emptyCsvState();
      next.fileName = file.name;
      next.encoding = decoded.encoding;
      next.rows = rows;
      next.headers = headers;
      next.mapping = autoMapCsvHeaders(headers);
      state.csv = next;
      rebuildCsvRecords();
      if (token !== csvReadToken) return;
      renderCsvDialog();
    } catch (error) {
      if (token !== csvReadToken) return;
      state.csv = emptyCsvState();
      state.csv.fileName = file.name;
      renderCsvDialog();
      setCsvError((error && error.message) || '这份 CSV 文件没有读成功。');
    }
  }

  function handleCsvMappingChange(event) {
    const select = event.target && event.target.closest ? event.target.closest('select[data-csv-map]') : null;
    if (!select) return;
    const csv = state.csv;
    if (!csv || !csv.rows) return;
    const key = select.dataset.csvMap;
    const raw = Number(select.value);
    const value = Number.isInteger(raw) && raw >= 0 && raw < csv.headers.length ? raw : -1;
    if (value >= 0) {
      for (const otherKey of Object.keys(csv.mapping)) {
        if (otherKey !== key && Number(csv.mapping[otherKey]) === value) csv.mapping[otherKey] = -1;
      }
    }
    csv.mapping[key] = value;
    rebuildCsvRecords();
    setCsvError('');
    renderCsvDialog();
  }

  async function importCsv() {
    const csv = state.csv;
    if (!csv || !csv.records.length || csv.busy) return;
    if (state.isDemo) {
      closeDialog('csvDialog');
      focusUidEntry('先收一位自己的 UP 主，再导入历史记录吧。');
      return;
    }
    if (state.offline) {
      setCsvError('本地服务没连上，请先点页面顶部的「重新连接」再导入。');
      return;
    }
    if (csv.records.length > MAX_IMPORT_BATCH) {
      setCsvError(`一次最多导入 ${MAX_IMPORT_BATCH} 天记录，请把文件拆小一点再试。`);
      return;
    }
    const uid = state.viewUid;
    const skippedByFile = csv.skipped || 0;
    const button = byId('csvImportBtn');
    csv.busy = true;
    setBtnBusy(button, true, '正在导入…', '导入并合并');
    updateControls();
    try {
      const payload = await apiRequest('/api/import', {
        method: 'POST',
        body: { uid, records: csv.records },
      });
      setOffline(false);
      state.dataError = null;
      state.syncError = null;
      absorbServerState(payload.state, uid);
      state.warnings = [];
      state.warningUid = null;
      const summary = payload.summary || {};
      const added = Number(summary.added) || 0;
      const updated = Number(summary.updated) || 0;
      const skippedByServer = Number(summary.skipped) || 0;
      let message = `导入完成：新增 ${added} 天，更新 ${updated} 天`;
      if (skippedByServer) message += `，服务端跳过 ${skippedByServer} 条`;
      if (skippedByFile) message += `；文件里另有 ${skippedByFile} 行没有导入`;
      message += '。';
      render();
      csv.busy = false;
      closeDialog('csvDialog');
      toast(message, skippedByServer || skippedByFile ? 'warn' : 'success');
    } catch (error) {
      csv.busy = false;
      if (error && error.network) {
        setOffline(true, OFFLINE_MESSAGE);
        setCsvError('本地服务没有连上，这份 CSV 还没有导入。');
        render();
      } else {
        setCsvError(`导入没有成功：${(error && error.message) || '请稍后再试'}`);
      }
    } finally {
      csv.busy = false;
      setBtnBusy(button, false, '正在导入…', '导入并合并');
      updateControls();
    }
  }

  function decodeJsonBytes(buffer) {
    const bytes = new Uint8Array(buffer);
    let text;
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(3));
    } else {
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new Error('JSON 文件需要用 UTF-8 编码。');
      }
    }
    return text.replace(/^\uFEFF/, '');
  }

  function coerceImportValue(raw) {
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw < 0) return { error: '不是有效的非负数字' };
      const rounded = Math.round(raw);
      if (rounded > MAX_METRIC_VALUE) return { error: '数值超过上限（9e14）' };
      return { value: rounded };
    }
    if (typeof raw === 'string') return parseCountCell(raw);
    return { error: '不是数字' };
  }

  function normalizeJsonRecords(rawRecords) {
    const issues = [];
    const records = [];
    let skipped = 0;
    for (let index = 0; index < rawRecords.length; index += 1) {
      const raw = rawRecords[index];
      const label = `第 ${index + 1} 条`;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        skipped += 1;
        if (issues.length < 6) issues.push(`${label}：不是一条记录对象，跳过。`);
        continue;
      }
      const date = parseDateCell(raw.date);
      if (!date) {
        skipped += 1;
        if (issues.length < 6) {
          const display = String(raw.date == null ? '' : raw.date).slice(0, 28);
          issues.push(`${label}：日期「${display || '空'}」没读懂，跳过。`);
        }
        continue;
      }
      const record = {
        date,
        source: ['sync', 'manual', 'csv', 'import'].includes(raw.source) ? raw.source : 'import',
      };
      let hasMetric = false;
      for (const metric of METRICS) {
        const value = raw[metric.key];
        if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) continue;
        const parsed = coerceImportValue(value);
        if (parsed.empty) continue;
        if (parsed.error) {
          if (issues.length < 6) issues.push(`${label}「${metric.label}」：${parsed.error}，忽略这个字段。`);
          continue;
        }
        record[metric.key] = parsed.value;
        hasMetric = true;
      }
      if (!hasMetric) {
        skipped += 1;
        if (issues.length < 6) issues.push(`${label}：没有任何有效指标，跳过。`);
        continue;
      }
      if (typeof raw.note === 'string' && raw.note.trim()) record.note = raw.note.trim().slice(0, 500);
      records.push(record);
    }
    records.sort((a, b) => a.date.localeCompare(b.date));
    return { records, issues, skipped };
  }

  function parseJsonRecords(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('这不是有效的 JSON 文件，请检查内容或重新导出一次。');
    }
    let rawRecords;
    if (Array.isArray(parsed)) rawRecords = parsed;
    else if (parsed && Array.isArray(parsed.records)) rawRecords = parsed.records;
    else throw new Error('JSON 里没有找到记录数组（需要 { "records": [...] } 或者直接是数组）。');
    if (!rawRecords.length) throw new Error('记录数组是空的。');
    if (rawRecords.length > MAX_IMPORT_BATCH) {
      throw new Error(`文件里有 ${rawRecords.length} 条记录，一次最多导入 ${MAX_IMPORT_BATCH} 条，请拆分后再试。`);
    }
    return rawRecords;
  }

  function setJsonError(message) {
    const element = byId('jsonError');
    if (!element) return;
    if (message) {
      element.textContent = message;
      element.hidden = false;
    } else {
      element.textContent = '';
      element.hidden = true;
    }
  }

  function renderJsonDialog() {
    const json = state.json || emptyJsonState();
    const fileName = byId('jsonFileName');
    if (fileName) fileName.textContent = json.fileName || '还没有选择文件';
    const preview = byId('jsonPreview');
    const message = byId('jsonMessage');
    const records = json.records || [];
    const issues = json.issues || [];
    const skipped = json.skipped || 0;
    if (preview) {
      if (records.length) {
        preview.hidden = false;
        let html = `<div><b>${records.length}</b> 条记录可导入，日期从 ${esc(fullDateZh(records[0].date))} 到 ${esc(fullDateZh(records[records.length - 1].date))}${skipped ? `，另外 ${skipped} 条无法识别已跳过` : ''}。</div>`;
        html += issues.map((issue) => `<div class="import-issues">${esc(issue)}</div>`).join('');
        preview.innerHTML = html;
      } else {
        preview.hidden = true;
        preview.innerHTML = '';
      }
    }
    if (message) {
      if (records.length) {
        message.textContent = `已读取 ${json.fileName || '选择的文件'}，确认无误后导入当前观测的 UP 主。`;
      } else {
        message.innerHTML = JSON_HINT_DEFAULT;
      }
    }
    updateControls();
  }

  function resetJsonDialog() {
    jsonReadToken += 1;
    state.json = emptyJsonState();
    const input = byId('jsonFileInput');
    if (input) input.value = '';
    setJsonError('');
    renderJsonDialog();
  }

  function openJsonDialog() {
    if (state.isDemo) {
      focusUidEntry('先收一位自己的 UP 主，就能导入历史记录啦。');
      return;
    }
    if (state.isSyncing) {
      toast('正在同步，等这一轮结束再导入吧。', 'info');
      return;
    }
    if (!currentAccount()) return;
    resetJsonDialog();
    openDialog('jsonDialog');
  }

  async function handleJsonFile() {
    const input = byId('jsonFileInput');
    const file = input && input.files && input.files[0];
    if (!file) return;
    const token = ++jsonReadToken;
    setJsonError('');
    state.json = emptyJsonState();
    state.json.fileName = file.name;
    renderJsonDialog();
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('这个文件超过了 5 MB 的上限，请拆小一点再导入。');
      const buffer = await file.arrayBuffer();
      if (token !== jsonReadToken) return;
      const text = decodeJsonBytes(buffer);
      const rawRecords = parseJsonRecords(text);
      const normalized = normalizeJsonRecords(rawRecords);
      if (token !== jsonReadToken) return;
      state.json = emptyJsonState();
      state.json.fileName = file.name;
      state.json.records = normalized.records;
      state.json.issues = normalized.issues;
      state.json.skipped = normalized.skipped;
      renderJsonDialog();
    } catch (error) {
      if (token !== jsonReadToken) return;
      state.json = emptyJsonState();
      state.json.fileName = file.name;
      renderJsonDialog();
      setJsonError((error && error.message) || '这份 JSON 文件没有读成功。');
    }
  }

  async function importJson() {
    const json = state.json;
    if (!json || !json.records.length || json.busy) return;
    if (state.isDemo) {
      closeDialog('jsonDialog');
      focusUidEntry('先收一位自己的 UP 主，再导入历史记录吧。');
      return;
    }
    if (state.offline) {
      setJsonError('本地服务没连上，请先点页面顶部的「重新连接」再导入。');
      return;
    }
    if (json.records.length > MAX_IMPORT_BATCH) {
      setJsonError(`一次最多导入 ${MAX_IMPORT_BATCH} 条记录，请拆分文件后再试。`);
      return;
    }
    const uid = state.viewUid;
    const skippedByFile = json.skipped || 0;
    const button = byId('jsonImportBtn');
    json.busy = true;
    setBtnBusy(button, true, '正在导入…', '导入并合并');
    updateControls();
    try {
      const payload = await apiRequest('/api/import', {
        method: 'POST',
        body: { uid, records: json.records },
      });
      setOffline(false);
      state.dataError = null;
      state.syncError = null;
      absorbServerState(payload.state, uid);
      state.warnings = [];
      state.warningUid = null;
      const summary = payload.summary || {};
      const added = Number(summary.added) || 0;
      const updated = Number(summary.updated) || 0;
      const skippedByServer = Number(summary.skipped) || 0;
      let message = `导入完成：新增 ${added} 天，更新 ${updated} 天`;
      if (skippedByServer) message += `，服务端跳过 ${skippedByServer} 条`;
      if (skippedByFile) message += `；文件里另有 ${skippedByFile} 条没有导入`;
      message += '。';
      render();
      json.busy = false;
      closeDialog('jsonDialog');
      toast(message, skippedByServer || skippedByFile ? 'warn' : 'success');
    } catch (error) {
      json.busy = false;
      if (error && error.network) {
        setOffline(true, OFFLINE_MESSAGE);
        setJsonError('本地服务没有连上，这份 JSON 还没有导入。');
        render();
      } else {
        setJsonError(`导入没有成功：${(error && error.message) || '请稍后再试'}`);
      }
    } finally {
      json.busy = false;
      setBtnBusy(button, false, '正在导入…', '导入并合并');
      updateControls();
    }
  }

  /* ---------------------------------------------------------------------
     4. 页面渲染与交互
     --------------------------------------------------------------------- */

  function render() {
    const account = currentAccount();
    const records = recordsAsc();
    const dashboard = byId('dashboard');
    const demoBanner = byId('demoBanner');
    if (dashboard) dashboard.hidden = !account;
    if (demoBanner) demoBanner.hidden = !state.isDemo;

    renderProfile(account, records);
    renderAlert(account, records);
    renderWarnings(records);
    renderKpi(account, records, computeDeltas(records));
    renderTrendMeta(account, records);
    renderMetricPills();
    renderLibrary(account, records);
    renderJournal(account, records);
    renderAdvanced(account, records);
    renderCharts();
    renderAuth();
    updateControls();
    updateActiveNav();
  }

  function updateControls() {
    const account = currentAccount();
    const hasAccount = !!account;
    const busy = !!state.isSyncing;
    const locked = state.isDemo || state.offline || !hasAccount;
    const lockedTitle = state.isDemo
      ? '示例档案只用来看看效果，先收一位自己的 UP 主再操作。'
      : state.offline
        ? '本地服务没连上，暂时不能修改档案。'
        : !hasAccount
          ? '先收一位自己的 UP 主再操作。'
          : '';
    const setDisabled = (id, disabled, title) => {
      const button = byId(id);
      if (!button) return;
      button.disabled = !!disabled;
      button.title = title || '';
    };

    const syncTitle = busy ? '正在同步，等这一轮结束再操作。' : lockedTitle;
    setDisabled('addRecordBtn', locked || busy, syncTitle);
    setDisabled('importCsvBtn', locked || busy, syncTitle);
    setDisabled('importJsonBtn', locked || busy, syncTitle);

    const records = recordsAsc();
    let exportTitle = lockedTitle;
    if (!exportTitle && busy) exportTitle = '正在同步，等这一轮结束再导出。';
    if (!exportTitle && state.exportBusy) exportTitle = '正在导出…';
    if (!exportTitle && !records.length) exportTitle = '档案里还没有记录可以导出。';
    setDisabled('exportJsonBtn', locked || busy || state.exportBusy || !records.length, exportTitle);

    const csv = state.csv || emptyCsvState();
    let csvTitle = lockedTitle;
    if (!csvTitle && csv.busy) csvTitle = '正在导入…';
    if (!csvTitle && !csv.records.length) csvTitle = '先读到一个带记录的 CSV 文件。';
    if (!csvTitle && csv.records.length > MAX_IMPORT_BATCH) csvTitle = `一次最多导入 ${MAX_IMPORT_BATCH} 天记录。`;
    setDisabled('csvImportBtn', locked || csv.busy || !csv.records.length || csv.records.length > MAX_IMPORT_BATCH, csvTitle);

    const json = state.json || emptyJsonState();
    let jsonTitle = lockedTitle;
    if (!jsonTitle && json.busy) jsonTitle = '正在导入…';
    if (!jsonTitle && !json.records.length) jsonTitle = '先读到一个带记录的 JSON 文件。';
    if (!jsonTitle && json.records.length > MAX_IMPORT_BATCH) jsonTitle = `一次最多导入 ${MAX_IMPORT_BATCH} 天记录。`;
    setDisabled('jsonImportBtn', locked || json.busy || !json.records.length || json.records.length > MAX_IMPORT_BATCH, jsonTitle);
  }

  function updateActiveNav() {
    const links = Array.from(document.querySelectorAll('a[data-nav]'));
    if (!links.length) return;
    const sections = ['overview', 'trend', 'content', 'journal']
      .map((id) => byId(id))
      .filter((element) => element && !element.hidden && element.offsetParent !== null);
    if (!sections.length) {
      links.forEach((link) => {
        link.classList.remove('is-active');
        link.removeAttribute('aria-current');
      });
      return;
    }
    let current = sections[0].id;
    const nearBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
    if (nearBottom && sections.some((section) => section.id === 'journal')) {
      current = 'journal';
    } else {
      for (const section of sections) {
        if (section.getBoundingClientRect().top <= 150) current = section.id;
        else break;
      }
    }
    for (const link of links) {
      const active = link.dataset.nav === current;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  }

  function closeMobileMenu() {
    const menu = byId('mobileMenu');
    const button = byId('mobileMenuBtn');
    if (menu) menu.hidden = true;
    if (button) button.setAttribute('aria-expanded', 'false');
  }

  function toggleMobileMenu() {
    const menu = byId('mobileMenu');
    const button = byId('mobileMenuBtn');
    if (!menu) return;
    const willOpen = menu.hidden;
    menu.hidden = !willOpen;
    if (button) button.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (willOpen) {
      const firstLink = menu.querySelector('a[data-nav]');
      if (firstLink) firstLink.focus({ preventScroll: true });
    } else if (button) {
      button.focus({ preventScroll: true });
    }
  }

  function bindEvents() {
    const themeToggle = byId('themeToggle');
    if (themeToggle) {
      themeToggle.addEventListener('click', () => {
        applyTheme(state.theme === 'night' ? 'light' : 'night', true);
        renderCharts();
      });
    }

    const mobileMenuBtn = byId('mobileMenuBtn');
    if (mobileMenuBtn) mobileMenuBtn.addEventListener('click', toggleMobileMenu);

    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const navLink = target.closest('a[data-nav], a.brand');
      if (navLink) {
        const targetId = navLink.dataset.nav || 'overview';
        const section = byId(targetId);
        if (section) {
          event.preventDefault();
          section.scrollIntoView({ behavior: 'smooth', block: 'start' });
          closeMobileMenu();
          window.setTimeout(updateActiveNav, 280);
        }
        return;
      }

      const closer = target.closest('[data-close-dialog]');
      if (closer) {
        event.preventDefault();
        closeDialog(closer.dataset.closeDialog);
        return;
      }

      const retryCharts = target.closest('.js-retry-echarts');
      if (retryCharts) {
        event.preventDefault();
        loadECharts(true).catch(() => {});
        return;
      }

      const menu = byId('mobileMenu');
      const menuButton = byId('mobileMenuBtn');
      if (menu && !menu.hidden && menuButton && !target.closest('#mobileMenu') && !target.closest('#mobileMenuBtn')) {
        closeMobileMenu();
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      const menu = byId('mobileMenu');
      if (!menu || menu.hidden) return;
      closeMobileMenu();
      const button = byId('mobileMenuBtn');
      if (button) button.focus({ preventScroll: true });
    });

    const uidForm = byId('uidForm');
    if (uidForm) {
      uidForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const input = byId('uidInput');
        submitUid(input ? input.value : '');
      });
    }
    const uidInput = byId('uidInput');
    if (uidInput) {
      uidInput.addEventListener('input', () => {
        const wrap = byId('uidInputWrap');
        if (wrap) wrap.classList.remove('is-error');
        restoreUidHelp();
      });
    }
    const changeUidBtn = byId('changeUidBtn');
    if (changeUidBtn) changeUidBtn.addEventListener('click', () => focusUidEntry());
    const demoCta = byId('demoCta');
    if (demoCta) demoCta.addEventListener('click', () => focusUidEntry());
    const syncBtn = byId('syncBtn');
    if (syncBtn) {
      syncBtn.addEventListener('click', () => {
        if (state.isDemo) {
          focusUidEntry('先收一位自己的 UP 主，再开始每日记录。');
          return;
        }
        if (state.offline) {
          toast('本地服务还没连上。先点页面顶部的「重新连接」再同步。', 'warn');
          return;
        }
        const account = currentAccount();
        if (!account) return;
        runSync(account.uid);
      });
    }
    const retryConnectBtn = byId('retryConnectBtn');
    if (retryConnectBtn) retryConnectBtn.addEventListener('click', reconnect);

    const rangeTabs = byId('rangeTabs');
    if (rangeTabs) {
      rangeTabs.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target.closest('button[data-range]') : null;
        if (!target) return;
        const raw = target.dataset.range;
        state.trendRange = raw === 'all' ? 'all' : raw === '7' ? 7 : 30;
        writeHash();
        render();
      });
    }
    const metricPills = byId('metricPills');
    if (metricPills) {
      metricPills.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target.closest('button[data-metric]') : null;
        if (!target || !METRIC_BY_KEY[target.dataset.metric]) return;
        state.trendMetric = target.dataset.metric;
        writeHash();
        render();
      });
    }
    const videoMetricPills = byId('videoMetricPills');
    if (videoMetricPills) {
      videoMetricPills.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target.closest('button[data-vmetric]') : null;
        if (!target) return;
        if (!VIDEO_METRICS.some((metric) => metric.key === target.dataset.vmetric)) return;
        state.rankingMetric = target.dataset.vmetric;
        renderMetricPills();
        renderCharts();
      });
    }

    const videoSearch = byId('videoSearch');
    if (videoSearch) {
      videoSearch.addEventListener('input', () => {
        state.search = videoSearch.value || '';
        renderLibrary(currentAccount(), recordsAsc());
      });
    }
    const content = byId('content');
    if (content) {
      content.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target.closest('button.sort-btn[data-sort]') : null;
        if (!target) return;
        const key = target.dataset.sort;
        if (!['pubdate', 'view', 'like', 'reply', 'coin', 'favorite'].includes(key)) return;
        if (state.videoSort === key) {
          state.videoSortDir = state.videoSortDir === 'desc' ? 'asc' : 'desc';
        } else {
          state.videoSort = key;
          state.videoSortDir = 'desc';
        }
        renderLibrary(currentAccount(), recordsAsc());
      });
    }

    const advancedPanel = byId('advancedPanel');
    if (advancedPanel) {
      advancedPanel.addEventListener('toggle', () => {
        const account = currentAccount();
        if (account) renderAdvanced(account, recordsAsc());
        renderCharts();
      });
    }
    const trackVideoSelect = byId('trackVideoSelect');
    if (trackVideoSelect) {
      trackVideoSelect.addEventListener('change', () => {
        state.trackBvid = trackVideoSelect.value || null;
        renderCharts();
      });
    }
    const trackMetricSelect = byId('trackMetricSelect');
    if (trackMetricSelect) {
      trackMetricSelect.addEventListener('change', () => {
        if (!['view', 'like', 'reply', 'coin', 'favorite'].includes(trackMetricSelect.value)) return;
        state.trackMetric = trackMetricSelect.value;
        renderCharts();
      });
    }

    const addRecordBtn = byId('addRecordBtn');
    if (addRecordBtn) addRecordBtn.addEventListener('click', openRecordDialog);
    const importCsvBtn = byId('importCsvBtn');
    if (importCsvBtn) importCsvBtn.addEventListener('click', openCsvDialog);
    const importJsonBtn = byId('importJsonBtn');
    if (importJsonBtn) importJsonBtn.addEventListener('click', openJsonDialog);
    const exportJsonBtn = byId('exportJsonBtn');
    if (exportJsonBtn) exportJsonBtn.addEventListener('click', exportCurrent);

    const authOpenBtn = byId('authOpenBtn');
    if (authOpenBtn) authOpenBtn.addEventListener('click', openAuthDialog);
    const authForm = byId('authForm');
    if (authForm) {
      authForm.addEventListener('submit', (event) => {
        submitAuthCookie(event);
      });
    }
    const authClearBtn = byId('authClearBtn');
    if (authClearBtn) authClearBtn.addEventListener('click', clearAuthCookie);

    const recordForm = byId('recordForm');
    if (recordForm) {
      recordForm.addEventListener('submit', (event) => {
        event.preventDefault();
        submitManualRecord();
      });
    }
    const journalBody = byId('journalBody');
    if (journalBody) {
      journalBody.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target.closest('.js-delete-record') : null;
        if (!target || target.disabled) return;
        requestDeleteRecord(target.dataset.date);
      });
    }

    for (const id of ['recordDialog', 'csvDialog', 'jsonDialog', 'confirmDialog', 'authDialog']) {
      const dialog = byId(id);
      if (!dialog) continue;
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        if (isDialogBusy(id)) return;
        closeDialog(id);
      });
      dialog.addEventListener('cancel', (event) => {
        if (isDialogBusy(id)) event.preventDefault();
      });
    }

    const csvFileInput = byId('csvFileInput');
    if (csvFileInput) {
      csvFileInput.addEventListener('change', () => {
        handleCsvFile();
        csvFileInput.value = '';
      });
    }
    const csvMappingGrid = byId('csvMappingGrid');
    if (csvMappingGrid) {
      csvMappingGrid.addEventListener('change', (event) => {
        const target = event.target instanceof Element ? event.target.closest('select[data-csv-map]') : null;
        if (target) handleCsvMappingChange(target.dataset.csvMap, target.value);
      });
    }
    const csvImportBtn = byId('csvImportBtn');
    if (csvImportBtn) csvImportBtn.addEventListener('click', importCsv);
    const jsonFileInput = byId('jsonFileInput');
    if (jsonFileInput) {
      jsonFileInput.addEventListener('change', () => {
        handleJsonFile();
        jsonFileInput.value = '';
      });
    }
    const jsonImportBtn = byId('jsonImportBtn');
    if (jsonImportBtn) jsonImportBtn.addEventListener('click', importJson);

    const confirmCancelBtn = byId('confirmCancelBtn');
    if (confirmCancelBtn) confirmCancelBtn.addEventListener('click', () => closeDialog('confirmDialog'));
    const confirmCloseBtn = byId('confirmCloseBtn');
    if (confirmCloseBtn) confirmCloseBtn.addEventListener('click', () => closeDialog('confirmDialog'));
    const confirmOkBtn = byId('confirmOkBtn');
    if (confirmOkBtn) {
      confirmOkBtn.addEventListener('click', () => {
        handleConfirmOk();
      });
    }

    const dialogCleanup = {
      recordDialog: resetRecordDialogUi,
      csvDialog: resetCsvDialog,
      jsonDialog: resetJsonDialog,
      confirmDialog: resetConfirmDialogUi,
      authDialog: resetAuthDialogUi,
    };
    for (const [id, cleanup] of Object.entries(dialogCleanup)) {
      const dialog = byId(id);
      if (!dialog) continue;
      dialog.addEventListener('close', () => cleanup());
    }

    let navFrame = false;
    const scheduleNavUpdate = () => {
      if (navFrame) return;
      navFrame = true;
      window.requestAnimationFrame(() => {
        navFrame = false;
        updateActiveNav();
      });
    };
    window.addEventListener('scroll', scheduleNavUpdate, { passive: true });
    window.addEventListener('resize', () => {
      resizeChartsSoon();
      scheduleNavUpdate();
      if (window.innerWidth > 860) closeMobileMenu();
    });
    window.addEventListener('hashchange', () => {
      const beforeMetric = state.trendMetric;
      const beforeRange = state.trendRange;
      parseHashIntoState();
      if (beforeMetric !== state.trendMetric || beforeRange !== state.trendRange) render();
    });
  }

  async function init() {
    initTheme();
    bindEvents();
    await loadState();
    if (!state.offline) await loadAuth();
    parseHashIntoState();
    render();
    if (!window.echarts) loadECharts().catch(() => {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
