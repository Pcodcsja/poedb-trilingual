import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const cdn = 'https://cdn.poe2db.tw';
const header = hash => cdn + '/js/poedb_header.' + hash + '.js';
const file = lang => cdn + '/json/autocompletecb_' + lang + '.aaa.json';
const rows = {
  cn: [{ value: 'Fireball', label: '火球' }],
  tw: [{ value: 'Fireball', label: '火球' }],
  us: [{ value: 'Fireball', label: 'Fireball' }]
};
const textResponse = (url, body) => {
  const response = new Response(body);
  Object.defineProperty(response, 'url', { value: url });
  return response;
};
let instance = 0;

async function startBackground(t, data, fetch) {
  let messageListener;
  t.mock.method(globalThis, 'fetch', fetch);
  globalThis.chrome = {
    runtime: { getURL: path => 'chrome-extension://test/' + path,
      onMessage: { addListener: listener => { messageListener = listener; } } },
    action: { onClicked: { addListener() {} } }
  };
  globalThis.caches = {
    open: async () => ({
      match: async () => data ? Response.json(data) : undefined,
      put: async () => {}
    })
  };
  t.after(() => {
    delete globalThis.chrome;
    delete globalThis.caches;
  });
  await import('../background.mjs?test=' + ++instance);
  return (message, sender) => new Promise(resolve => {
    messageListener(message, sender || {
      url: 'chrome-extension://test/sidepanel.html', frameId: 1,
      tab: { id: 1, url: 'https://poe2db.tw/cn/Fireball' }
    }, resolve);
  });
}

test('stale cached search responds while an index refresh is still waiting for the CDN', async t => {
  const dates = Object.fromEntries(Object.keys(rows).map(lang => [lang, 1]));
  const requests = [];
  let unblock;
  const gate = new Promise(resolve => { unblock = resolve; });
  const send = await startBackground(t, { rows, dates, header: header('old'), count: 1 }, async url => {
    requests.push(url);
    await gate;
    if (url === header('new')) {
      return textResponse(url, JSON.stringify(Object.fromEntries(Object.keys(rows).map(lang =>
        ['autocompletecb_' + lang + '.json', file(lang).split('/').at(-1)]))));
    }
    const lang = url.match(/autocompletecb_(cn|tw|us)/u)[1];
    return Response.json(rows[lang]);
  });
  const query = { type: 'search', site: 'poe2', query: '火球', header: header('new') };
  const first = send(query);
  const timeout = Symbol();
  try {
    const result = await Promise.race([first, delay(150, timeout)]);
    assert.notEqual(result, timeout, 'cached results should not wait for the CDN');
    assert.equal(result.results[0].path, 'Fireball');
    assert.equal(result.refreshPending, true);
    const firstRefresh = send({ ...query, waitForUpdate: true });
    const secondRefresh = send({ ...query, waitForUpdate: true });
    unblock();
    const completed = await Promise.all([firstRefresh, secondRefresh]);
    assert.equal(completed[0].status.stale, false);
    assert.deepEqual(completed[0], completed[1]);
    assert.equal(requests.length, 4);
  } finally {
    unblock();
    await first;
  }
});

test('sidebar search uses offline fuzzy matching for cached names', async t => {
  const dates = Object.fromEntries(Object.keys(rows).map(lang => [lang, Date.now()]));
  const send = await startBackground(t, { rows, dates, header: header('old'), count: 1 }, async () => {
    assert.fail('cached search should not request the network');
  });
  for (const query of ['伙球', 'huoqiu', 'fierball']) {
    const result = await send({ type: 'search', query, site: 'poe2', header: header('old') });
    assert.equal(result.results[0].path, 'Fireball');
  }
});

test('automatic refresh reuses identical versioned files and explicit refresh reloads them', async t => {
  const dates = Object.fromEntries(Object.keys(rows).map(lang => [lang, 1]));
  const files = Object.fromEntries(Object.keys(rows).map(lang => [lang, file(lang)]));
  const requests = [];
  const send = await startBackground(t, { rows, dates, files, header: header('old'), count: 1 }, async (url, options) => {
    requests.push([url, options.cache]);
    if (url === header('new')) {
      return textResponse(url, JSON.stringify(Object.fromEntries(Object.keys(rows).map(lang =>
        ['autocompletecb_' + lang + '.json', file(lang).split('/').at(-1)]))));
    }
    return Response.json(rows[url.match(/autocompletecb_(cn|tw|us)/u)[1]]);
  });
  const query = { site: 'poe2', query: '火球', header: header('new') };
  const result = await send({ ...query, type: 'search', waitForUpdate: true });
  assert.equal(result.status.stale, false);
  assert.deepEqual(requests, [[header('new'), 'default']]);
  await send({ ...query, type: 'refresh' });
  assert.deepEqual(requests.slice(1), [header('new'), ...Object.values(files)].map(url => [url, 'reload']));
});

