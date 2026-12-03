// Coins, packs, shards and crafting. All functions are pure: they take a
// profile and return a new one, so they're easy to test.
import { THEMES, ITEMS_BY_ID, ALL_ITEMS, themesOpen, GOLD_RARITIES } from './content.js';
import { weightedPick, dayKey } from './rng.js';
import { farmTrait } from './farm-content.js';

// --- Coins: earned per correct answer, never for just finishing a round. ---
// Paid by the word's box *before* the answer: shaky words pay more,
// mastered words pay little, so grinding easy words isn't worth it.
export const BOX_COINS = [15, 12, 10, 8, 5, 2];
// Extra for getting right a word you missed last time.
export const COMEBACK_BONUS = 5;

export function coinsForAnswer(itemBefore, result) {
  if (result === 'wrong') return 0;
  const base = BOX_COINS[itemBefore.box] ?? BOX_COINS[BOX_COINS.length - 1];
  const bonus = itemBefore.lastResult === 'wrong' ? COMEBACK_BONUS : 0;
  const coins = base + bonus;
  return result === 'assisted' ? Math.floor(coins / 2) : coins;
}

// --- Daily coin pace: answers pay less after a lot of play in one day. ---
// Shared by every game. Counts coins paid for answers (mastery rewards are
// paid in full and don't count). The first 300 coins a day pay in full, then
// half, then 1 coin per correct answer, and after DAILY_COIN_MAX the coin bag
// is full until tomorrow (XP and friend XP still count). Resets each day;
// coins already earned are never taken away.
export const DAILY_COIN_MAX = 600;
export const COIN_PACE = [
  { upTo: 300, rate: 1 },
  { upTo: 500, rate: 0.5 },
  { upTo: DAILY_COIN_MAX, rate: 0 }, // 0 = trickle: 1 coin per paying answer
];

export function coinsToday(profile, now) {
  const d = profile.coinDay;
  return d && d.day === dayKey(now) ? d.earned : 0;
}

/** The pace tier for today: { rate, upTo, earned, full }. full = no more coins today. */
export function coinPace(profile, now) {
  const earned = coinsToday(profile, now);
  const tier = COIN_PACE.find((t) => earned < t.upTo);
  return tier ? { ...tier, earned, full: false } : { rate: 0, upTo: DAILY_COIN_MAX, earned, full: true };
}

/**
 * Pay `base` coins for an answer, slowed by today's pace. Returns
 * { profile, coins } with profile.coins and profile.coinDay updated.
 */
export function earnCoins(profile, base, now) {
  if (!(base > 0)) return { profile, coins: 0 };
  const { rate, earned, full } = coinPace(profile, now);
  if (full) return { profile, coins: 0 };
  const coins = rate === 0 ? 1 : Math.max(1, Math.round(base * rate));
  return {
    profile: { ...profile, coins: profile.coins + coins, coinDay: { day: dayKey(now), earned: earned + coins } },
    coins,
  };
}

/** A friendly line for results screens once coins slow down today, else ''. */
export function coinPaceNote(profile, now) {
  const pace = coinPace(profile, now);
  if (pace.full) return `🟡 Your nugget bag is full for today (${DAILY_COIN_MAX} nuggets). XP and friend XP still count. More nuggets tomorrow!`;
  if (pace.rate === 0) return '🟡 Lots of nuggets today! Answers pay 1 nugget for the rest of the day. Full nuggets again tomorrow.';
  if (pace.rate < 1) return '🟡 Lots of nuggets today! Answers pay half for the rest of the day. Full nuggets again tomorrow.';
  return '';
}

// --- Packs ---
// Packs get pricier the more you open in a day (resets daily).
export const PACK_COSTS = [60, 60, 80, 100, 120];
export const PACK_COST = PACK_COSTS[0];
export const DAILY_PACK_CAP = 5;
export const ODDS = { common: 0.65, rare: 0.28, epic: 0.07 };
// A rare-or-better is guaranteed at least once every RARE_PITY packs, and an
// epic at least once every EPIC_PITY packs.
export const RARE_PITY = 4;
export const EPIC_PITY = 12;
export const SHARDS_FOR_DUPLICATE = { common: 5, rare: 15, epic: 40 };
export const CRAFT_COST = { common: 20, rare: 60, epic: 150 };

export function newPackState() {
  return { day: null, openedToday: 0, sinceRare: 0, sinceEpic: 0, total: 0 };
}

export function packsLeftToday(profile, now) {
  const p = profile.packs;
  return p.day === dayKey(now) ? Math.max(0, DAILY_PACK_CAP - p.openedToday) : DAILY_PACK_CAP;
}

