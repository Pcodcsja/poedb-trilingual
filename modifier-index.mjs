export function extractModifierData(source) {
  const constructor = /\bnew\s+ModsView\s*\(\s*(?=\{)/u.exec(source);
  if (!constructor) return null;
  const start = constructor.index + constructor[0].length;
  let depth = 0;
  let quoted = false;
  for (let end = start; end < source.length; end += 1) {
    const char = source[end];
    if (quoted) {
      if (char === '\\') end += 1;
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}' && --depth === 0) {
      if (!/^\s*\)/u.test(source.slice(end + 1))) return null;
      try {
        return JSON.parse(source.slice(start, end + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function modifierDisplayKey(text, tags) {
  return JSON.stringify([text, tags]);
}

export function modifierTierKey(text, tags, name, level) {
  return JSON.stringify([text, tags, name, String(level)]);
}

function panelKey(pool, mod) {
  const generation = String(mod.ModGenerationTypeID);
  const column = generation === '1' || generation === '2' ? generation : '0';
  // ModsView uses pool + displayed generation + first family for the collapse target.
  return (pool + column + mod.ModFamilyList[0]).replace(/['"]/gu, '');
}

function groups(data) {
  const byPanel = new Map();
  for (const [pool, records] of Object.entries(data)) {
    if (!Array.isArray(records)) continue;
    for (const mod of records) {
      if (!Array.isArray(mod?.ModFamilyList) || typeof mod.str !== 'string') continue;
      const key = panelKey(pool, mod);
      if (!byPanel.has(key)) byPanel.set(key, []);
      byPanel.get(key).push(mod);
    }
  }
  return byPanel;
}

function modifierIdentity(mod) {
  return JSON.stringify([
    mod.ModFamilyList, String(mod.ModGenerationTypeID), String(mod.Level), Number(mod.DropChance) || 0,
    mod.fossil_no, mod.adds_no, mod.spawn_no, mod.TagsList, mod.WeightList, mod.BaseItemTypesID, mod.Tier
  ]);
}

function statNumbers(mod) {
  return mod.str.replace(/<[^>]*>/gu, ' ').match(/\d+(?:\.\d+)?/gu)?.sort() || [];
}

function sourceKeys(mod) {
  const keys = [];
  if (mod.ID) keys.push('id:' + mod.ID);
  if (mod.Code) keys.push('code:' + mod.Code);
  if (mod.hover?.startsWith('?s=')) keys.push('hover:' + mod.hover);
  if (mod.StatsStr) keys.push('stats:' + mod.StatsStr);
  return keys;
}

function sourceName(mod) {
  return mod.Name?.match?.(/\bhref=["']([^"']+)["']/u)?.[1] || mod.Name;
}

export function indexModifiers(local, english, format) {
  const localGroups = groups(local);
  const englishGroups = groups(english);
  const cache = new Map();
  let preview;
  function panel(panelId) {
    if (cache.has(panelId)) return cache.get(panelId);
    const candidates = new Map();
    const sources = new Map();
    const fingerprint = (identity, numbers) => JSON.stringify([identity, numbers]);
    for (const mod of englishGroups.get(panelId) || []) {
      const key = fingerprint(modifierIdentity(mod), statNumbers(mod));
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key).push(mod);
      for (const source of sourceKeys(mod)) {
        if (!sources.has(source)) sources.set(source, []);
        sources.get(source).push(mod);
      }
    }
    const summary = new Map();
    const tiers = new Map();
    for (const mod of localGroups.get(panelId) || []) {
      const numbers = statNumbers(mod);
      const identity = modifierIdentity(mod);
      let matches = candidates.get(fingerprint(identity, numbers)) || [];
      const one = numbers.indexOf('1');
      // Some Chinese lines spell out one where the English line uses an article.
      if (!matches.length && one >= 0) {
        matches = candidates.get(fingerprint(identity, numbers.toSpliced(one, 1))) || [];
      }
      const exact = sourceKeys(mod).map(key => sources.get(key)).find(list => list?.length === 1);
      const name = sourceName(mod);
      const sameName = name ? matches.filter(candidate => name === sourceName(candidate)) : [];
      const { text, tags } = format(mod.str, mod.mod_no || []);
      const key = modifierDisplayKey(text, tags);
      const alternatives = new Map();
      const names = new Set();
      for (const candidate of exact || (sameName.length ? sameName : matches)) {
        const display = format(candidate.str, candidate.mod_no || []);
        if (display.text) {
          alternatives.set(modifierDisplayKey(display.text, display.tags), display);
          names.add(format(candidate.Name || '', []).text);
        }
      }
      const match = alternatives.size === 1 ? alternatives.values().next().value : null;
      const previous = summary.get(key);
      const agrees = previous && match &&
        modifierDisplayKey(previous.text, previous.tags) === modifierDisplayKey(match.text, match.tags);
      summary.set(key, summary.has(key) && !agrees ? null : match);
      if (!match) continue;
      const tierKey = modifierTierKey(text, tags, format(mod.Name || '', []).text, mod.Level);
      const tier = { ...match, name: names.size === 1 ? names.values().next().value : '' };
      tiers.set(tierKey, tiers.has(tierKey) && JSON.stringify(tiers.get(tierKey)) !== JSON.stringify(tier) ? null : tier);
    }
    for (const [key, value] of summary) {
      if (!value) summary.delete(key);
    }
    const result = { summary, tiers };
    cache.set(panelId, result);
    return result;
  }
  return {
    panel,
    preview(displayKey) {
      if (!preview) {
        preview = new Map();
        for (const key of localGroups.keys()) {
          for (const [display, match] of panel(key).summary) {
            const previous = preview.get(display);
            if (!preview.has(display)) preview.set(display, match);
            else if (JSON.stringify(previous) !== JSON.stringify(match)) preview.set(display, null);
          }
        }
      }
      return preview.get(displayKey);
    },
  };
}
