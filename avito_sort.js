// ==UserScript==
// @name         Avito Loader
// @namespace    avito-loader
// @version      1.0.0
// @description  Скачивает фото, видео и описание объявлений Avito в ZIP (папки avito_img / avito_video / avito_text + data.json). Очередь ссылок, Старт/Стоп, сбор ссылок со страницы.
// @description:en  Downloads photos, video and description of Avito listings into a ZIP (avito_img / avito_video / avito_text + data.json). Link queue, Start/Stop, collect links from a page. UI is in Russian.
// @match        https://www.avito.ru/*
// @match        https://avito.ru/*
// @match        https://kinescope.io/*
// @match        https://*.kinescope.io/*
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_notification
// @connect      *
// @run-at       document-idle
// ==/UserScript==

/*
 * Avito Loader для Tampermonkey — то же, что и программа, но работает прямо в вашем браузере.
 * Раз вы сами открыли страницу, капча обычно не появляется; если появилась — просто пройдите её, скрипт подождёт.
 *
 * Как пользоваться: откройте объявление -> справа внизу кнопка «⬇» -> «Скачать это объявление».
 * Для нескольких объявлений вставьте ссылки в «Очередь» и нажмите «Старт» (или на странице выдачи
 * нажмите «Со страницы», чтобы взять все ссылки оттуда).
 *
 * Результат — файл <название>.zip в папке «Загрузки». Внутри уже готовая структура:
 *     avito_img/001.jpg …    avito_video/1080p.mp4    avito_text/description.txt    data.json
 * Распакуйте zip в AVITO_DATA/avito_new_files/ (например, «Извлечь всё» создаст папку с названием объявления).
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  //  Общие константы и мелкие помощники
  // ---------------------------------------------------------------------------
  const BASE = 'https://www.avito.ru';
  const GALLERY = '[data-marker="item-view/main-gallery"]';
  const PLAYER = '[data-marker="videoStreamPlayer/video-player-wrapper"]';
  const PLAY_BUTTON = '[data-marker="player/play-button"]';
  const READY_SELECTOR = '[data-marker="item-view/title-info"], h1[itemprop="name"], h1';
  const BLOCK_MARKERS = ['доступ ограничен', 'проблема с ip', 'подтвердите, что вы не робот', 'captcha'];
  const IS_TOP = window.top === window.self;

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);

  // ---------------------------------------------------------------------------
  //  Перехват адресов видео (аналог вкладки «Сеть» -> «mp4»)
  //  Работает и во вложенных окнах (плеер может лежать в iframe) — они шлют адреса в главное окно.
  // ---------------------------------------------------------------------------
  const MP4_RE = /\/(\d{3,4})p?\.mp4$/i;
  const found = { mp4: {}, hls: null };

  function consider(raw, fromFrame) {
    if (!raw || typeof raw !== 'string' || raw.startsWith('blob:') || raw.startsWith('data:')) return;
    let u;
    try { u = new URL(raw, location.href); } catch (e) { return; }
    const m = MP4_RE.exec(u.pathname);
    if (m) {
      const q = parseInt(m[1], 10);
      if (!found.mp4[q]) {
        found.mp4[q] = { clean: u.origin + u.pathname, full: u.href };
        if (!IS_TOP && !fromFrame) postToTop(u.href);
      }
    } else if (/master\.m3u8$/i.test(u.pathname) && !found.hls) {
      found.hls = u.origin + u.pathname;
      if (!IS_TOP && !fromFrame) postToTop(u.href);
    }
  }

  function postToTop(href) {
    try { window.top.postMessage({ __avitoLoader: 'video', urls: [href] }, '*'); } catch (e) { /* ignore */ }
  }

  function startSniffer() {
    try { performance.setResourceTimingBufferSize(3000); } catch (e) { /* ignore */ }
    try { performance.getEntriesByType('resource').forEach((e) => consider(e.name)); } catch (e) { /* ignore */ }
    try {
      new PerformanceObserver((list) => list.getEntries().forEach((e) => consider(e.name)))
        .observe({ type: 'resource', buffered: true });
    } catch (e) { /* ignore */ }
    setInterval(() => $$('video').forEach((v) => consider(v.currentSrc || v.src)), 1000);
    if (IS_TOP) {
      window.addEventListener('message', (e) => {
        const d = e.data;
        if (d && d.__avitoLoader === 'video' && Array.isArray(d.urls)) d.urls.forEach((u) => consider(u, true));
      });
    }
  }

  startSniffer();
  if (!IS_TOP) return; // во вложенных окнах (плеер) делаем только перехват; панель и всё остальное — в главном окне

  // ---------------------------------------------------------------------------
  //  Ссылки, названия, ключи — те же правила, что и в программе
  // ---------------------------------------------------------------------------
  const URL_RE = /(?:https?:\/\/)?(?:[\w-]+\.)?avito\.ru\/[^\s<>"']+/gi;

  function extractUrls(text) {
    const out = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const hits = line.match(URL_RE) || [];
      for (let u of hits) {
        u = u.replace(/[.,;)»”]+$/, '');
        out.push(/^https?:\/\//i.test(u) ? u : 'https://' + u);
      }
    }
    return out;
  }

  function slugFromUrl(url) {
    let path = '';
    try { path = new URL(url, location.href).pathname; } catch (e) { path = String(url); }
    let seg = path.replace(/\/+$/, '').split('/').pop() || '';
    try { seg = decodeURIComponent(seg); } catch (e) { /* оставляем как есть */ }
    // eslint-disable-next-line no-control-regex
    seg = seg.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^[ .]+|[ .]+$/g, '');
    return seg || 'item';
  }

  function adKey(url) {
    const slug = slugFromUrl(url);
    const m = /_(\d+)$/.exec(slug);
    return m ? m[1] : slug;
  }

  const isAdPage = () => /_\d+$/.test(slugFromUrl(location.href));

  // ---------------------------------------------------------------------------
  //  ZIP без сжатия («store») — фото и видео и так сжаты, зато быстро и без внешних библиотек
  // ---------------------------------------------------------------------------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /** entries: [{name: 'avito_img/001.jpg', data: Uint8Array}] -> Blob */
  function buildZip(entries) {
    const enc = new TextEncoder();
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [];
    const central = [];
    let offset = 0;
    for (const e of entries) {
      const name = enc.encode(e.name);
      const crc = crc32(e.data);
      const size = e.data.length;
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true);        // имена в UTF-8
      lh.setUint16(8, 0, true);             // без сжатия
      lh.setUint16(10, dosTime, true);
      lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, size, true);
      lh.setUint32(22, size, true);
      lh.setUint16(26, name.length, true);
      lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, e.data);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, size, true);
      ch.setUint32(24, size, true);
      ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + size;
    }
    let centralSize = 0;
    for (const c of central) centralSize += c.length;
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 120000);
  }

  // ---------------------------------------------------------------------------
  //  Настройки и очередь (хранятся между страницами)
  // ---------------------------------------------------------------------------
  const DEFAULTS = { quality: 1080, pauseMin: 5, pauseMax: 12, video: true, videoLimitMB: 300, force: false };

  function loadState() {
    let s = {};
    try { s = JSON.parse(GM_getValue('al_state', '') || '{}') || {}; } catch (e) { s = {}; }
    return {
      queue: Array.isArray(s.queue) ? s.queue : [],
      running: !!s.running,
      open: s.open !== false,
      settings: Object.assign({}, DEFAULTS, s.settings || {}),
    };
  }
  const S = loadState();
  const persist = () => { try { GM_setValue('al_state', JSON.stringify(S)); } catch (e) { /* ignore */ } };

  const STATUS_TEXT = {
    pending: 'Ожидает', running: 'Скачивается', captcha: 'Нужна капча',
    done: 'Готово', error: 'Ошибка', stopped: 'Остановлено',
  };

  function addToQueue(urls) {
    let added = 0;
    const have = new Set(S.queue.map((i) => i.key));
    for (const url of urls) {
      const key = adKey(url);
      if (have.has(key)) continue;
      have.add(key);
      S.queue.push({ url, key, slug: slugFromUrl(url), status: 'pending', msg: '' });
      added++;
    }
    persist();
    return added;
  }

  // ---------------------------------------------------------------------------
  //  Разбор страницы объявления (как parse_item в программе)
  // ---------------------------------------------------------------------------
  const txt = (n) => {
    if (!n) return null;
    const t = (n.innerText || n.textContent || '').replace(/ /g, ' ').trim();
    return t || null;
  };
  const firstOf = (sels) => { for (const s of sels) { const n = $(s); if (n) return n; } return null; };

  function parseItem() {
    const item = { url: location.origin + location.pathname };
    const m = /_(\d+)$/.exec(location.pathname.replace(/\/+$/, ''));
    item.id = m ? m[1] : null;
    item.title = txt(firstOf(['[data-marker="item-view/title-info"]', 'h1[itemprop="name"]', 'h1']));

    const priceNode = firstOf(['[data-marker="item-view/item-price"]', 'span[itemprop="price"]']);
    item.price = null;
    item.price_text = txt(priceNode);
    if (priceNode) {
      item.price = priceNode.getAttribute('content') || null;
      if (item.price === null) item.price = (item.price_text || '').replace(/[^\d]/g, '') || null;
    }
    const cur = $('meta[itemprop="priceCurrency"], [itemprop="priceCurrency"]');
    item.currency = cur ? cur.getAttribute('content') : null;

    item.description = txt(firstOf(['[data-marker="item-view/item-description"]', '[itemprop="description"]']));
    item.address = txt(firstOf(['[itemprop="address"]', '[data-marker="item-view/item-address"]']));
    item.published = txt($('[data-marker="item-view/item-date"]'));
    item.views = txt($('[data-marker="item-view/total-views"]'));

    const params = {};
    $$('[data-marker="item-view/item-params"] li, [data-marker="item-view/item-params"] p').forEach((li) => {
      const t = (li.textContent || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
      const i = t.indexOf(':');
      if (i > 0) params[t.slice(0, i).trim()] = t.slice(i + 1).trim();
    });
    item.params = params;

    item.breadcrumbs = $$('[data-marker="breadcrumbs"] a, [itemtype*="BreadcrumbList"] a')
      .map((a) => (a.textContent || '').trim()).filter(Boolean);

    const seller = {
      name: txt($('[data-marker="seller-info/name"]')),
      label: txt($('[data-marker="seller-info/label"]')),
      rating: txt($('[data-marker="seller-rating/score"]')),
      reviews: txt($('[data-marker="seller-rating/summary"]')),
    };
    const link = $('[data-marker="seller-link/link"], [data-marker="seller-info/name"] a');
    if (link && link.getAttribute('href')) {
      try { seller.profile_url = new URL(link.getAttribute('href'), BASE).href; } catch (e) { /* ignore */ }
    }
    item.seller = {};
    Object.keys(seller).forEach((k) => { if (seller[k]) item.seller[k] = seller[k]; });
    return item;
  }

  function looksBlocked() {
    const head = ((document.body && document.body.innerText) || '').slice(0, 4000).toLowerCase();
    return BLOCK_MARKERS.some((m) => head.includes(m));
  }

  // ---------------------------------------------------------------------------
  //  Фото: кликаем по миниатюрам галереи и собираем большие картинки
  // ---------------------------------------------------------------------------
  const imgToken = (u) => { const m = /\/image\/1\/([^?]+)/.exec(u); return m ? m[1] : u; };

  function mainImages() {
    const g = $(GALLERY) || document;
    const vw = innerWidth, vh = innerHeight;
    return $$('img', g)
      .filter((i) => !i.closest('li') && !i.closest(PLAYER) && /img\.avito\.st\/image/.test(i.src))
      .map((i) => {
        const r = i.getBoundingClientRect();
        const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
        const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
        return { src: i.src, visible: w * h };
      });
  }
  const maxBy = (arr, key) => arr.reduce((a, b) => (b[key] > a[key] ? b : a));

  class Stopped extends Error {}

  async function collectGalleryImages(ctx) {
    const gallery = $(GALLERY);
    if (!gallery) {
      const og = $('meta[property="og:image"]');
      return og && og.content ? [og.content] : [];
    }
    gallery.scrollIntoView({ block: 'center' });
    await sleep(300);
    const extra = new Map();     // всё, что увидели по дороге
    const ordered = new Map();   // в порядке слайдов
    const snapshot = () => {
      const items = mainImages();
      for (const it of items) { const t = imgToken(it.src); if (!extra.has(t)) extra.set(t, it.src); }
      return items;
    };
    snapshot();
    const thumbs = $$('ul > li[data-index]', gallery);
    let clicked = 0;
    for (let n = 0; n < thumbs.length; n++) {
      ctx.check();
      ctx.progress(`Фото: просматриваю галерею ${n + 1}/${thumbs.length}`, 0.05 + 0.25 * (n / thumbs.length));
      const li = thumbs[n];
      if (li.querySelector('[data-icon-name="playfilled"]')) continue; // слайд с видео
      const btn = li.querySelector('button');
      if (!btn) continue;
      const known = new Set(extra.keys());
      btn.click();   // клик на уровне DOM — не зависит от того, виден ли ряд миниатюр
      clicked++;
      let chosen = null;
      for (let k = 0; k < 12; k++) {     // ждём, пока ленивая картинка получит src (до ~1.8 с)
        await sleep(150);
        const fresh = snapshot().filter((x) => !known.has(imgToken(x.src)));
        if (fresh.length) { chosen = maxBy(fresh, 'visible'); break; }
      }
      if (!chosen) {                     // слайд уже был подгружен — берём тот, что сейчас на экране
        const shown = snapshot().filter((x) => x.visible > 0);
        if (shown.length) chosen = maxBy(shown, 'visible');
      }
      if (chosen && !ordered.has(imgToken(chosen.src))) ordered.set(imgToken(chosen.src), chosen.src);
    }
    for (const [t, u] of extra) if (!ordered.has(t)) ordered.set(t, u);
    ctx.log(`галерея: миниатюр ${thumbs.length}, кликов ${clicked}, фото найдено ${ordered.size}`);
    return Array.from(ordered.values());
  }

  // ---------------------------------------------------------------------------
  //  Видео: ждём запрос mp4 (его делает сам плеер), при необходимости нажимаем «play»
  // ---------------------------------------------------------------------------
  function pickVideo(quality) {
    const qs = Object.keys(found.mp4).map(Number).sort((a, b) => a - b);
    if (!qs.length) return null;
    let q = qs.includes(quality) ? quality : null;
    if (q === null) { const lower = qs.filter((x) => x <= quality); q = lower.length ? lower[lower.length - 1] : qs[qs.length - 1]; }
    return Object.assign({ quality: q }, found.mp4[q]);
  }

  async function waitForVideo(ctx, quality) {
    const has = $(PLAYER) || $(GALLERY + ' [data-icon-name="playfilled"]') || $('video');
    if (!has) return null;
    const t0 = Date.now();
    let pressed = false, opened = false;
    while (Date.now() - t0 < 15000) {
      ctx.check();
      ctx.progress('Видео: жду адрес файла…', 0.32);
      if (Object.keys(found.mp4).length) { await sleep(1500); break; } // дать долететь запросам других качеств
      const age = Date.now() - t0;
      if (!pressed && age > 4000) {
        pressed = true;
        const b = $(PLAY_BUTTON);
        if (b) b.click();
      }
      if (!opened && age > 8000) {       // слайд с видео не показан — открываем его миниатюру
        opened = true;
        const th = $(GALLERY + ' li[data-index] [data-icon-name="playfilled"]');
        const btn = th && th.closest('button');
        if (btn) btn.click();
      }
      await sleep(500);
    }
    return pickVideo(quality);
  }

  // ---------------------------------------------------------------------------
  //  Сеть: GM_xmlhttpRequest обходит ограничения CORS (картинки и видео лежат на другом домене)
  // ---------------------------------------------------------------------------
  class TooBig extends Error { constructor(total) { super('too big'); this.total = total; } }

  function gmGet(url, opts) {
    const o = opts || {};
    return new Promise((resolve, reject) => {
      let ctl = null;
      let settled = false;
      const done = (fn, v) => { if (!settled) { settled = true; fn(v); } };
      const headers = {};
      if (o.referer) headers.Referer = o.referer;
      ctl = GM_xmlhttpRequest({
        method: 'GET', url, headers, responseType: 'arraybuffer', timeout: o.timeout || 120000,
        onprogress: (e) => {
          if (o.onProgress) o.onProgress(e.loaded || 0, e.total || 0);
          if (o.maxBytes && e.total && e.total > o.maxBytes) {
            done(reject, new TooBig(e.total));
            try { ctl && ctl.abort && ctl.abort(); } catch (x) { /* ignore */ }
          }
        },
        onload: (r) => {
          if (r.status >= 400 || r.status === 0) return done(reject, new Error('HTTP ' + r.status));
          done(resolve, { buffer: r.response, headers: r.responseHeaders || '' });
        },
        onerror: () => done(reject, new Error('сетевая ошибка')),
        ontimeout: () => done(reject, new Error('таймаут')),
        onabort: () => done(reject, new Error('прервано')),
      });
    });
  }

  function sniffExt(u8, headers) {
    if (u8[0] === 0xFF && u8[1] === 0xD8) return '.jpg';
    if (u8[0] === 0x89 && u8[1] === 0x50) return '.png';
    if (u8[0] === 0x52 && u8[1] === 0x49 && u8[8] === 0x57) return '.webp';
    if (u8[0] === 0x47 && u8[1] === 0x49) return '.gif';
    const m = /content-type:\s*image\/(\w+)/i.exec(headers || '');
    return m ? '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]) : '.jpg';
  }

  async function pool(items, n, fn) {
    const res = new Array(items.length);
    let next = 0;
    const worker = async () => { while (next < items.length) { const k = next++; res[k] = await fn(items[k], k); } };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
    return res;
  }

  async function downloadImages(urls, ctx) {
    let finished = 0;
    const files = await pool(urls, 6, async (url, i) => {
      let last = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        ctx.check();
        try {
          const r = await gmGet(url, { referer: BASE + '/', timeout: 45000 });
          const u8 = new Uint8Array(r.buffer);
          if (u8.length < 100 || u8[0] === 0x3C) throw new Error('это не картинка');
          finished++;
          ctx.progress(`Фото: скачано ${finished}/${urls.length}`, 0.35 + 0.35 * (finished / urls.length));
          return { name: `avito_img/${String(i + 1).padStart(3, '0')}${sniffExt(u8, r.headers)}`, data: u8 };
        } catch (e) {
          if (e instanceof Stopped) throw e;
          last = e;
          await sleep(500);
        }
      }
      ctx.log(`! не удалось скачать фото ${i + 1}: ${last && last.message}`);
      finished++;
      return null;
    });
    return files.filter(Boolean);
  }

  async function downloadVideo(video, ctx, slug) {
    const limit = (S.settings.videoLimitMB || 300) * 1024 * 1024;
    const urls = Array.from(new Set([video.clean, video.full]));
    let lastErr = null;
    for (const referer of [BASE + '/', 'https://kinescope.io/', null]) {
      for (const url of urls) {
        ctx.check();
        try {
          const r = await gmGet(url, {
            referer, maxBytes: limit, timeout: 600000,
            onProgress: (a, b) => ctx.progress(
              `Видео ${video.quality}p: ${(a / 1048576).toFixed(1)}${b ? ' из ' + (b / 1048576).toFixed(1) : ''} МБ`,
              0.7 + 0.2 * (b ? a / b : 0.5)),
          });
          return { entry: { name: `avito_video/${video.quality}p.mp4`, data: new Uint8Array(r.buffer) } };
        } catch (e) {
          if (e instanceof Stopped) throw e;
          if (e instanceof TooBig) return { separate: await saveBigVideo(url, referer, video.quality, slug, ctx), total: e.total };
          lastErr = e;
        }
      }
    }
    throw new Error('не удалось скачать видео: ' + (lastErr && lastErr.message));
  }

  /** Видео больше лимита: не держим в памяти, а скачиваем отдельным файлом прямо на диск. */
  function saveBigVideo(url, referer, quality, slug, ctx) {
    ctx.progress('Видео большое — сохраняю отдельным файлом…', 0.8);
    const name = `${slug}_${quality}p.mp4`;
    return new Promise((resolve, reject) => {
      const opts = { url, name, onload: () => resolve(name), onerror: (e) => reject(new Error('GM_download: ' + (e && e.error))), ontimeout: () => reject(new Error('таймаут')) };
      if (referer) opts.headers = { Referer: referer };
      try { GM_download(opts); } catch (e) { reject(e); }
    });
  }

  // ---------------------------------------------------------------------------
  //  Скачивание одного объявления целиком
  // ---------------------------------------------------------------------------
  async function waitReady(ctx) {
    const t0 = Date.now();
    let blockedSince = 0;
    for (;;) {
      ctx.check();
      const blocked = looksBlocked();
      if ($(READY_SELECTOR) && !blocked) return;
      if (blocked) {
        if (!blockedSince) { blockedSince = Date.now(); ctx.captcha(true); ctx.log('! Капча/блокировка — пройдите проверку, скрипт подождёт'); }
        if (Date.now() - blockedSince > 15 * 60 * 1000) throw new Error('капча не пройдена за 15 минут');
      } else {
        if (blockedSince) { blockedSince = 0; ctx.captcha(false); }
        if (Date.now() - t0 > 30000) throw new Error('страница объявления не загрузилась (нет заголовка)');
      }
      await sleep(800);
    }
  }

  async function downloadAd(ctx) {
    ctx.progress('Жду загрузку страницы…', 0.01);
    await waitReady(ctx);
    ctx.captcha(false);
    window.scrollTo(0, 0);
    await sleep(700);
    const slug = slugFromUrl(location.href);
    const data = parseItem();
    if (!data.title) throw new Error('не нашёл название объявления');
    ctx.log(`${slug}: «${data.title}»`);

    const imageUrls = await collectGalleryImages(ctx);
    data.images = imageUrls;
    let video = null;
    if (S.settings.video) video = await waitForVideo(ctx, Number(S.settings.quality) || 1080);
    data.video_qualities = Object.keys(found.mp4).map(Number).sort((a, b) => a - b);
    data.video_hls = found.hls;

    const entries = [];
    entries.push(...await downloadImages(imageUrls, ctx));
    data.saved_images = entries.map((e) => e.name);
    data.saved_videos = [];
    if (video) {
      ctx.check();
      try {
        const r = await downloadVideo(video, ctx, slug);
        if (r.entry) { entries.push(r.entry); data.saved_videos.push(r.entry.name); } else {
          data.video_file = r.separate;
          ctx.log(`видео ${(r.total / 1048576).toFixed(0)} МБ сохранено отдельным файлом: ${r.separate}`);
        }
      } catch (e) {
        if (e instanceof Stopped) throw e;
        data.video_error = e.message;           // фото и текст всё равно сохраняем
        ctx.log('! ' + e.message);
      }
    } else if (S.settings.video && data.video_hls) {
      ctx.log('mp4 не пойман, в data.json сохранена ссылка на HLS-плейлист (video_hls)');
    }
    data.key = adKey(location.href);
    data.slug = slug;
    data.downloaded_at = new Date().toISOString();

    const enc = new TextEncoder();
    entries.push({ name: 'avito_text/description.txt', data: enc.encode(data.description || '') });
    entries.push({ name: 'data.json', data: enc.encode(JSON.stringify(data, null, 2)) });
    ctx.progress('Собираю ZIP…', 0.95);
    await sleep(50);
    saveBlob(buildZip(entries), slug + '.zip');
    const note = `фото: ${data.saved_images.length}` + (data.saved_videos.length ? `, видео: ${video.quality}p` : data.video_file ? ', видео отдельным файлом' : '');
    ctx.progress(`Готово — ${slug}.zip в «Загрузках» (${note})`, 1);
    return note;
  }

  // ---------------------------------------------------------------------------
  //  Панель на странице (в shadow DOM, чтобы стили сайта ей не мешали)
  // ---------------------------------------------------------------------------
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: "Segoe UI", system-ui, -apple-system, Arial, sans-serif; }
    .root { position: fixed; right: 18px; bottom: 18px; z-index: 2147483647; color: #1c1c1c; font-size: 13px; }
    .fab { width: 52px; height: 52px; border-radius: 26px; border: 0; cursor: pointer; background: #1c1c1c; color: #fff;
           font-size: 22px; box-shadow: 0 6px 20px rgba(0,0,0,.28); position: relative; }
    .fab:hover { background: #333; }
    .badge { position: absolute; top: -4px; right: -4px; min-width: 20px; height: 20px; border-radius: 10px; background: #f2602f;
             color: #fff; font-size: 11px; line-height: 20px; padding: 0 5px; font-weight: 700; }
    .card { width: 372px; max-height: calc(100vh - 36px); overflow: auto; background: #ededed; border-radius: 22px;
            box-shadow: 0 10px 40px rgba(0,0,0,.3); padding: 14px; }
    .head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
    .logo { width: 28px; height: 28px; border-radius: 14px; background: #f2602f; color: #fff; display: grid; place-items: center; font-weight: 700; }
    .title { font-weight: 700; font-size: 15px; flex: 1; }
    .sec { background: #fff; border-radius: 18px; padding: 12px 14px; margin-bottom: 10px; }
    .sec h4 { margin: 0 0 8px; font-size: 13px; }
    .muted { color: #7a7a7a; font-size: 12px; }
    .btn { border: 0; border-radius: 999px; padding: 9px 14px; font-size: 13px; font-weight: 600; cursor: pointer; background: #f3f3f3; color: #1c1c1c; }
    .btn:hover { background: #e6e6e6; }
    .btn.dark { background: #1c1c1c; color: #fff; } .btn.dark:hover { background: #3a3a3a; }
    .btn.orange { background: #f2602f; color: #fff; } .btn.orange:hover { background: #d9511f; }
    .btn[disabled] { opacity: .45; cursor: default; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
    .row > .btn { flex: 1; white-space: nowrap; }
    .bar { height: 10px; border-radius: 5px; background: #eaeaea; overflow: hidden; margin: 8px 0; }
    .bar > i { display: block; height: 100%; width: 0; background: #f2602f; border-radius: 5px; transition: width .25s; }
    textarea { width: 100%; height: 70px; resize: vertical; border: 0; border-radius: 12px; background: #f3f3f3; padding: 8px 10px; font-size: 12px; color: #1c1c1c; }
    .list { max-height: 190px; overflow: auto; margin-top: 8px; }
    .it { display: flex; align-items: center; gap: 8px; padding: 5px 2px; border-bottom: 1px solid #f0f0f0; }
    .it .n { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
    .it .s { font-size: 11px; color: #7a7a7a; }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: #a8a8a8; flex: none; }
    .dot.running { background: #1e6fd9; } .dot.captcha { background: #f2602f; } .dot.done { background: #1f8a4c; }
    .dot.error { background: #d32f2f; } .dot.stopped { background: #e0a100; }
    .x { cursor: pointer; color: #a8a8a8; border: 0; background: none; font-size: 14px; }
    .x:hover { color: #d32f2f; }
    .log { margin-top: 8px; max-height: 84px; overflow: auto; font: 11px/1.4 Consolas, monospace; color: #555; white-space: pre-wrap; }
    details summary { cursor: pointer; font-weight: 600; font-size: 13px; }
    .set { display: grid; grid-template-columns: 1fr auto; gap: 8px 10px; align-items: center; margin-top: 10px; }
    .set input[type=number], .set select { width: 78px; border: 0; border-radius: 10px; background: #f3f3f3; padding: 6px 8px; font-size: 12px; }
    .set label.chk { grid-column: 1 / 3; display: flex; gap: 8px; align-items: center; }
    .err { color: #d32f2f; }
  `;

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) el.append(kid && kid.nodeType ? kid : document.createTextNode(kid == null ? '' : String(kid)));
    return el;
  }

  const ui = {};
  let runCtx = null;   // контекст текущего скачивания (для кнопки «Стоп»)

  function buildPanel() {
    const host = document.createElement('div');
    host.id = 'avito-loader-host';
    const shadow = host.attachShadow({ mode: 'open' });
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      shadow.adoptedStyleSheets = [sheet];
    } catch (e) {
      const st = document.createElement('style');
      st.textContent = CSS;
      shadow.append(st);
    }

    ui.fab = h('button', { class: 'fab', title: 'Avito Loader', onclick: () => { S.open = true; persist(); render(); } },
      '⬇', (ui.badge = h('span', { class: 'badge' }, '0')));

    ui.status = h('div', {}, '');
    ui.bar = h('i');
    ui.log = h('div', { class: 'log' });
    ui.btnOne = h('button', { class: 'btn dark', onclick: onDownloadOne }, '⬇  Скачать это объявление');
    ui.pageHint = h('div', { class: 'muted' }, '');

    ui.ta = h('textarea', { placeholder: 'Вставьте ссылки на объявления, по одной в строке…' });
    ui.list = h('div', { class: 'list' });
    ui.qTitle = h('h4', {}, 'Очередь');
    ui.btnStart = h('button', { class: 'btn dark', onclick: onStart }, '▶ Старт');
    ui.btnStop = h('button', { class: 'btn', onclick: onStop }, '■ Стоп');
    ui.pauseInfo = h('div', { class: 'muted' }, '');

    const selQuality = h('select', { onchange: (e) => { S.settings.quality = Number(e.target.value); persist(); } },
      ...[1080, 720, 480, 360].map((q) => h('option', { value: q, selected: Number(S.settings.quality) === q }, q + 'p')));
    const num = (key, min) => h('input', {
      type: 'number', min, value: S.settings[key],
      onchange: (e) => { const v = Number(e.target.value); S.settings[key] = isFinite(v) && v >= min ? v : DEFAULTS[key]; persist(); },
    });
    const chk = (key, text) => h('label', { class: 'chk' },
      h('input', { type: 'checkbox', checked: !!S.settings[key], onchange: (e) => { S.settings[key] = e.target.checked; persist(); } }), text);

    const card = h('div', { class: 'card' },
      h('div', { class: 'head' }, h('div', { class: 'logo' }, 'A'), h('div', { class: 'title' }, 'Avito Loader'),
        h('button', { class: 'btn', onclick: () => { S.open = false; persist(); render(); } }, '—')),
      h('div', { class: 'sec' }, h('h4', {}, 'Это объявление'), ui.pageHint, ui.status,
        h('div', { class: 'bar' }, ui.bar), ui.btnOne, ui.log),
      h('div', { class: 'sec' }, ui.qTitle, ui.ta,
        h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: onAddText }, 'Добавить'),
          h('button', { class: 'btn', onclick: onAddFromPage }, 'Со страницы')),
        ui.list,
        h('div', { class: 'row' }, ui.btnStart, ui.btnStop),
        h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: onClearDone }, 'Убрать готовые'),
          h('button', { class: 'btn', onclick: onClearAll }, 'Очистить всё')),
        ui.pauseInfo),
      h('div', { class: 'sec' }, h('details', {}, h('summary', {}, 'Настройки'),
        h('div', { class: 'set' },
          'Качество видео', selQuality,
          'Пауза между объявлениями, сек (от)', num('pauseMin', 0),
          'Пауза между объявлениями, сек (до)', num('pauseMax', 0),
          'Видео крупнее, МБ — отдельным файлом', num('videoLimitMB', 20),
          chk('video', 'Скачивать видео'),
          chk('force', 'Скачать заново уже готовые (при «Старт»)')))));
    ui.card = card;
    ui.root = h('div', { class: 'root' }, ui.fab, card);
    shadow.append(ui.root);
    document.documentElement.append(host);
  }

  const STATUS_CLASS = (s) => 'dot ' + s;

  function render() {
    if (!ui.root) return;
    const pending = S.queue.filter((i) => i.status === 'pending').length;
    ui.badge.textContent = String(S.queue.length);
    ui.badge.style.display = S.queue.length ? '' : 'none';
    ui.fab.style.display = S.open ? 'none' : '';
    ui.card.style.display = S.open ? '' : 'none';

    ui.qTitle.textContent = `Очередь · ${S.queue.length}` + (S.queue.length ? ` (осталось ${pending})` : '');
    ui.btnStart.disabled = S.running || !S.queue.length;
    ui.btnStop.disabled = !S.running;
    ui.btnOne.disabled = !isAdPage() || !!runCtx;
    ui.pageHint.textContent = isAdPage() ? 'Скачает фото, видео и текст со страницы.' : 'Откройте страницу объявления, чтобы скачать его.';

    ui.list.replaceChildren(...S.queue.slice(-300).map((it) => h('div', { class: 'it', title: it.url },
      h('span', { class: STATUS_CLASS(it.status) }),
      h('span', { class: 'n' }, it.slug),
      h('span', { class: 's' }, it.msg && it.status !== 'done' ? it.msg : STATUS_TEXT[it.status] || it.status),
      h('button', { class: 'x', title: 'Убрать', onclick: () => { if (it.status === 'running') return; S.queue = S.queue.filter((x) => x !== it); persist(); render(); } }, '✕'))));
  }

  function setProgress(text, frac) {
    if (!ui.root) return;
    ui.status.textContent = text;
    ui.status.className = '';
    if (typeof frac === 'number') ui.bar.style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
  }
  function logLine(text) {
    if (!ui.root) return;
    ui.log.textContent = (ui.log.textContent + text + '\n').split('\n').slice(-40).join('\n');
    ui.log.scrollTop = ui.log.scrollHeight;
  }

  function newCtx(item) {
    const ctx = {
      stopped: false,
      check() { if (ctx.stopped) throw new Stopped(); },
      progress: setProgress,
      log: logLine,
      captcha(on) {
        if (item) { item.status = on ? 'captcha' : 'running'; persist(); render(); }
        if (on) setProgress('Нужна капча — пройдите проверку на странице, скрипт подождёт', null);
      },
    };
    return ctx;
  }

  // ---------------------------------------------------------------------------
  //  Кнопки панели
  // ---------------------------------------------------------------------------
  async function onDownloadOne() {
    if (runCtx || !isAdPage()) return;
    const item = S.queue.find((i) => i.key === adKey(location.href));
    const ctx = (runCtx = newCtx(item));
    ui.log.textContent = '';
    try {
      const note = await downloadAd(ctx);
      if (item) { item.status = 'done'; item.msg = note; persist(); }
    } catch (e) {
      if (e instanceof Stopped) setProgress('Остановлено', 0);
      else { setProgress('Ошибка: ' + e.message, 0); ui.status.className = 'err'; logLine('Ошибка: ' + (e.stack || e.message)); if (item) { item.status = 'error'; item.msg = e.message; persist(); } }
    } finally { runCtx = null; render(); }
  }

  function onAddText() {
    const urls = extractUrls(ui.ta.value);
    if (!urls.length) { setProgress('В тексте нет ссылок avito.ru', null); return; }
    const added = addToQueue(urls);
    ui.ta.value = '';
    setProgress(`Добавлено ссылок: ${added}` + (urls.length > added ? `, пропущено (уже в очереди): ${urls.length - added}` : ''), null);
    render();
  }

  function collectLinksFromPage() {
    const set = new Set();
    $$('a[href]').forEach((a) => {
      try {
        const u = new URL(a.href, location.href);
        if (u.hostname !== location.hostname) return;
        const parts = u.pathname.replace(/\/+$/, '').split('/');
        if (parts.length >= 3 && /_\d{6,}$/.test(parts[parts.length - 1])) set.add(u.origin + u.pathname);
      } catch (e) { /* ignore */ }
    });
    return Array.from(set);
  }

  function onAddFromPage() {
    const links = collectLinksFromPage();
    if (!links.length) { setProgress('На этой странице нет ссылок на объявления', null); return; }
    const added = addToQueue(links);
    setProgress(`Со страницы найдено ссылок: ${links.length}, добавлено: ${added}`, null);
    render();
  }

  function onClearDone() { S.queue = S.queue.filter((i) => i.status !== 'done'); persist(); render(); }
  function onClearAll() { if (S.running) return; S.queue = []; persist(); render(); }

  function onStart() {
    if (S.running || !S.queue.length) return;
    for (const it of S.queue) {
      if (S.settings.force || it.status !== 'done') { it.status = 'pending'; it.msg = ''; }
    }
    S.running = true;
    persist();
    render();
    queueStep();
  }

  function onStop() {
    S.running = false;
    for (const it of S.queue) if (it.status === 'running' || it.status === 'captcha') it.status = 'stopped';
    persist();
    if (runCtx) runCtx.stopped = true;
    if (waitCancel) waitCancel();
    ui.pauseInfo.textContent = '';
    setProgress('Остановлено', 0);
    render();
  }

  // ---------------------------------------------------------------------------
  //  Очередь: страница за страницей (после перехода скрипт запускается заново и продолжает)
  // ---------------------------------------------------------------------------
  let waitCancel = null;

  async function pauseBetween() {
    const lo = Math.max(0, Number(S.settings.pauseMin) || 0);
    const hi = Math.max(lo, Number(S.settings.pauseMax) || lo);
    const total = rnd(lo, hi);
    const t0 = Date.now();
    let cancelled = false;
    waitCancel = () => { cancelled = true; };
    while (!cancelled && Date.now() - t0 < total * 1000) {
      ui.pauseInfo.textContent = `Следующее объявление через ${Math.max(0, Math.ceil(total - (Date.now() - t0) / 1000))} с`;
      await sleep(250);
    }
    waitCancel = null;
    ui.pauseInfo.textContent = '';
    return !cancelled;
  }

  function finishRun() {
    S.running = false;
    persist();
    const done = S.queue.filter((i) => i.status === 'done').length;
    const err = S.queue.filter((i) => i.status === 'error').length;
    setProgress(`Очередь завершена: готово ${done}` + (err ? `, ошибок ${err}` : ''), 1);
    try { GM_notification({ title: 'Avito Loader', text: `Очередь завершена: готово ${done}` + (err ? `, ошибок ${err}` : ''), timeout: 8000 }); } catch (e) { /* ignore */ }
    render();
  }

  async function queueStep() {
    if (!S.running || runCtx) return;
    const pageKey = isAdPage() ? adKey(location.href) : null;
    const item = pageKey ? S.queue.find((i) => i.key === pageKey && ['pending', 'running', 'captcha', 'stopped'].includes(i.status)) : null;
    if (item) {
      item.status = 'running'; item.msg = ''; persist(); render();
      const ctx = (runCtx = newCtx(item));
      ui.log.textContent = '';
      try {
        item.msg = await downloadAd(ctx);
        item.status = 'done';
      } catch (e) {
        if (e instanceof Stopped) item.status = 'stopped';
        else { item.status = 'error'; item.msg = e.message; logLine('Ошибка: ' + (e.stack || e.message)); setProgress('Ошибка: ' + e.message, 0); ui.status.className = 'err'; }
      } finally { runCtx = null; persist(); render(); }
      if (!S.running) return;
      if (!S.queue.some((i) => i.status === 'pending')) return finishRun();
      if (!(await pauseBetween()) || !S.running) return;
    }
    if (!S.running) return;
    const next = S.queue.find((i) => i.status === 'pending');
    if (!next) return finishRun();
    if (pageKey && next.key === pageKey) return queueStep();   // уже на нужной странице
    setProgress('Открываю: ' + next.slug, 0);
    location.href = next.url;
  }

  // ---------------------------------------------------------------------------
  //  Запуск
  // ---------------------------------------------------------------------------
  function boot() {
    if (document.getElementById('avito-loader-host')) return;
    buildPanel();
    render();
    // адрес в браузере может поменяться без перезагрузки (переход внутри сайта) — обновляем кнопки
    let lastHref = location.href;
    setInterval(() => { if (location.href !== lastHref) { lastHref = location.href; render(); } }, 1000);
    if (S.running) setTimeout(queueStep, 600);
  }

  try { window.__avitoLoaderTest = { extractUrls, slugFromUrl, adKey, crc32, buildZip, pickVideo, found }; } catch (e) { /* ignore */ }
  boot();
})();
