import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProfile, addWords, recordAnswer, pickPracticeWord, LOG_MAX } from '../src/profile.js';
import { digProgress, DIG_REWARDS, DIG_STREAK } from '../src/dailydig.js';
import { openDigPack, openPack, DAILY_PACK_CAP, packsLeftToday } from '../src/economy.js';
import { review, newItem, MAX_BOX, STAR_RULES } from '../src/srs.js';
import { themesOpen } from '../src/content.js';
import { mulberry32 } from '../src/rng.js';

const T0 = new Date(2026, 11, 3, 15).getTime();
const DAY = 24 * 3600e3;
const MIN = 60e3;

function kid(words = ['cat', 'dog', 'sun']) {
  return addWords(newProfile('Kid', T0), words.map((w) => ({ id: w, word: w, sentence: '' })), T0).profile;
}

test('Daily Dig: every word right twice in a row pays once a day, a miss starts the word over', () => {
  let p = kid();
  let now = T0;
  const say = (id, r) => {
    const res = recordAnswer(p, id, r, (now += MIN));
    p = res.profile;
    return res;
  };
  say('cat', 'correct');
  assert.equal(digProgress(p, now).done, 0);
  say('cat', 'wrong');
  say('cat', 'correct');
  assert.equal(digProgress(p, now).done, 0, 'the miss started cat over');
  assert.equal(say('cat', 'correct').dug, true);
  say('dog', 'correct');
  say('dog', 'assisted');
  say('dog', 'correct');
  assert.equal(digProgress(p, now).done, 1, 'a hint starts the word over too');
  say('dog', 'correct');
  say('sun', 'correct');
  const coins = p.coins;
  const last = say('sun', 'correct');
  assert.deepEqual(last.dig, { ...DIG_REWARDS[0], count: 1 });
  assert.equal(p.coins, coins + last.coins + DIG_REWARDS[0].coins);
  assert.equal(p.digPacks.length, 1);
  assert.equal(digProgress(p, now).claimed, true);
  // More play today doesn't pay again.
  for (const id of ['cat', 'dog', 'sun']) assert.equal(say(id, 'correct').dig, null);
  // Tomorrow: a new dig, and it pays more.
  now = T0 + DAY;
  assert.equal(digProgress(p, now).done, 0);
  assert.equal(digProgress(p, now).reward.coins, DIG_REWARDS[1].coins);
  let got = null;
  for (const id of ['cat', 'dog', 'sun']) for (let k = 0; k < DIG_STREAK; k++) got = say(id, 'correct').dig || got;
  assert.equal(got.count, 2);
  // A new list starts the count over, but the dig still pays once a day.
  p = addWords(p, [{ id: 'hat', word: 'hat', sentence: '' }], now).profile;
  assert.equal(digProgress(p, now).claimed, true, 'already paid today');
  assert.equal(digProgress(p, now + DAY).claimed, false);
  assert.equal(digProgress(p, now + DAY).reward.coins, DIG_REWARDS[0].coins);
});

test('Daily Dig gets quicker: a word with 3+ stars needs just one right', () => {
  let p = kid(['cat']);
  p = { ...p, srs: { ...p.srs, cat: { ...p.srs.cat, box: 3, seen: 5 } } };
  const r = recordAnswer(p, 'cat', 'correct', T0);
  assert.equal(r.dug, true);
  assert.ok(r.dig);
});

test('Daily Dig: the 3rd dig of a list gives a rare-or-better free pack, using one of the day\'s packs', () => {
  let p = { ...kid(), coins: 0, digPacks: [{ rare: true }, { rare: false }] };
  const theme = themesOpen(T0)[0].id;
  for (let seed = 1; seed < 20; seed++) {
    const r = openDigPack(p, theme, T0, mulberry32(seed));
    assert.notEqual(r.result.rarity, 'common');
    assert.equal(r.profile.coins, 0, 'free');
    assert.equal(r.profile.digPacks.length, 1);
    assert.equal(packsLeftToday(r.profile, T0), DAILY_PACK_CAP - 1);
  }
  // At the daily cap it waits.
  p = { ...p, packs: { ...p.packs, day: null } };
  let q = { ...p, coins: 10000 };
  for (let i = 0; i < DAILY_PACK_CAP; i++) q = openPack(q, theme, T0, mulberry32(i)).profile;
  assert.throws(() => openDigPack(q, theme, T0));
});

test('Daily Dig: words still to dig come up first, so the dig can be finished', () => {
  let p = kid(['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10']);
  const rng = mulberry32(3);
  let now = T0;
  let recent = [];
  let answers = 0;
  while (!digProgress(p, now).claimed && answers < 60) {
    const { item } = pickPracticeWord(p, now, rng, recent);
    p = recordAnswer(p, item.id, 'correct', (now += 20e3)).profile;
    recent = [item.id, ...recent].slice(0, 3);
    answers++;
  }
  assert.ok(digProgress(p, now).claimed, `dig not done in ${answers} answers`);
  assert.ok(answers <= 30, `took ${answers} answers for 10 words`);
});

test('stars: 3 on the first day, then one a day, so a word can be mastered on its 3rd day', () => {
  let item = newItem('cat', T0);
  let now = T0;
  for (let i = 0; i < 8; i++) item = review(item, 'correct', (now += MIN));
  assert.equal(item.box, STAR_RULES.dailyFrom);
  for (let d = 1; d <= 2; d++) for (let i = 0; i < 3; i++) item = review(item, 'correct', T0 + d * DAY + i * MIN);
  assert.equal(item.box, MAX_BOX);
});

test('each try is kept for the grown-ups, with the misspelling', () => {
  let p = kid();
  p = recordAnswer(p, 'cat', 'wrong', T0, undefined, { typed: 'kat' }).profile;
  p = recordAnswer(p, 'cat', 'assisted', T0 + MIN, undefined, { typed: 'cat' }).profile;
  p = recordAnswer(p, 'cat', 'correct', T0 + 2 * MIN, undefined, { typed: 'cat' }).profile;
  assert.deepEqual(p.srs.cat.log, [
    { t: T0, r: 'w', typed: 'kat' },
    { t: T0 + MIN, r: 'a' },
    { t: T0 + 2 * MIN, r: 'c' },
  ]);
  for (let i = 0; i < LOG_MAX + 5; i++) p = recordAnswer(p, 'dog', 'wrong', T0 + i * MIN, undefined, { typed: `d${i}` }).profile;
  assert.equal(p.srs.dog.log.length, LOG_MAX);
  assert.equal(p.srs.dog.log.at(-1).typed, `d${LOG_MAX + 4}`);
});