/** What the next pack costs today. */
export function packCost(profile, now) {
  const p = profile.packs;
  const opened = p.day === dayKey(now) ? p.openedToday : 0;
  return PACK_COSTS[Math.min(opened, PACK_COSTS.length - 1)];
}

export function canOpenPack(profile, now) {
  if (packsLeftToday(profile, now) <= 0) return { ok: false, reason: 'cap' };
  if (profile.coins < packCost(profile, now)) return { ok: false, reason: 'coins' };
  return { ok: true };
}

/** Packs until the next guaranteed rare-or-better / epic (1 = the next pack). */
export function pityStatus(packs) {
  return { rareIn: RARE_PITY - packs.sinceRare, epicIn: EPIC_PITY - packs.sinceEpic };
}

export function rollRarity(packs, rng = Math.random) {
  if (packs.sinceEpic + 1 >= EPIC_PITY) return 'epic';
  if (packs.sinceRare + 1 >= RARE_PITY) {
    // Guaranteed rare-or-better, keeping epic's share of that slice.
    return rng() < ODDS.epic / (ODDS.epic + ODDS.rare) ? 'epic' : 'rare';
  }
  return weightedPick(Object.entries(ODDS), rng);
}

/**
 * Pick a collectible of the given rarity from a theme. Ones you don't own yet
 * come first, so a duplicate only happens once that tier of the theme is full.
 */
export function pickItem(theme, rarity, collection, rng = Math.random) {
  const tier = theme.items.filter((i) => i.rarity === rarity);
  const missing = tier.filter((i) => !collection[i.id]);
  const pool = missing.length ? missing : tier;
  return pool[Math.floor(rng() * pool.length)];
}

/**
 * Open a pack. opts.free: a Daily Dig pack (no nuggets, still uses one of
 * today's packs). opts.tier: 'rare' = guaranteed rare-or-better, 'epic' = an epic.
 */
export function openPack(profile, themeId, now, rng = Math.random, opts = {}) {
  const check = canOpenPack(profile, now);
  if (!check.ok && !(opts.free && check.reason === 'coins')) throw new Error(`cannot open pack: ${check.reason}`);
  const theme = themesOpen(now).find((t) => t.id === themeId);
  if (!theme) throw new Error(`unknown or not yet open theme: ${themeId}`);

  const today = dayKey(now);
  const prev = profile.packs;
  let rarity = rollRarity(prev, rng);
  if (opts.tier === 'epic') rarity = 'epic';
  else if (opts.tier === 'rare' && rarity === 'common') rarity = rng() < ODDS.epic / (ODDS.epic + ODDS.rare) ? 'epic' : 'rare';
  const item = pickItem(theme, rarity, profile.collection, rng);
  const duplicate = Boolean(profile.collection[item.id]);
  const shards = duplicate ? SHARDS_FOR_DUPLICATE[rarity] : 0;

  const next = {
    ...profile,
    coins: profile.coins - (opts.free ? 0 : packCost(profile, now)),
    shards: profile.shards + shards,
    collection: { ...profile.collection, [item.id]: (profile.collection[item.id] || 0) + 1 },
    packs: {
      day: today,
      openedToday: (prev.day === today ? prev.openedToday : 0) + 1,
      sinceRare: rarity === 'common' ? prev.sinceRare + 1 : 0,
      sinceEpic: rarity === 'epic' ? 0 : prev.sinceEpic + 1,
      total: prev.total + 1,
    },
  };
  return { profile: next, result: { item, rarity, duplicate, shards, themeId } };
}

// --- Daily Dig rewards (src/dailydig.js) ---
// A banked Dig reward is { tier: 'rare' | 'epic' }. The kid uses it either as
// a free pack of at least that tier, or as a free wish at the Wishing Well.
// Either way it uses one of today's packs (the daily cap holds).
export const digTier = (reward) => reward?.tier || 'rare'; // older saves: { rare }

/** Open the oldest banked Daily Dig reward as a pack. */
export function openDigPack(profile, themeId, now, rng = Math.random) {
  const [first, ...rest] = profile.digPacks || [];
  if (!first) throw new Error('no dig pack');
  const r = openPack(profile, themeId, now, rng, { free: true, tier: digTier(first) });
  return { profile: { ...r.profile, digPacks: rest }, result: { ...r.result, dig: true } };
}

/** What a Dig wish for this trait would give: missing friends, best tier first. */
export function digWishPool(profile, attr, now) {
  const [first] = profile.digPacks || [];
  if (!first) return [];
  const all = wishPool(profile, attr, now);
  const order = digTier(first) === 'epic' ? ['epic', 'rare', 'common'] : ['rare', 'epic', 'common'];
  const rarity = order.find((r) => all.some((i) => i.rarity === r));
  return all.filter((i) => i.rarity === rarity);
}

