import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProfile, addWords, recordAnswer, pickPracticeWord, LOG_MAX } from '../src/profile.js';
import { digProgress, DIG_REWARDS, DIG_STREAK } from '../src/dailydig.js';
import { openDigPack, openPack, DAILY_PACK_CAP, packsLeftToday } from '../src/economy.js';
import { review, newItem, MAX_BOX, STAR_RULES } from '../src/srs.js';
import { themesOpen } from '../src/content.js';
import { mulberry32 } from '../src/rng.js';
import { farmTrait } from '../src/farm-content.js';

// A job that some missing rare/epic friend in an open theme has.
function digAttr(p) {
  const items = themesOpen(T0).flatMap((t) => t.items).filter((i) => i.rarity === 'epic' && !p.collection[i.id]);
  return farmTrait(items[0].id).job;
}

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

test('test day: no star limit the day before the test and on test day (Friday unless set)', async () => {
  const { noStarLimit, testTomorrow } = await import('../src/profile.js');
  const p = kid();
  const thu = new Date(2026, 11, 3, 15).getTime(); // Thursday
  assert.equal(noStarLimit(p, thu), true);
  assert.equal(testTomorrow(p, thu), true);
  assert.equal(noStarLimit(p, thu + DAY), true, 'test day itself');
  assert.equal(noStarLimit(p, thu - DAY), false);
  assert.equal(noStarLimit({ ...p, testDay: null }, thu), false, 'no test');
  assert.equal(noStarLimit({ ...p, testDay: 3 }, thu - DAY - DAY), true, 'test on Wednesday: Tuesday is open');
  // A new word goes all the way to 5 stars on the day before the test.
  let q = p;
  for (let i = 0; i < 5; i++) q = recordAnswer(q, 'cat', 'correct', thu + i * MIN).profile;
  assert.equal(q.srs.cat.box, MAX_BOX);
  let r = { ...p, testDay: null };
  for (let i = 0; i < 5; i++) r = recordAnswer(r, 'cat', 'correct', thu + i * MIN).profile;
  assert.equal(r.srs.cat.box, STAR_RULES.dailyFrom);
});

test('grown-ups set stars: one word or the whole week; 5 pays mastery once', async () => {
  const { setWordStars } = await import('../src/profile.js');
  let p = kid();
  p = setWordStars(p, ['cat'], 3, T0);
  assert.equal(p.srs.cat.box, 3);
  assert.equal(p.masteredWords || 0, 0);
  p = setWordStars(p, ['cat', 'dog', 'sun'], 5, T0);
  assert.equal(p.masteredWords, 3);
  p = setWordStars(p, ['cat'], 0, T0);
  p = setWordStars(p, ['cat'], 5, T0);
  assert.equal(p.masteredWords, 3, 'not paid twice');
  assert.equal(p.srs.cat.log.at(-1).r, 's');
});

test('Dig rewards are never just a common: rare-or-better, epic from the 3rd, or a free wish', async () => {
  const { digWish, digWishPool } = await import('../src/economy.js');
  const theme = themesOpen(T0)[0].id;
  const p = { ...kid(), coins: 0, digPacks: [{ tier: 'epic' }, { tier: 'rare' }] };
  for (let seed = 1; seed < 10; seed++) assert.equal(openDigPack(p, theme, T0, mulberry32(seed)).result.rarity, 'epic');
  const attr = { kind: 'job', value: digAttr(p) };
  const pool = digWishPool(p, attr, T0);
  assert.ok(pool.length && pool.every((i) => i.rarity === 'epic' || i.rarity === 'rare'));
  const w = digWish(p, attr, T0, mulberry32(2));
  assert.ok(w.result.wish && !p.collection[w.result.item.id]);
  assert.equal(w.profile.digPacks.length, 1);
  assert.equal(packsLeftToday(w.profile, T0), DAILY_PACK_CAP - 1);
});

test('practice: a word missed today comes up much more than words already right today', () => {
  let p = kid(['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
  let now = T0;
  for (const id of ['a1', 'a2', 'a3', 'a4', 'a5']) for (let k = 0; k < 2; k++) p = recordAnswer(p, id, 'correct', (now += MIN)).profile;
  p = recordAnswer(p, 'a6', 'wrong', (now += MIN)).profile;
  const rng = mulberry32(9);
  let a6 = 0;
  for (let i = 0; i < 200; i++) if (pickPracticeWord(p, now + 5 * MIN, rng, []).item.id === 'a6') a6++;
  assert.ok(a6 > 180, `a6 picked ${a6}/200`);
});
