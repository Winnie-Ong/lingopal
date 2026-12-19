'use strict';
/* Lingo Pal: Spanish, Italian, German AI tutor. Vanilla JS, no dependencies.
   The AI key (free Gemini key, or OpenAI) is typed by the user and stays in this device's localStorage. */

const CHAT_MODEL = 'gpt-4o-mini';
const TTS_MODELS = ['gpt-4o-mini-tts', 'tts-1'];
const API = 'https://api.openai.com/v1';
const GEMINI_MODEL = 'gemini-flash-lite-latest';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_MODEL + ':generateContent';

const LANGS = {
  es: { name: 'Español', en: 'Spanish', flag: '🇪🇸', tutor: 'Mateo', avatar: '🧔', bcp: 'es-ES', cls: 'es' },
  it: { name: 'Italiano', en: 'Italian', flag: '🇮🇹', tutor: 'Luca', avatar: '👨‍🍳', bcp: 'it-IT', cls: 'it' },
  de: { name: 'Deutsch', en: 'German', flag: '🇩🇪', tutor: 'Felix', avatar: '🧑‍🎤', bcp: 'de-DE', cls: 'de' },
};
const VOICES = {
  warm: { label: '🎙️ Warm & deep', voice: 'onyx', dev: { pitch: 0.7, rate: 0.88 }, tone: 'Speak in a very deep, low, warm, slow, velvety and charming male voice, like a calm late-night radio host.' },
  smooth: { label: '😎 Smooth', voice: 'ash', dev: { pitch: 0.85, rate: 0.95 }, tone: 'Speak in a smooth, relaxed, confident, slightly husky male voice at a medium pace, like a friendly local you meet at a cafe.' },
  cheer: { label: '😄 Cheerful', voice: 'echo', dev: { pitch: 1.05, rate: 1.05 }, tone: 'Speak in a bright, energetic, upbeat, smiling young male voice with lively intonation and a slightly faster pace.' },
};
const TOPICS = ['🍝 Food', '✈️ Travel', '⚽ Football', '🎬 Films', '🎵 Music', '💼 Work', '🐶 Pets', '🏛️ History', '🚀 Space', '👋 Everyday chat'];
const FALLBACK_FACTS = {
  es: 'In Spain, lunch is the main meal of the day and usually happens around 2 pm.',
  it: 'In Italy, cappuccino is a morning drink. Ordering one after dinner marks you as a tourist ☕',
  de: 'All German nouns start with a capital letter, and each has a gender: der, die or das.',
};

/* ---------- state ---------- */
const DEF = { provider: 'gemini', gkey: '', engine: 'phone', pv: {}, key: '', level: 'Beginner', voice: 'warm', speak: true, lang: 'es', topic: {}, chats: {}, saved: [], facts: {}, streak: 0, lastDay: '' };
let S = Object.assign({}, DEF, safeParse(localStorage.getItem('lingopal')));
function safeParse(t) { try { return JSON.parse(t) || {}; } catch { return {}; } }
function save() { localStorage.setItem('lingopal', JSON.stringify(S)); }
const today = () => new Date().toISOString().slice(0, 10);
let tab = 'home';
let busy = false;

/* ---------- tiny DOM helper ---------- */
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
const $ = (s) => document.querySelector(s);
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3500);
}

