// Daily Dig: the spelling goal for each day (Jason, 2026-12-03).
// Spell every word on this week's list right DIG_STREAK times in a row today
// (a word that already has DIG_EASY_FROM+ stars needs just one right, so the
// dig gets quicker each day as the list gets stronger). A miss or a hint
// starts that word's count over, and unfinished words keep coming back.
// Finishing pays a Dig Chest once a day; the chest gets better on the 2nd and
// 3rd day of the same list, so coming back each day always has a goal.
// Pure functions: take a profile, return a new one.
import { dayKey } from './rng.js';

export const DIG_STREAK = 2;
export const DIG_EASY_FROM = 3;
// By which Daily Dig this is for the current list (1st, 2nd, 3rd+).
// tier: a free Dig reward the kid uses as a pack of at least that tier or as a
// free Wishing Well wish (src/economy.js openDigPack / digWish). It uses one
// of today's packs, so the daily pack cap holds. Jason (2026-12-03): never
// just a common. coins: bonus nuggets, paid in full like mastery rewards.
export const DIG_REWARDS = [
  { coins: 30, tier: 'rare' },
  { coins: 40, tier: 'rare' },
  { coins: 50, tier: 'epic' },
];

export function digReward(count) {
  return DIG_REWARDS[Math.min(count, DIG_REWARDS.length) - 1] || DIG_REWARDS[0];
}

/** Today's dig, reset at the start of each day and for each new list. */
export function digOf(profile, now) {
  const d = profile.dig;
  const today = dayKey(now);
  const batch = profile.currentBatch;
  const count = d && d.batch === batch ? d.count : 0;
  if (d && d.day === today && d.batch === batch) return d;
  // A new list the same day starts a new dig, but the reward stays once a day.
  const claimed = Boolean(d && d.day === today && d.claimed);
  return { day: today, batch, streaks: {}, missed: {}, done: claimed ? ids(profile) : [], claimed, count };
}

const ids = (profile) => profile.words.filter((w) => w.batch === profile.currentBatch).map((w) => w.id);

/** Right answers in a row a word needs today. */
export function digNeed(item) {
  return item && item.box >= DIG_EASY_FROM ? 1 : DIG_STREAK;
}

/** Progress on today's dig: { done, total, claimed, ids (words still to dig), reward, count }. */
export function digProgress(profile, now) {
  const d = digOf(profile, now);
  const ids = profile.words.filter((w) => w.batch === profile.currentBatch).map((w) => w.id);
  const doneSet = new Set(d.done);
  const left = ids.filter((id) => !doneSet.has(id));
  return {
    done: ids.length - left.length,
    total: ids.length,
    left,
    claimed: d.claimed,
    count: d.count,
    reward: digReward(d.claimed ? d.count : d.count + 1),
    streaks: d.streaks,
    missed: d.missed || {},
  };
}

/**
 * Count one answer toward today's dig. itemBefore is the word's srs item
 * before the answer. Returns { profile, dug (this word finished today),
 * claimed (the reward, if this answer finished the whole dig) }.
 */
export function digAnswer(profile, wordId, result, itemBefore, now) {
  const word = profile.words.find((w) => w.id === wordId);
  if (!word || word.batch !== profile.currentBatch) return { profile, dug: false, claimed: null };
  let d = digOf(profile, now);
  if (result === 'wrong') d = { ...d, missed: { ...(d.missed || {}), [wordId]: ((d.missed || {})[wordId] || 0) + 1 } };
  if (d.done.includes(wordId)) return { profile: d === profile.dig ? profile : { ...profile, dig: d }, dug: false, claimed: null };
  const streak = result === 'correct' ? (d.streaks[wordId] || 0) + 1 : 0;
  const dug = streak >= digNeed(itemBefore);
  let next = { ...d, streaks: { ...d.streaks, [wordId]: streak }, done: dug ? [...d.done, wordId] : d.done };
  let claimed = null;
  const total = profile.words.filter((w) => w.batch === profile.currentBatch).length;
  let p = profile;
  if (dug && !next.claimed && next.done.length >= total) {
    const count = next.count + 1;
    claimed = { ...digReward(count), count };
    next = { ...next, claimed: true, count };
    p = {
      ...p,
      coins: p.coins + claimed.coins,
      digPacks: [...(p.digPacks || []), { tier: claimed.tier }],
      digsDone: (p.digsDone || 0) + 1,
    };
  }
  return { profile: { ...p, dig: next }, dug, claimed };
}

/** True when the word still needs digging today (used to pick words). */
export function needsDig(profile, wordId, now) {
  const d = digOf(profile, now);
  return !d.done.includes(wordId);
}
