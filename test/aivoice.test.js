import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipUrl, clipSpecs, wordClip, sentenceClip, clipRequest, staleClipUrls, charCount, normalizeText, explainError, PAUSE } from '../src/aivoice.js';

test('clip keys are stable and differ by voice', () => {
  assert.equal(clipUrl('v1', wordClip(' because  ').id), clipUrl('v1', wordClip('because').id));
  assert.notEqual(clipUrl('v1', 'x'), clipUrl('v2', 'x'));
});

test('a word is read with spelling-test context; a sentence is one word-sentence-word clip', () => {
  const w = wordClip('because.');
  assert.equal(w.text, 'because.');
  assert.match(w.previous, /spelling/i);
  const s = sentenceClip('because', 'I stayed inside because it rained');
  assert.equal(s.text, `because. ${PAUSE} I stayed inside because it rained. ${PAUSE} because.`);
  const body = clipRequest(s);
  assert.equal(body.previous_text, s.previous);
  assert.ok(body.voice_settings.stability >= 0.7);
});

test('clipSpecs collects every clip once, across players', () => {
  const a = { words: [{ word: 'because', sentence: 'I stayed in because it rained.' }, { word: 'said', sentence: '' }] };
  const b = { words: [{ word: 'because', sentence: 'I stayed in because it rained.' }, { word: 'friend', sentence: '' }] };
  const specs = clipSpecs([a, b]);
  assert.equal(specs.length, 4);
  assert.equal(charCount([wordClip('ab')]), 3);
  assert.equal(normalizeText(null), '');
});

test('saved audio for deleted words and old clip styles is found for clean-up', () => {
  const keep = [wordClip('cat'), sentenceClip('cat', 'The cat sat.')];
  const saved = [clipUrl('v1', keep[0].id), clipUrl('v2', keep[1].id), clipUrl('v1', wordClip('becuase').id), clipUrl('v1', 'cat')];
  assert.deepEqual(staleClipUrls(saved, keep), [saved[2], saved[3]]);
});

test('API errors become plain-language messages', () => {
  assert.match(explainError(401), /key/);
  assert.match(explainError(401, 'missing_permissions: needs text_to_speech'), /permission/);
  assert.match(explainError(402), /used up/);
  assert.match(explainError(400, 'quota_exceeded'), /used up/);
  assert.match(explainError(0), /internet/);
});

test('a key without voices permission falls back to the standard voices', async () => {
  const { listVoicesOrDefaults, DEFAULT_VOICES } = await import('../src/aivoice.js');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission voices_read' } }), { status: 401 });
  try {
    const r = await listVoicesOrDefaults('k');
    assert.equal(r.limited, true);
    assert.deepEqual(r.voices, DEFAULT_VOICES);
    assert.match(r.reason, /missing_permissions/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('TTS errors keep ElevenLabs reason in the message', async () => {
  const { generateClip } = await import('../src/aivoice.js');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ detail: { status: 'invalid_api_key', message: 'Invalid API key' } }), { status: 401 });
  try {
    await assert.rejects(generateClip('k', 'v', 'hi'), (err) => /rejected/.test(err.message) && /Invalid API key/.test(err.message) && err.status === 401);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('each clip reports the first voice (in play order) that has it saved', async () => {
  const { clipVoices, missingClips, wordVoiceState } = await import('../src/aivoice.js');
  const w = wordClip('cat');
  const s = sentenceClip('cat', 'The cat sat.');
  const d = wordClip('dog');
  const saved = [clipUrl('sarah', w.id), clipUrl('brian', w.id), clipUrl('brian', s.id)];
  const by = clipVoices(saved, [w, s, d], ['sarah', 'brian']);
  assert.equal(by.get(w.id), 'sarah');
  assert.equal(by.get(s.id), 'brian');
  assert.equal(by.get(d.id), null);
  // A clip saved in any voice is not downloaded again, so changing the voice costs nothing.
  assert.deepEqual(missingClips(saved, [w, s, d], ['george', 'sarah', 'brian']), [d]);
  assert.deepEqual(missingClips(saved, [w, s, d], []), [w, s, d]);
  assert.deepEqual(wordVoiceState(by, [w, s]), { state: 'all', voiceId: 'sarah', mixed: true });
  assert.deepEqual(wordVoiceState(by, [d]), { state: 'none', voiceId: null, mixed: false });
  assert.equal(wordVoiceState(clipVoices(saved, [d, s], ['brian']), [d, s]).state, 'some');
});

test('nothing outside a grown-up tap downloads natural voice audio', async () => {
  const { readFileSync } = await import('node:fs');
  // prepareClips (the only thing that downloads clips) is called from the download buttons only.
  for (const f of ['app.js', 'wordlists-ui.js', 'vocab-ui.js', 'speech.js']) {
    assert.doesNotMatch(readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), /prepareClips|prepareAllClips/, f);
  }
});