/* ---------- OpenAI calls ---------- */
async function api(path, body) {
  if (!S.key) throw new Error('Add your OpenAI key in the Me tab first.');
  let r;
  try {
    r = await fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + S.key },
      body: JSON.stringify(body),
    });
  } catch { throw new Error('Could not reach OpenAI. Check your internet and that the key is correct.'); }
  if (!r.ok) {
    let m = ''; try { m = (await r.json()).error.message; } catch {}
    if (r.status === 401) throw new Error('The key was not accepted. Check it in the Me tab.');
    if (r.status === 429) throw new Error('Too many requests or no credit left on the key.');
    throw new Error(m || 'Request failed (' + r.status + ')');
  }
  return r;
}
const hasAI = () => (S.provider === 'gemini' ? !!S.gkey : !!S.key);
async function geminiJSON(messages, temp) {
  const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  const contents = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  let r;
  for (let tries = 0; tries < 2; tries++) {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 25000);
    try {
      r = await fetch(GEMINI_URL, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': S.gkey },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { temperature: temp, responseMimeType: 'application/json' } }),
      });
    } catch (e) {
      clearTimeout(to);
      if (tries === 0) continue;
      throw new Error(e && e.name === 'AbortError' ? 'Gemini is slow right now. Please try again.' : 'Could not reach Gemini. Check your internet connection.');
    }
    clearTimeout(to);
    if ((r.status === 503 || r.status === 500) && tries === 0) { await new Promise((z) => setTimeout(z, 1200)); continue; }
    break;
  }
  if (!r.ok) {
    let m = ''; try { m = (await r.json()).error.message; } catch {}
    if (r.status === 400 && /key/i.test(m)) throw new Error('The Gemini key was not accepted. Check it in the Me tab.');
    if (r.status === 429) throw new Error('Free limit reached for now. Wait a minute and try again.');
    if (r.status === 503) throw new Error('Gemini is busy right now. Try again in a moment.');
    throw new Error(m || 'Gemini request failed (' + r.status + ')');
  }
  const d = await r.json();
  try { return JSON.parse(d.candidates[0].content.parts.map((p) => p.text || '').join('')); } catch { throw new Error('The tutor sent an unreadable answer. Try again.'); }
}
async function askJSON(messages, temp = 0.8) {
  if (S.provider === 'gemini') {
    if (!S.gkey) throw new Error('Add your free Gemini key in the Me tab first.');
    return geminiJSON(messages, temp);
  }
  const r = await api('/chat/completions', { model: CHAT_MODEL, messages, temperature: temp, response_format: { type: 'json_object' } });
  const d = await r.json();
  try { return JSON.parse(d.choices[0].message.content); } catch { throw new Error('The tutor sent an unreadable answer. Try again.'); }
}

function systemPrompt(l) {
  const L = LANGS[l];
  const others = Object.keys(LANGS).filter((x) => x !== l).map((x) => LANGS[x].en).join(' and ');
  const topic = S.topic[l] ? 'Topic the learner wants to talk about: ' + S.topic[l] + '.' : 'Pick a friendly everyday topic, and follow the learner if they change it.';
  return `You are ${L.tutor}, a friendly, charming, warm male ${L.en} tutor chatting with a learner whose first language is English. Learner level: ${S.level}. ${topic}
Reply in ${L.en} at the learner's level: 1 to 3 short sentences, natural and fun, ending with a question that keeps the chat going. If the learner writes in English, answer in ${L.en} and gently nudge them to try ${L.en}.
Return ONLY a JSON object with these keys:
"reply": your ${L.en} message.
"translation": English translation of reply.
"correction": if the learner's last message had mistakes, a kind short English note with the corrected sentence, else "".
"tip": a pronunciation tip in English about ONE tricky word from reply: the word, an English-style respelling with the stressed syllable in CAPITALS, and how the sound differs from English or from ${others}. Else "".
"fun_fact": every second turn or so, one short fun fact about a word, the culture or the language (English), else "".
Never include anything outside the JSON.`;
}

async function tutorTurn(l, userText) {
  const hist = (S.chats[l] || []).slice(-16).map((m) => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.role === 'ai' ? JSON.stringify({ reply: m.reply }) : m.text }));
  const msgs = [{ role: 'system', content: systemPrompt(l) }, ...hist];
  msgs.push({ role: 'user', content: userText || `Start the conversation with a short friendly ${LANGS[l].en} greeting.` });
  return askJSON(msgs);
}

