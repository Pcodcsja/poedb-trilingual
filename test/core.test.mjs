import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogFiles, buildCatalog, findEntry, searchCatalog, parseEntryUrl,
  entryUrl, titleName, mergeHistory, tradeUrl, updateFavorites } from '../core.mjs';

const rows = {
  cn: [{ value: 'Fireball', label: '火球', desc: '技能宝石' },
    { value: 'Fireball', label: '重复记录' }],
  tw: [{ value: 'fireball', label: '火球', desc: '技能寶石' }],
  us: [{ value: 'Ancestral_Fireball', label: 'Ancestral Fireball' },
    { value: 'Fireball', label: 'Fireball', desc: 'Skill Gem' },
    { value: 'https://example.com', label: 'external' }],
};

test('extracts independently versioned indices for both game sites', () => {
  const script = '{"autocompletecb_cn.json":"autocompletecb_cn.aaa.json","autocomplete_tw.json":"autocomplete_tw.123.json"}';
  assert.deepEqual(catalogFiles(script, 'poe2'), { cn: 'https://cdn.poe2db.tw/json/autocompletecb_cn.aaa.json' });
  assert.deepEqual(catalogFiles(script, 'poe1'), { tw: 'https://cdn.poedb.tw/json/autocomplete_tw.123.json' });
});

test('merges locales and exact duplicate rows, and ranks exact names first', () => {
  const index = buildCatalog(rows);
  assert.deepEqual(findEntry(index, 'FIREBALL').names, { cn: '火球', tw: '火球', us: 'Fireball' });
  assert.deepEqual(searchCatalog(index, 'fireball').map(entry => entry.path), ['Fireball', 'Ancestral_Fireball']);
  assert.equal(searchCatalog(index, '火球 gem')[0].path, 'Fireball');
  assert.deepEqual(searchCatalog(index, 'external'), []);
});

test('keeps encoded paths and fragments safe across locales', () => {
  const page = parseEntryUrl('https://poedb.tw/tw/Atziri%2C_Queen_of_the_Vaal#Modifiers');
  assert.deepEqual(page, { site: 'poe1', lang: 'tw', path: 'Atziri,_Queen_of_the_Vaal' });
  assert.equal(entryUrl(page.site, 'us', page.path), 'https://poedb.tw/us/Atziri%2C_Queen_of_the_Vaal');
  assert.equal(parseEntryUrl('https://poe2db.tw/cn/'), null);
  assert.equal(parseEntryUrl('https://poedb.tw.evil.test/us/Fireball'), null);
  assert.equal(entryUrl('poe1', 'en', '../evil'), null);
});

test('strips only the database title suffix and ignores error pages', () => {
  assert.equal(titleName('火球 - 流亡2编年史, Path of Exile Wiki cn'), '火球');
  assert.equal(titleName('A - B - PoEDB, Path of Exile Wiki us'), 'A - B');
  assert.equal(titleName('Not Found - PoEDB'), '');
});

test('updates history in place by canonical entry while retaining known names', () => {
  const result = mergeHistory([{ path: 'fireball', names: { us: 'Fireball' } }],
    { path: 'Fireball', names: { tw: '火球' }, lang: 'tw' }, 4);
  assert.deepEqual(result, [{ path: 'Fireball', names: { us: 'Fireball', tw: '火球' }, lang: 'tw', at: 4 }]);
});

test('favorite updates are idempotent across locale variants of the same entry', () => {
  const fireball = { path: 'Fireball', names: { cn: '火球' } };
  const alternate = { path: 'fireball', names: { us: 'Fireball' } };
  const existing = [{ path: 'Chaos_Orb', names: { us: 'Chaos Orb' } }];
  const saved = updateFavorites(existing, fireball, true);
  assert.deepEqual(saved, [fireball, ...existing]);
  assert.equal(updateFavorites(saved, alternate, true), saved);
  assert.deepEqual(updateFavorites(saved, alternate, false), existing);
  assert.equal(updateFavorites(existing, alternate, false), existing);
});

test('favorites retain earlier saves beyond the visit history limit', () => {
  const previous = Array.from({ length: 35 }, (_, index) => ({ path: `Item_${index}` }));
  const entry = { path: 'New_Item' };
  assert.deepEqual(updateFavorites(previous, entry, true), [entry, ...previous]);
});

test('builds a URL-encoded market query when a league and English name are available', () => {
  const url = new URL(tradeUrl('poe2', 'us', 'Fireball', 'Example League'));
  assert.equal(url.pathname, '/trade2/search/poe2/Example%20League');
  assert.equal(JSON.parse(url.searchParams.get('q')).query.term, 'Fireball');
  assert.equal(tradeUrl('poe2', 'tw'), 'https://pathofexile.tw/trade2');
  assert.equal(tradeUrl('poe1', 'cn'), null);
});