test('a manual refresh still reloads files if an automatic revalidation is already running', async t => {
  const files = Object.fromEntries(Object.keys(rows).map(lang => [lang, file(lang)]));
  const dates = Object.fromEntries(Object.keys(rows).map(lang => [lang, 1]));
  const requests = [];
  let release;
  let observed;
  const ready = new Promise(resolve => { observed = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const send = await startBackground(t, { rows, dates, files, header: header('old'), count: 1 }, async (url, options) => {
    requests.push([url, options.cache]);
    if (url === header('new')) {
      if (options.cache === 'default') {
        observed();
        await gate;
      }
      return textResponse(url, JSON.stringify(Object.fromEntries(Object.keys(rows).map(lang =>
        ['autocompletecb_' + lang + '.json', file(lang).split('/').at(-1)]))));
    }
    return Response.json(rows[url.match(/autocompletecb_(cn|tw|us)/u)[1]]);
  });
  const query = { site: 'poe2', header: header('new') };
  const automatic = send({ ...query, type: 'search', waitForUpdate: true });
  await ready;
  const manual = send({ ...query, type: 'refresh' });
  await delay(0);
  release();
  await Promise.all([automatic, manual]);
  assert.deepEqual(requests.slice(1), [header('new'), ...Object.values(files)].map(url => [url, 'reload']));
});

test('returns the local current name first and fills missing languages on request', async t => {
  const requests = [];
  const send = await startBackground(t, null, async url => {
    requests.push(url);
    return textResponse(url, '<title>' + (url.includes('/tw/') ? '火球' : 'Fireball') + ' - PoE2DB</title>');
  });
  const current = { type: 'current', url: 'https://poe2db.tw/cn/Fireball', title: '火球 - 流亡2编年史' };
  const immediate = await send({ ...current, cachedOnly: true });
  assert.deepEqual(immediate.entry.names, { cn: '火球' });
  assert.equal(immediate.missingNames, true);
  assert.deepEqual(requests, []);
  const completed = await send(current);
  assert.deepEqual(completed.entry.names, { cn: '火球', tw: '火球', us: 'Fireball' });
  assert.equal(requests.length, 2);
});

test('uses the localized item heading when a Chinese deferred page has an English title', async t => {
  const value = 'Blueflame_Bracers';
  const cached = { rows: { cn: [{ value, label: 'Blueflame Bracers' }], us: [{ value, label: 'Blueflame Bracers' }] } };
  const send = await startBackground(t, cached, async url => {
    const parts = ['<title>Blueflame Bracers - PoE2DB</title>'];
    if (url.includes('/cn/')) {
      parts.push('<div id="Deferred">藍焰護腕</div>');
      parts.push('<span data-tabname="蓝焰护腕 <small>传奇</small>"></span><h3 style="display: none">蓝焰护腕</h3>');
    }
    const stream = new ReadableStream({
      pull(controller) {
        if (parts.length) controller.enqueue(new TextEncoder().encode(parts.shift()));
        else controller.close();
      }
    });
    return textResponse(url, stream);
  });
  const current = {
    type: 'current', url: 'https://poe2db.tw/tw/Blueflame_Bracers', title: '藍焰護腕'
  };
  const first = await send({ ...current, cachedOnly: true });
  assert.equal(first.entry.names.cn, undefined);
  assert.equal(first.missingNames, true);
  const result = await send(current);
  assert.deepEqual(result.entry.names, { tw: '藍焰護腕', us: 'Blueflame Bracers', cn: '蓝焰护腕' });
});

test('historical cards can request content beyond a cached primary item preview', async t => {
  const send = await startBackground(t, null, async url => {
    const parts = ['<div class="itemboximage"></div>', '<div>Version 0.5.5</div><div class="itemboximage"></div></body>'];
    const stream = new ReadableStream({
      pull(controller) {
        if (parts.length) controller.enqueue(new TextEncoder().encode(parts.shift()));
        else controller.close();
      }
    });
    return textResponse(url, stream);
  });
  const preview = await send({ type: 'preview-entry', site: 'poe2', lang: 'us', path: 'Blueflame_Bracers' });
  assert.doesNotMatch(preview.text, /Version 0\.5\.5/u);
  const target = 'https://poe2db.tw/tw/Blueflame_Bracers';
  const history = await send({ type: 'bilingual-entry', target, includeVariants: true }, { url: target, frameId: 0 });
  assert.match(history.text, /Version 0\.5\.5/u);
});

test('keeps reading long item pages until the native card is available', async t => {
  let chunksRead = 0;
  const send = await startBackground(t, null, async url => {
    const filler = 'x'.repeat(65_536);
    const chunks = [filler, filler, filler, filler, '<div class="itemboximage">Vaal Orb</div>', filler, filler];
    const stream = new ReadableStream({
      pull(controller) {
        if (!chunks.length) return controller.close();
        chunksRead += 1;
        controller.enqueue(new TextEncoder().encode(chunks.shift()));
      }
    });
    return textResponse(url, stream);
  });
  const result = await send({ type: 'preview-entry', site: 'poe1', lang: 'us', path: 'Vaal_Orb' });
  assert.ok(result.text.includes('Vaal Orb'), 'Preview should include the card after the large table');
  assert.ok(chunksRead < 7);
});