async function wordCard(l, word) {
  const L = LANGS[l];
  const others = Object.keys(LANGS).filter((x) => x !== l).map((x) => LANGS[x].en);
  return askJSON([
    { role: 'system', content: 'You are a precise, friendly language teacher. Return ONLY JSON.' },
    { role: 'user', content: `Explain the ${L.en} word or phrase "${word}" to an English speaker (level ${S.level}). JSON keys: "word" (with article if a noun), "meaning" (English), "kind" (part of speech and gender), "respell" (English-style respelling with stressed syllable in CAPITALS), "tip" (pronunciation tip, how it differs from English), "compare" (object with keys ${others.map((o) => '"' + o + '"').join(', ')} giving the equivalent word in each), "fun_fact" (short and true; say "probably" if etymology is uncertain), "example" (a ${L.en} sentence), "example_en" (its English translation).` },
  ], 0.4);
}

/* ---------- voice ---------- */
let audio = null, unlocked = false;
let voiceStatus = 'No voice played yet.';
function setVoiceStatus(t) { voiceStatus = t; const e = document.getElementById('vstat'); if (e) e.textContent = t; }
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAABErAAABAAgAZGF0YQAAAAA=';
function unlockAudio() {
  if (unlocked) return; unlocked = true;
  audio = new Audio(SILENT); audio.play().catch(() => {});
}
const NOT_MALE = /female|monica|m\u00f3nica|paulina|alice|anna|helena|elsa|carmela|federica|petra|vicki|marlene|samantha|sabina|laura|isabela|luciana|amelie/i;
const MALE = /jorge|diego|juan|carlos|enrique|miguel|pablo|luca|cosimo|martin|markus|yannick|thomas|daniel|reed|eddy|male/i;
function deviceVoices(l) {
  if (!('speechSynthesis' in window)) return [];
  return speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(l));
}
function chosenDeviceVoice(l) {
  const vs = deviceVoices(l);
  return vs.find((v) => v.name === S.pv[l]) || vs.find((v) => MALE.test(v.name) && !NOT_MALE.test(v.name)) || vs.find((v) => !NOT_MALE.test(v.name)) || vs[0] || null;
}
function speakDevice(text, l, announce) {
  if (!('speechSynthesis' in window)) { setVoiceStatus('⚠️ This phone browser has no built-in voices.'); toast('No phone voices available.'); return; }
  const st = VOICES[S.voice].dev, v = chosenDeviceVoice(l);
  const u = new SpeechSynthesisUtterance(text); u.lang = LANGS[l].bcp; u.rate = st.rate; u.pitch = st.pitch; if (v) u.voice = v;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
  setVoiceStatus('📱 Phone voice: ' + (v ? v.name : 'default') + ' · style ' + VOICES[S.voice].label.replace(/^\S+\s/, ''));
  if (announce) toast('📱 ' + (v ? v.name : 'Phone default voice'));
}
async function speak(text, l, announce) {
  const L = LANGS[l];
  stopSpeech();
  if (S.engine === 'phone' || !S.key) {
    if (S.engine !== 'phone') toast('Save your OpenAI key first, or switch to the phone voice.');
    return speakDevice(text, l, announce);
  }
  let lastErr = '';
  for (const model of TTS_MODELS) {
    try {
      const body = { model, voice: VOICES[S.voice].voice, input: text, response_format: 'mp3' };
      if (model.startsWith('gpt-4o')) body.instructions = `${VOICES[S.voice].tone} Use a natural native ${L.en} accent. Pronounce clearly for a learner.`;
      const r = await api('/audio/speech', body);
      const url = URL.createObjectURL(await r.blob());
      if (!audio) audio = new Audio();
      audio.src = url; await audio.play();
      setVoiceStatus('✅ OpenAI voice "' + VOICES[S.voice].voice + '" (' + model + ')');
      if (announce) toast('🎙️ OpenAI voice: ' + VOICES[S.voice].voice);
      return;
    } catch (e) { lastErr = e.message; if (/key|credit/i.test(e.message)) break; }
  }
  toast('OpenAI voice failed (' + lastErr + '). Using phone voice.');
  speakDevice(text, l, false);
  setVoiceStatus('⚠️ OpenAI voice failed: ' + lastErr + '. Using phone voice.');
}
function stopSpeech() { try { audio && audio.pause(); } catch {} if ('speechSynthesis' in window) speechSynthesis.cancel(); }

