// Natural voice (ElevenLabs) downloads on the grown-ups screen. Nothing is ever
// fetched on its own: picking a voice, adding words or opening this screen
// only shows what's saved. Audio is fetched when a grown-up taps a Download
// button, after a confirm that says how many clips and roughly how many
// ElevenLabs characters it will use. Each word shows which voice it has and
// can be previewed from what's saved.
import { savedClipUrls, clipVoices, missingClips, wordVoiceState, prepareClips, deleteClips, charCount, clipsForWord, clipsForVocab, clipSpecs, DEFAULT_VOICES } from './aivoice.js';

/**
 * ctx: { app, esc, data(), save(), applySpeech(), getKey(), listedVoices() -> [{id,name}],
 *        weekWords(kid) -> words, vocabWords(kid) -> words, onDone() }
 */
export function createVoiceUi(ctx) {
  const { app, esc } = ctx;
  let job = null; // { scope, done, total, stop }

  const ai = () => ctx.data().settings.ai;
  const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

  /** Every voice that may have saved audio, in the order the game plays them. */
  function voiceIds() {
    const a = ai();
    return [...new Set([a.voiceId, ...(a.madeVoices || []).map((v) => v.id), ...(a.listVoices || []).map((v) => v.id)].filter(Boolean))];
  }

  function voiceName(id) {
    const a = ai();
    const all = [...(a.madeVoices || []), ...(a.listVoices || []), ...ctx.listedVoices(), ...DEFAULT_VOICES];
    return all.find((v) => v.id === id)?.name || (id === a.voiceId && a.voiceName) || 'AI voice';
  }

  /** The voice new downloads use, when this device can make audio. */
  function maker() {
    const a = ai();
    const key = ctx.getKey();
    return key && a.voiceId ? { key, voiceId: a.voiceId, name: voiceName(a.voiceId) } : null;
  }

  function recordVoice(id) {
    const a = ai();
    a.madeVoices = [{ id, name: voiceName(id) }, ...(a.madeVoices || []).filter((v) => v.id !== id)];
    ctx.save();
    ctx.applySpeech();
  }

  // ---------- what a scope covers ----------
  // spelling:<kid> · week:<kid> · vocab:<kid> · word:<kid>:<id> · vword:<kid>:<id> · specs:<label> (set by others)
  const extra = new Map();
  function resolve(scope) {
    if (extra.has(scope)) return extra.get(scope);
    const [kind, kidId, id] = scope.split(':');
    const kid = ctx.data().profiles[kidId];
    if (!kid) return null;
    if (kind === 'spelling') return { label: `all of ${kid.name}'s spelling words`, words: kid.words.length, specs: clipSpecs([kid]) };
    if (kind === 'week') {
      const ws = ctx.weekWords(kid);
      return { label: `${kid.name}'s words this week`, words: ws.length, specs: clipSpecs([{ words: ws }]) };
    }
    if (kind === 'vocab') {
      const ws = ctx.vocabWords(kid);
      const m = new Map();
      for (const w of ws) for (const c of clipsForVocab(w)) m.set(c.id, c);
      return { label: `${kid.name}'s Word Match words`, words: ws.length, specs: [...m.values()] };
    }
    if (kind === 'word') {
      const w = kid.words.find((x) => x.id === id);
      return w && { label: `“${w.word}”`, words: 1, specs: clipsForWord(w) };
    }
    if (kind === 'vword') {
      const w = ctx.vocabWords(kid).find((x) => x.id === id);
      return w && { label: `“${w.word}”`, words: 1, specs: clipsForVocab(w) };
    }
    return null;
  }

  /** Let another card (word lists) use a download button for its own clips. */
  function defineScope(scope, value) {
    extra.set(scope, value);
  }

  // ---------- html (filled in by refresh) ----------
  function bulkHtml(scope) {
    return `<div class="nv-bulk small" data-scope="${esc(scope)}">🎙️ Checking natural voice…</div>`;
  }

  function wordTagHtml(scope) {
    return `<span class="nv-word small" data-scope="${esc(scope)}"></span>`;
  }

  function jobHtml() {
    return `⏳ Downloading natural voice… ${job.done} of ${plural(job.total, 'clip')} <button class="ghost" data-action="nv-stop">Stop</button>`;
  }

  function fillBulk(el, saved) {
    const r = resolve(el.dataset.scope);
    if (!r) return (el.innerHTML = '');
    if (job?.scope === el.dataset.scope) return (el.innerHTML = jobHtml());
    if (!r.specs.length) return (el.innerHTML = '');
    const ids = voiceIds();
    const missing = missingClips(saved, r.specs, ids);
    const have = r.specs.length - missing.length;
    const by = clipVoices(saved, r.specs, ids);
    const names = [...new Set(r.specs.map((c) => by.get(c.id)).filter(Boolean))].map(voiceName);
    const m = maker();
    const head = `🎙️ Natural voice: ${have} of ${plural(r.specs.length, 'clip')} saved${names.length ? ` (${names.map(esc).join(', ')})` : ''}.`;
    if (!missing.length) return (el.innerHTML = `${head} ✓ All set.`);
    el.innerHTML = `${head} ${
      m
        ? `<button class="secondary" data-action="nv-download" data-scope="${esc(el.dataset.scope)}" ${job ? 'disabled' : ''}>⬇ Download ${plural(missing.length, 'missing clip')} (${esc(m.name)}, about ${charCount(missing).toLocaleString()} characters)</button>`
        : '<span class="muted">The rest use the built-in voice. Add an ElevenLabs key above to download them.</span>'
    }`;
  }

  function fillWord(el, saved) {
    const r = resolve(el.dataset.scope);
    if (!r || !r.specs.length || (!maker() && !voiceIds().length)) return (el.innerHTML = '');
    const by = clipVoices(saved, r.specs, voiceIds());
    const st = wordVoiceState(by, r.specs);
    const m = maker();
    const busy = job ? 'disabled' : '';
    const sc = esc(el.dataset.scope);
    if (st.state === 'none') {
      el.innerHTML = `<span class="muted">built-in voice</span>${m ? ` <button class="ghost nv-mini" data-action="nv-download" data-scope="${sc}" data-quick="1" ${busy} title="Download natural voice (${esc(m.name)}, about ${charCount(r.specs)} characters)">⬇ ${charCount(r.specs)} ch</button>` : ''}`;
      return;
    }
    const name = st.mixed ? 'mixed voices' : voiceName(st.voiceId);
    const part = st.state === 'some' ? ` <span class="muted">(${r.specs.length - [...by.values()].filter(Boolean).length} of ${r.specs.length} missing)</span>` : '';
    const redo = m && (st.voiceId !== m.voiceId || st.mixed) ? ` <button class="ghost nv-mini" data-action="nv-redo" data-scope="${sc}" ${busy} title="Download again in ${esc(m.name)}">↻ ${esc(m.name)}</button>` : '';
    const fill = m && st.state === 'some' && !redo ? ` <button class="ghost nv-mini" data-action="nv-download" data-scope="${sc}" data-quick="1" ${busy}>⬇</button>` : '';
    el.innerHTML = `<span class="nv-has">🎙️ ${esc(name)}</span>${part}${fill}${redo}`;
  }

  let refreshing = null;
  /** Fill every download line and word tag on the screen from what's saved. */
  async function refresh() {
    if (!app.querySelector('.nv-bulk, .nv-word')) return;
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const saved = await savedClipUrls().catch(() => []);
      app.querySelectorAll('.nv-bulk').forEach((el) => fillBulk(el, saved));
      app.querySelectorAll('.nv-word').forEach((el) => fillWord(el, saved));
    })().finally(() => (refreshing = null));
    return refreshing;
  }

  async function run(scope, specs, voice) {
    job = { scope, done: 0, total: specs.length, stop: false };
    await refresh();
    const res = await prepareClips(voice.key, voice.voiceId, specs, (done) => {
      job.done = done;
      app.querySelectorAll(`.nv-bulk[data-scope="${CSS.escape(scope)}"]`).forEach((el) => (el.innerHTML = jobHtml()));
    }, () => job.stop);
    job = null;
    if (res.made) recordVoice(voice.voiceId);
    await refresh();
    const note = res.error || (res.stopped ? `Stopped after ${plural(res.made, 'clip')}.` : '');
    if (note) app.querySelectorAll(`[data-scope="${CSS.escape(scope)}"]:is(.nv-bulk, .nv-word)`).forEach((el) => el.insertAdjacentHTML('beforeend', ` <span class="warn">${esc(note)}</span>`));
    ctx.onDone?.(res);
    return res;
  }

  const actions = {
    'nv-download': async (d) => {
      const r = resolve(d.scope);
      const m = maker();
      if (!r || !m || job) return;
      const saved = await savedClipUrls().catch(() => []);
      const missing = missingClips(saved, r.specs, voiceIds());
      if (!missing.length) return refresh();
      const chars = charCount(missing);
      if (!d.quick && !confirm(`Download natural voice for ${r.label}?\n\n${plural(missing.length, 'clip')} for ${plural(r.words, 'word')}, in the voice ${m.name}. This uses about ${chars.toLocaleString()} ElevenLabs characters.\n\nWords that already have a natural voice are skipped.`)) return;
      run(d.scope, missing, m);
    },
    'nv-redo': async (d) => {
      const r = resolve(d.scope);
      const m = maker();
      if (!r || !m || job) return;
      if (!confirm(`Download ${r.label} again in the voice ${m.name}? This uses about ${charCount(r.specs).toLocaleString()} ElevenLabs characters.`)) return;
      // Drop this voice's copy (if any) so it's made fresh; other voices' copies stay as a fallback until it's done.
      await deleteClips(m.voiceId, r.specs);
      run(d.scope, r.specs, m);
    },
    'nv-stop': () => {
      if (job) job.stop = true;
    },
  };

  return { bulkHtml, wordTagHtml, refresh, actions, voiceIds, voiceName, defineScope, recordVoice, missing: async (specs) => missingClips(await savedClipUrls().catch(() => []), specs, voiceIds()), busy: () => Boolean(job), run, maker };
}