/** Use the oldest banked Daily Dig reward as a free wish. */
export function digWish(profile, attr, now, rng = Math.random) {
  if (packsLeftToday(profile, now) <= 0) throw new Error('cannot wish: cap');
  const pool = digWishPool(profile, attr, now);
  if (!pool.length) throw new Error('cannot wish: none');
  const item = pool[Math.floor(rng() * pool.length)];
  const today = dayKey(now);
  const prev = profile.packs;
  return {
    profile: {
      ...profile,
      digPacks: profile.digPacks.slice(1),
      collection: { ...profile.collection, [item.id]: 1 },
      packs: {
        day: today,
        openedToday: (prev.day === today ? prev.openedToday : 0) + 1,
        sinceRare: item.rarity === 'common' ? prev.sinceRare + 1 : 0,
        sinceEpic: item.rarity === 'epic' ? 0 : prev.sinceEpic + 1,
        total: prev.total + 1,
      },
    },
    result: { item, rarity: item.rarity, duplicate: false, shards: 0, wish: true, dig: true, themeId: item.theme },
  };
}

/** Spend shards to get a specific collectible you don't have yet. */
export function craft(profile, itemId) {
  const item = ITEMS_BY_ID[itemId];
  if (!item) throw new Error(`unknown item: ${itemId}`);
  if (profile.collection[itemId]) throw new Error('already owned');
  const cost = CRAFT_COST[item.rarity];
  if (cost === undefined) throw new Error('only from super packs');
  if (profile.shards < cost) throw new Error('not enough shards');
  return {
    ...profile,
    shards: profile.shards - cost,
    collection: { ...profile.collection, [itemId]: 1 },
  };
}

export function themeProgress(theme, collection) {
  const owned = theme.items.filter((i) => collection[i.id]).length;
  return { owned, total: theme.items.length, complete: owned === theme.items.length };
}

// --- Mastery rewards and Super Packs ---
// The big rewards come from mastering words (reaching the top box for the
// first time), not from grinding answers.
export const MASTERY_COINS = 30;
export const SUPER_PACK_EVERY = 5; // mastered words per Super Pack
export const SUPER_PACK_SHARDS = 150; // if every ultra is already owned

/** Pay the one-time reward for newly mastering a word. */
export function rewardMastery(profile) {
  const progress = (profile.superProgress || 0) + 1;
  const earned = Math.floor(progress / SUPER_PACK_EVERY);
  return {
    ...profile,
    coins: profile.coins + MASTERY_COINS,
    masteredWords: (profile.masteredWords || 0) + 1,
    superProgress: progress % SUPER_PACK_EVERY,
    superPacks: (profile.superPacks || 0) + earned,
  };
}

/** Owned rares, epics and ultras that aren't gold yet. */
export function goldCandidates(profile, items) {
  const gold = profile.gold || {};
  return items.filter((i) => GOLD_RARITIES.includes(i.rarity) && profile.collection[i.id] && !gold[i.id]);
}

/**
 * Open a Super Pack (not limited by the daily cap). In order, the first that
 * has something: a missing ultra from the chosen theme; a gold version of a
 * rare/epic/ultra you own in that theme; a missing ultra from any open theme;
 * a gold version from any open theme; any missing friend in the theme; shards.
 */
export function openSuperPack(profile, themeId, rng = Math.random, now = Date.now()) {
  if (!(profile.superPacks > 0)) throw new Error('no super packs');
  const open = themesOpen(now);
  const theme = open.find((t) => t.id === themeId);
  if (!theme) throw new Error(`unknown or not yet open theme: ${themeId}`);
  const openItems = open.flatMap((t) => t.items.map((i) => ({ ...i, theme: t.id })));
  const themeItems = theme.items.map((i) => ({ ...i, theme: theme.id }));
  const missing = (items) => items.filter((i) => !profile.collection[i.id]);
  const ultras = (items) => items.filter((i) => i.rarity === 'ultra');
  const steps = [
    { pool: missing(ultras(themeItems)), gold: false },
    { pool: goldCandidates(profile, themeItems), gold: true },
    { pool: missing(ultras(openItems)), gold: false },
    { pool: goldCandidates(profile, openItems), gold: true },
    { pool: missing(themeItems), gold: false },
  ];
  const step = steps.find((s) => s.pool.length);
  const next = { ...profile, superPacks: profile.superPacks - 1 };
  if (!step) {
    return { profile: { ...next, shards: profile.shards + SUPER_PACK_SHARDS }, result: { item: null, shards: SUPER_PACK_SHARDS, super: true } };
  }
  const item = step.pool[Math.floor(rng() * step.pool.length)];
  if (step.gold) {
    return {
      profile: { ...next, gold: { ...(profile.gold || {}), [item.id]: true } },
      result: { item, rarity: item.rarity, gold: true, duplicate: false, shards: 0, super: true, themeId: item.theme },
    };
  }
  return {
    profile: { ...next, collection: { ...profile.collection, [item.id]: 1 } },
    result: { item, rarity: item.rarity, duplicate: false, shards: 0, super: true, themeId: item.theme },
  };
}

