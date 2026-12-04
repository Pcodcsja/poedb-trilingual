import assert from 'node:assert/strict';
import test from 'node:test';
import { skillCategory, nativeHoverUrl, skillLinkKey, previewCategory, previewAssetUrl } from '../skill-preview.mjs';

test('recognizes localized active, support and spirit gem categories', () => {
  for (const name of ['Skill Gems', 'Support Skill Gems', 'Spirit Gems', 'Lineage Supports', '技能宝石', '輔助寶石', '精神寶石']) {
    assert.equal(skillCategory({ descriptions: { cn: name } }), 'skill', name);
  }
});

test('skips known non-skill results and allows verification of older saved entries', () => {
  for (const name of ['Passive Skill', 'Uncut Skill Gems', '可堆叠通货', 'Quest']) {
    assert.equal(skillCategory({ descriptions: { cn: name } }), 'other', name);
  }
  assert.equal(skillCategory({}), 'unknown');
  assert.equal(skillCategory({ descriptions: { tw: ' ', en: '' } }), 'unknown');
});

test('retargets the website hover query to the language of the hovered row', () => {
  const poisonTrap = 'https://poe2db.tw/us/Poison_Trap';
  assert.equal(nativeHoverUrl('?t=deferred&n=Poison+Trap&_=f0262b8e', poisonTrap),
    'https://poe2db.tw/us/hover?t=deferred&n=Poison+Trap&_=f0262b8e');
  assert.equal(nativeHoverUrl('?s=opaque%3D', 'https://poedb.tw/cn/Fireball'), 'https://poedb.tw/cn/hover?s=opaque%3D');
  assert.equal(skillLinkKey('https://poe2db.tw/tw/Stormblast_Bolts#gem'), skillLinkKey('https://poe2db.tw/us/stormblast_bolts'));
});

test('only uses the correct website or locale-specific CDN route for native popups', () => {
  const skill = 'https://poe2db.tw/tw/Fire_Penetration_I';
  const cdn = '/cache2/tw/Poe_Data_GemEffects_hover/ab1234';
  assert.equal(nativeHoverUrl(cdn, skill), 'https://cdn.poe2db.tw' + cdn);
  assert.equal(nativeHoverUrl(cdn, skill.replace('/tw/', '/cn/')), null);
  assert.equal(nativeHoverUrl('https://example.com/tw/hover?s=opaque', skill), null);
  assert.equal(nativeHoverUrl('https://poedb.tw/tw/hover?s=opaque', skill), null);
  assert.equal(nativeHoverUrl('javascript:alert(1)', skill), null);
});

test('covers equipment bases and uniques while skipping known passive and quest results', () => {
  for (const description of ['Helmets', '头盔', '頭部', '傳奇', 'Unique', 'Crossbows', '戒指', 'Flasks', 'Jewels']) {
    assert.equal(previewCategory({ descriptions: { us: description } }), 'equipment', description);
  }
  for (const description of ['Passive Skill', '天賦', 'Quest']) {
    assert.equal(previewCategory({ descriptions: { us: description } }), 'other', description);
  }
  assert.equal(previewCategory({ descriptions: { tw: '技能寶石' } }), 'skill');
  assert.equal(previewCategory({ descriptions: { tw: '新裝備分類' } }), 'unknown');
});

test('enables currency previews for the localized database categories', () => {
  for (const [language, description] of [['cn', '可堆叠通货'], ['tw', '可堆疊通貨'], ['us', 'Stackable Currency'],
    ['cn', '通货'], ['tw', '通貨'], ['us', 'Currency']]) {
    assert.equal(previewCategory({ descriptions: { [language]: description } }), 'currency', description);
  }
});

test('preserves original CDN and official item art but rejects unrelated asset origins', () => {
  const base = 'https://poe2db.tw/tw/Riptide';
  const icon = 'https://web.poecdn.com/protected/image/poe2/announcements/Riptide.png';
  assert.equal(previewAssetUrl(icon, base), icon);
  assert.equal(previewAssetUrl('https://cdn.poedb.tw/image/Goldrim.webp', base), 'https://cdn.poedb.tw/image/Goldrim.webp');
  assert.equal(previewAssetUrl('https://example.com/item.webp', base), null);
  assert.equal(previewAssetUrl('javascript:alert(1)', base), null);
});