/* speech to text */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function toggleMic(btn, input) {
  unlockAudio();
  if (rec) { rec.stop(); return; }
  rec = new SR(); rec.lang = LANGS[S.lang].bcp; rec.interimResults = true;
  btn.classList.add('rec');
  rec.onresult = (e) => { input.value = [...e.results].map((r) => r[0].transcript).join(''); input.dispatchEvent(new Event('input')); };
  rec.onend = () => { btn.classList.remove('rec'); rec = null; if (input.value.trim()) $('#send').click(); };
  rec.onerror = () => { toast('Could not hear you. Check microphone permission.'); };
  rec.start();
}

/* ---------- views ---------- */
function render() {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  const v = $('#view'); v.replaceChildren();
  ({ home: viewHome, chat: viewChat, words: viewWords, me: viewMe })[tab](v);
}

function viewHome(v) {
  const sc = h('div', { class: 'scroll' });
  sc.append(h('h1', {}, 'Hola, ciao, hallo! 👋'), h('p', { class: 'mut' }, 'What shall we practise today?'));
  for (const [k, L] of Object.entries(LANGS)) {
    const n = (S.chats[k] || []).filter((m) => m.role === 'user').length;
    sc.append(h('button', { class: 'lcard ' + L.cls, onclick: () => { S.lang = k; save(); go('chat'); } },
      h('div', { class: 'flag' }, L.flag),
      h('div', {}, h('b', {}, L.name), h('small', {}, `Chat with ${L.tutor}` + (S.topic[k] ? ' · ' + S.topic[k] : '') + (n ? ` · ${n} messages` : '')))));
  }
  sc.append(h('div', { class: 'stats' },
    h('div', { class: 'pill' }, h('b', {}, '🔥 ' + S.streak), 'day streak'),
    h('div', { class: 'pill' }, h('b', {}, String(S.saved.length)), 'words saved')));
  const fact = h('div', { class: 'box' }, h('h4', {}, 'Fun fact of the day · ' + LANGS[S.lang].en), FALLBACK_FACTS[S.lang]);
  sc.append(fact);
  if (!hasAI()) sc.append(h('div', { class: 'box' }, h('h4', {}, 'One step to start'), 'Add your free Gemini key in the Me tab so the tutor can talk to you.'));
  else loadFact(fact);
  v.append(sc);
}
async function loadFact(box) {
  const l = S.lang, f = S.facts[l];
  if (f && f.day === today()) { box.lastChild.textContent = f.text; return; }
  try {
    const d = await askJSON([{ role: 'user', content: `Give one short, true, surprising fun fact about the ${LANGS[l].en} language or culture for a learner. Return JSON: {"fact": "..."} in English, max 30 words.` }], 1);
    if (d.fact) { S.facts[l] = { day: today(), text: d.fact }; save(); box.lastChild.textContent = d.fact; }
  } catch {}
}

function viewChat(v) {
  const l = S.lang, L = LANGS[l];
  const head = h('div', { class: 'head' },
    h('div', { class: 'av' }, L.avatar),
    h('div', { class: 't' }, h('b', {}, L.tutor), h('small', {}, L.en + ' tutor · ' + (S.topic[l] || 'free chat'))),
    h('button', { onclick: topicSheet }, 'Topic'));
  const langs = h('div', { class: 'langs' }, Object.entries(LANGS).map(([k, x]) =>
    h('button', { class: k === l ? 'on' : '', onclick: () => { S.lang = k; save(); render(); } }, x.flag + ' ' + x.en)));
  const chat = h('div', { id: 'chat' });
  const ta = h('textarea', { rows: 1, placeholder: 'Type in ' + L.en + ' or English…', enterkeyhint: 'send' });
  const send = h('button', { class: 'rnd send', id: 'send', 'aria-label': 'Send' }, '➤');
  const bar = h('div', { class: 'bar' }, ta);
  let mic = null;
  if (SR) { mic = h('button', { class: 'rnd', 'aria-label': 'Speak', onclick: () => toggleMic(mic, ta) }, '🎤'); bar.append(mic); }
  bar.append(send);
  v.append(head, langs, chat, bar);

  (S.chats[l] || []).forEach((m) => chat.append(...bubble(m, l)));
  chat.scrollTop = chat.scrollHeight;
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 110) + 'px'; });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send.click(); } });
  send.addEventListener('click', () => {
    const t = ta.value.trim(); if (!t || busy) return;
    ta.value = ''; ta.style.height = 'auto'; unlockAudio(); doTurn(l, t, chat);
  });
  if (!(S.chats[l] || []).length) {
    if (hasAI()) doTurn(l, '', chat);
    else chat.append(h('div', { class: 'empty' }, `${L.tutor} is ready to chat. Add your free Gemini key in the Me tab to begin.`));
  }
}