// --- Wishing Well: a missing friend with the element or job you pick ---
// So a kid who needs (say) a Frost friend for the farm doesn't have to rely on
// luck. Two ways to wish, neither can give an ultra or Legendary:
//  coins:  costs today's pack price + WISH_EXTRA and uses one of today's
//          packs; rarity is rolled like a pack (and counts for pity).
//  shards: pick the rarity yourself and pay WISH_SHARDS for it.
export const WISH_EXTRA = 20;
export const WISH_SHARDS = { common: 15, rare: 45, epic: 110 };
export const WISH_RARITIES = ['common', 'rare', 'epic'];

/** Missing common/rare/epic friends in open themes with that trait. */
export function wishPool(profile, attr, now = Date.now(), rarity = null) {
  return themesOpen(now)
    .flatMap((t) => t.items.map((i) => ({ ...i, theme: t.id })))
    .filter((i) => WISH_RARITIES.includes(i.rarity) && (!rarity || i.rarity === rarity) && !profile.collection[i.id])
    .filter((i) => farmTrait(i.id)?.[attr.kind] === attr.value);
}

export function wishCoinCost(profile, now) {
  return packCost(profile, now) + WISH_EXTRA;
}

export function canWish(profile, attr, pay, now, rarity = null) {
  if (!wishPool(profile, attr, now, pay === 'shards' ? rarity : null).length) return { ok: false, reason: 'none' };
  if (pay === 'shards') {
    if (!WISH_RARITIES.includes(rarity)) return { ok: false, reason: 'rarity' };
    return profile.shards >= WISH_SHARDS[rarity] ? { ok: true } : { ok: false, reason: 'shards' };
  }
  if (packsLeftToday(profile, now) <= 0) return { ok: false, reason: 'cap' };
  return profile.coins >= wishCoinCost(profile, now) ? { ok: true } : { ok: false, reason: 'coins' };
}

/**
 * Make a wish. attr = { kind: 'element' | 'job', value }. pay = 'coins' |
 * 'shards' (with rarity). Returns { profile, result } like openPack.
 */
export function makeWish(profile, attr, pay, now, rng = Math.random, rarity = null) {
  const check = canWish(profile, attr, pay, now, rarity);
  if (!check.ok) throw new Error(`cannot wish: ${check.reason}`);
  if (pay === 'shards') {
    const pool = wishPool(profile, attr, now, rarity);
    const item = pool[Math.floor(rng() * pool.length)];
    return {
      profile: { ...profile, shards: profile.shards - WISH_SHARDS[rarity], collection: { ...profile.collection, [item.id]: 1 } },
      result: { item, rarity: item.rarity, duplicate: false, shards: 0, wish: true, themeId: item.theme },
    };
  }
  const all = wishPool(profile, attr, now);
  const today = dayKey(now);
  const prev = profile.packs;
  let rolled = rollRarity(prev, rng);
  // If nothing with that trait is missing at the rolled rarity, step down, then up.
  const order = [rolled, ...['epic', 'rare', 'common'].filter((r) => r !== rolled)];
  rolled = order.find((r) => all.some((i) => i.rarity === r));
  const pool = all.filter((i) => i.rarity === rolled);
  const item = pool[Math.floor(rng() * pool.length)];
  const next = {
    ...profile,
    coins: profile.coins - wishCoinCost(profile, now),
    collection: { ...profile.collection, [item.id]: 1 },
    packs: {
      day: today,
      openedToday: (prev.day === today ? prev.openedToday : 0) + 1,
      sinceRare: item.rarity === 'common' ? prev.sinceRare + 1 : 0,
      sinceEpic: item.rarity === 'epic' ? 0 : prev.sinceEpic + 1,
      total: prev.total + 1,
    },
  };
  return { profile: next, result: { item, rarity: item.rarity, duplicate: false, shards: 0, wish: true, themeId: item.theme } };
}