function bubble(m, l) {
  if (m.role === 'user') return [h('div', { class: 'b me' }, m.text)];
  const out = [];
  const body = h('div', { class: 'b ai' });
  m.reply.split(/(\s+)/).forEach((tok) => {
    const clean = tok.replace(/[.,;:!?¡¿"()«»]/g, '');
    if (/^\s*$/.test(tok) || !clean) body.append(tok);
    else body.append(h('span', { class: 'w', onclick: () => wordSheet(l, clean) }, tok));
  });
  if (m.translation) body.append(h('span', { class: 'tr' }, m.translation));
  body.append(h('button', { class: 'spk', onclick: () => { unlockAudio(); speak(m.reply, l); } }, '🔊 Listen'));
  out.push(body);
  if (m.correction) out.push(h('div', { class: 'note fix' }, '✏️ ', m.correction));
  if (m.tip) out.push(h('div', { class: 'note tip' }, '🗣️ ', m.tip));
  if (m.fun_fact) out.push(h('div', { class: 'note fact' }, '💡 ', m.fun_fact));
  return out;
}

async function doTurn(l, text, chat) {
  busy = true;
  const list = (S.chats[l] = S.chats[l] || []);
  if (text) {
    list.push({ role: 'user', text });
    chat.append(...bubble({ role: 'user', text }, l));
    if (S.lastDay !== today()) {
      const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
      S.streak = S.lastDay === y ? S.streak + 1 : 1; S.lastDay = today();
    }
  }
  const typing = h('div', { class: 'typing' }, LANGS[l].tutor + ' is typing…');
  chat.append(typing); chat.scrollTop = chat.scrollHeight;
  try {
    const d = await tutorTurn(l, text);
    const m = { role: 'ai', reply: String(d.reply || ''), translation: String(d.translation || ''), correction: String(d.correction || ''), tip: String(d.tip || ''), fun_fact: String(d.fun_fact || '') };
    if (!m.reply) throw new Error('Empty answer. Try again.');
    list.push(m); S.chats[l] = list.slice(-60); save();
    typing.remove(); chat.append(...bubble(m, l));
    if (S.speak) speak(m.reply, l);
  } catch (e) { typing.remove(); toast(e.message); save(); }
  busy = false; chat.scrollTop = chat.scrollHeight;
}

function viewWords(v) {
  const sc = h('div', { class: 'scroll' }, h('h1', {}, 'Saved words'), h('p', { class: 'mut' }, 'Tap a word in the chat to add it here.'));
  if (!S.saved.length) sc.append(h('div', { class: 'empty' }, 'No words yet. Chat with your tutor and tap any word.'));
  S.saved.forEach((w, i) => sc.append(h('div', { class: 'wrow' },
    h('div', {}, LANGS[w.lang].flag),
    h('button', { class: 'x', onclick: () => showCard(w.lang, w.card) }, h('b', {}, w.card.word), h('small', {}, w.card.meaning)),
    h('button', { 'aria-label': 'Listen', onclick: () => { unlockAudio(); speak(w.card.word, w.lang); } }, '🔊'),
    h('button', { 'aria-label': 'Remove', onclick: () => { S.saved.splice(i, 1); save(); render(); } }, '🗑️'))));
  v.append(sc);
}

function viewMe(v) {
  const sc = h('div', { class: 'scroll' }, h('h1', {}, 'Me'));
  const gkey = h('input', { class: 'f', type: 'password', placeholder: 'AIza…', autocomplete: 'off', value: S.gkey });
  const key = h('input', { class: 'f', type: 'password', placeholder: 'sk-…', autocomplete: 'off', value: S.key });
  sc.append(h('div', { class: 'chips' },
    h('button', { class: 'chip' + (S.provider === 'gemini' ? ' on' : ''), onclick: () => { S.provider = 'gemini'; save(); render(); } }, '✨ Gemini (free)'),
    h('button', { class: 'chip' + (S.provider === 'openai' ? ' on' : ''), onclick: () => { S.provider = 'openai'; save(); render(); } }, 'OpenAI (paid)')));
  if (S.provider === 'gemini') {
    sc.append(h('div', { class: 'box' }, h('h4', {}, 'Free Gemini key'),
      'Free, no card. Open aistudio.google.com/apikey, sign in with Google, tap Create API key, copy it and paste it here. It stays only on this phone and goes only to Google.', gkey,
      h('button', { class: 'btn', onclick: () => { S.gkey = gkey.value.trim(); save(); toast(S.gkey ? 'Key saved ✓' : 'Key removed'); } }, 'Save key')));
  } else {
    sc.append(h('div', { class: 'box' }, h('h4', {}, 'OpenAI key'),
      'Stored only on this phone and sent only to OpenAI. Create one at platform.openai.com/api-keys. It needs paid credit.', key,
      h('button', { class: 'btn', onclick: () => { S.key = key.value.trim(); save(); toast(S.key ? 'Key saved ✓' : 'Key removed'); } }, 'Save key')));
  }
  const SAMPLE = { es: 'Hola, soy Mateo. ¿Qué tal? Vamos a practicar.', it: 'Ciao, sono Luca. Come stai? Pratichiamo insieme.', de: 'Hallo, ich bin Felix. Wie geht es dir? Üben wir zusammen.' };
  sc.append(h('h2', {}, 'Tutor voice'),
    h('div', { class: 'chips' },
      h('button', { class: 'chip' + (S.engine === 'phone' ? ' on' : ''), onclick: () => { S.engine = 'phone'; save(); render(); } }, '📱 Phone voice (free)'),
      h('button', { class: 'chip' + (S.engine === 'openai' ? ' on' : ''), onclick: () => { S.engine = 'openai'; save(); render(); } }, '🎙️ OpenAI voice (needs credit)')),
    h('p', { class: 'mut', style: 'margin-top:10px' }, 'Style (tap to preview):'),
    h('div', { class: 'chips' }, Object.entries(VOICES).map(([k, x]) => h('button', { class: 'chip' + (S.voice === k ? ' on' : ''), onclick: () => { S.voice = k; save(); render(); unlockAudio(); speak(SAMPLE.es, 'es', true); } }, x.label))),
    h('div', { class: 'chips' }, h('button', { class: 'chip' + (S.speak ? ' on' : ''), onclick: () => { S.speak = !S.speak; save(); render(); } }, S.speak ? '🔊 Auto-speak replies: on' : '🔇 Auto-speak replies: off')));
  if (S.engine === 'phone') {
    sc.append(h('p', { class: 'mut', style: 'margin-top:12px' }, 'Pick the voice you like best for each language. The app picks a male-sounding one by default.'));
    for (const [k, L] of Object.entries(LANGS)) {
      const vs = deviceVoices(k), cur = chosenDeviceVoice(k);
      const sel = h('select', { class: 'f', 'aria-label': L.en + ' voice', onchange: () => { S.pv[k] = sel.value; save(); unlockAudio(); speak(SAMPLE[k], k, true); } },
        vs.length ? vs.map((v) => h('option', { value: v.name, selected: cur && cur.name === v.name }, v.name + ' (' + v.lang + ')')) : [h('option', {}, 'No ' + L.en + ' voices found on this phone')]);
      sc.append(h('div', { class: 'box' }, h('h4', {}, L.flag + ' ' + L.en + ' · ' + L.tutor), sel,
        h('button', { class: 'btn alt', onclick: () => { unlockAudio(); speak(SAMPLE[k], k, true); } }, '▶ Preview')));
    }
  }
  sc.append(h('p', { id: 'vstat', class: 'box', style: 'margin-top:8px' }, voiceStatus), h('p', { class: 'mut' }, 'App version 6.'));
  sc.append(h('h2', {}, 'Your level'),
    h('div', { class: 'chips' }, ['Beginner', 'Intermediate', 'Confident'].map((x) => h('button', { class: 'chip' + (S.level === x ? ' on' : ''), onclick: () => { S.level = x; save(); render(); } }, x))));
  sc.append(h('div', { class: 'box' }, h('h4', {}, 'Add to your home screen'),
    'iPhone: Share, then Add to Home Screen. Android: menu, then Install app. It then opens full screen.'),
    h('button', { class: 'btn alt', onclick: () => { if (confirm('Delete chats, saved words and settings from this phone?')) { localStorage.removeItem('lingopal'); location.reload(); } } }, 'Reset everything'));
  v.append(sc);
}

/* ---------- sheets ---------- */
function openSheet(...kids) {
  const b = $('#sheet-body'); b.replaceChildren(...kids); $('#sheet').hidden = false;
}
function closeSheet() { $('#sheet').hidden = true; }
$('#sheet-bg').addEventListener('click', closeSheet);

function topicSheet() {
  const l = S.lang;
  const custom = h('input', { class: 'f', placeholder: 'Or type your own, e.g. my trip to Rome', maxlength: 80 });
  const pick = (t) => { S.topic[l] = t; S.chats[l] = []; save(); closeSheet(); render(); };
  openSheet(h('h1', {}, "Let's talk about…"), h('p', { class: 'mut' }, 'This starts a fresh chat on your topic.'),
    h('div', { class: 'chips' }, TOPICS.map((t) => h('button', { class: 'chip', onclick: () => pick(t.replace(/^\S+\s/, '')) }, t))),
    custom, h('button', { class: 'btn', onclick: () => custom.value.trim() && pick(custom.value.trim()) }, 'Start'));
}

async function wordSheet(l, word) {
  openSheet(h('div', { class: 'empty' }, 'Looking up "' + word + '"…'));
  try { showCard(l, await wordCard(l, word)); } catch (e) { closeSheet(); toast(e.message); }
}
function showCard(l, c) {
  const exists = S.saved.some((w) => w.lang === l && w.card.word === c.word);
  const cmp = c.compare && typeof c.compare === 'object' ? Object.entries(c.compare).map(([k, x]) => `${k}: ${x}`).join('  ·  ') : '';
  const sec = (t, x) => (x ? h('div', { class: 'box' }, h('h4', {}, t), String(x)) : null);
  openSheet(
    h('div', { class: 'big' }, String(c.word || '')),
    h('div', { class: 'say' }, '🔊 ' + String(c.respell || '')),
    h('div', { class: 'chips', style: 'justify-content:center' },
      h('button', { class: 'chip', onclick: () => { unlockAudio(); speak(String(c.word), l); } }, '🔊 Listen'),
      h('button', { class: 'chip', onclick: () => { if (!exists) { S.saved.unshift({ lang: l, card: c }); save(); toast('Saved ⭐'); } closeSheet(); render(); } }, exists ? '⭐ Saved' : '⭐ Save word')),
    sec('Meaning', c.meaning + (c.kind ? ' (' + c.kind + ')' : '')), sec('Compare', cmp), sec('Pronunciation tip', c.tip),
    sec('Fun fact', c.fun_fact), sec('Example', c.example + (c.example_en ? '\n' + c.example_en : '')),
    h('button', { class: 'btn alt', onclick: closeSheet }, 'Close'));
}

/* ---------- boot ---------- */
function go(t) { tab = t; render(); }
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => { closeSheet(); stopSpeech(); go(b.dataset.tab); }));
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { if (tab === 'me') render(); };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
render();
