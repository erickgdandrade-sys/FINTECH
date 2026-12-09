// Gera os efeitos sonoros do app por síntese (sons originais, sem licença de terceiros).
// Uso: node scripts/make-sfx.mjs  → public/sfx/*.wav e android/app/src/main/res/raw/*.wav
import { mkdirSync, writeFileSync } from "node:fs";

const SR = 22050;
const note = (n) => 440 * 2 ** ((n - 69) / 12); // MIDI → Hz
const N = { C4: 60, D4: 62, E4: 64, F4: 65, G4: 67, A4: 69, B4: 71, C5: 72, D5: 74, E5: 76, F5: 77, G5: 79, A5: 81, B5: 83, C6: 84, E6: 88, G6: 91, A3: 57, C3: 48, F3: 53, G3: 55, E3: 52, A2: 45 };

function buf(sec) {
  return new Float32Array(Math.ceil(sec * SR));
}
function wave(type, ph) {
  const x = ph % 1;
  switch (type) {
    case "sine": return Math.sin(2 * Math.PI * x);
    case "tri": return 4 * Math.abs(x - 0.5) - 1;
    case "square": return x < 0.5 ? 0.8 : -0.8;
    case "saw": return 2 * x - 1;
  }
}
/** toca um tom com envelope ADSR simples */
function tone(out, { t = 0, dur = 0.2, f = 440, f2, type = "sine", vol = 0.3, a = 0.005, d = 0.08, s = 0.6, r = 0.15, vib = 0, detune = 0 }) {
  const start = Math.floor(t * SR);
  const len = Math.floor((dur + r) * SR);
  let ph = 0, ph2 = 0;
  for (let i = 0; i < len && start + i < out.length; i++) {
    const tt = i / SR;
    const fr = (f2 ? f + (f2 - f) * Math.min(1, tt / dur) : f) * (1 + vib * Math.sin(2 * Math.PI * 5.5 * tt) * Math.min(1, tt / 0.3));
    ph += fr / SR;
    ph2 += (fr * (1 + detune)) / SR;
    let env;
    if (tt < a) env = tt / a;
    else if (tt < a + d) env = 1 - (1 - s) * ((tt - a) / d);
    else if (tt < dur) env = s;
    else env = s * Math.max(0, 1 - (tt - dur) / r);
    let v = wave(type, ph);
    if (detune) v = (v + wave(type, ph2)) * 0.5;
    out[start + i] += v * env * vol;
  }
}
/** sino FM (lembrete) */
function bell(out, { t = 0, f = 880, vol = 0.3, decay = 0.9 }) {
  const start = Math.floor(t * SR);
  const len = Math.floor(decay * 2.2 * SR);
  for (let i = 0; i < len && start + i < out.length; i++) {
    const tt = i / SR;
    const mod = Math.sin(2 * Math.PI * f * 3.5 * tt) * 2.2 * Math.exp(-tt * 6);
    out[start + i] += Math.sin(2 * Math.PI * f * tt + mod) * Math.exp(-tt / decay * 2.5) * vol;
  }
}
/** ruído filtrado (whoosh, batidas) */
function noise(out, { t = 0, dur = 0.2, vol = 0.2, from = 0.05, to = 0.4, curve = "up" }) {
  const start = Math.floor(t * SR);
  const len = Math.floor(dur * SR);
  let y = 0;
  for (let i = 0; i < len && start + i < out.length; i++) {
    const p = i / len;
    const k = from + (to - from) * p; // coef. do passa-baixa
    y += k * (Math.random() * 2 - 1 - y);
    const env = curve === "up" ? Math.sin(Math.PI * p) : Math.exp(-p * 8);
    out[start + i] += y * env * vol;
  }
}
function kick(out, t, vol = 0.6) {
  tone(out, { t, dur: 0.12, f: 140, f2: 45, type: "sine", vol, a: 0.001, d: 0.1, s: 0.3, r: 0.08 });
  noise(out, { t, dur: 0.05, vol: 0.25, from: 0.6, to: 0.2, curve: "down" });
}
function snare(out, t, vol = 0.35) {
  noise(out, { t, dur: 0.16, vol, from: 0.9, to: 0.5, curve: "down" });
  tone(out, { t, dur: 0.05, f: 220, f2: 160, type: "tri", vol: vol * 0.6, a: 0.001, d: 0.04, s: 0.2, r: 0.05 });
}
function chord(out, notes, opts) {
  notes.forEach((n) => tone(out, { ...opts, f: note(n), vol: (opts.vol ?? 0.2) / Math.sqrt(notes.length) }));
}
function echo(out, delay = 0.18, fb = 0.35) {
  const dl = Math.floor(delay * SR);
  for (let i = dl; i < out.length; i++) out[i] += out[i - dl] * fb;
}
function lowpass(out, k = 0.35) {
  let y = 0;
  for (let i = 0; i < out.length; i++) out[i] = y += k * (out[i] - y);
}
function finish(out, peak = 0.85) {
  let m = 0;
  for (const v of out) m = Math.max(m, Math.abs(v));
  const g = m ? peak / m : 1;
  const fade = Math.floor(0.01 * SR);
  for (let i = 0; i < out.length; i++) {
    out[i] *= g;
    if (i > out.length - fade) out[i] *= (out.length - i) / fade;
    if (i < 66) out[i] *= i / 66; // ~3 ms de fade-in (evita clique)
  }
  return out;
}
function wav(samples) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => b.writeInt16LE(Math.max(-1, Math.min(1, v)) * 32767, 44 + i * 2));
  return b;
}

const S = {};

// toque em botão
S.tap = (() => { const o = buf(0.08); tone(o, { dur: 0.02, f: 1800, f2: 1100, type: "tri", vol: 0.5, a: 0.001, d: 0.02, s: 0.2, r: 0.03 }); noise(o, { dur: 0.02, vol: 0.15, from: 0.8, to: 0.4, curve: "down" }); return finish(o, 0.5); })();

// abrir aba (whoosh)
S.open = (() => { const o = buf(0.25); noise(o, { dur: 0.22, vol: 0.5, from: 0.03, to: 0.35 }); tone(o, { dur: 0.15, f: 300, f2: 700, type: "sine", vol: 0.08, r: 0.05 }); return finish(o, 0.45); })();

// nova missão: batida + acorde menor + arpejo sintetizado com eco
S.new = (() => {
  const o = buf(1.9);
  kick(o, 0); kick(o, 0.24);
  chord(o, [N.A3, N.C4, N.E4], { t: 0, dur: 0.12, type: "saw", vol: 0.35, detune: 0.006, a: 0.003, d: 0.08, s: 0.5, r: 0.1 });
  chord(o, [N.A3, N.C4, N.E4], { t: 0.24, dur: 0.12, type: "saw", vol: 0.35, detune: 0.006, a: 0.003, d: 0.08, s: 0.5, r: 0.1 });
  [N.A4, N.C5, N.E5, N.A5, N.E5, N.C6].forEach((n, i) =>
    tone(o, { t: 0.5 + i * 0.09, dur: 0.08, f: note(n), type: "square", vol: 0.14, a: 0.002, d: 0.05, s: 0.4, r: 0.08 }));
  tone(o, { t: 1.05, dur: 0.35, f: note(N.A5), type: "tri", vol: 0.18, vib: 0.01, r: 0.3 });
  echo(o, 0.17, 0.3);
  lowpass(o, 0.55);
  return finish(o);
})();

// aceitar missão
S.accept = (() => { const o = buf(0.55); tone(o, { dur: 0.09, f: note(N.E5), type: "tri", vol: 0.3, r: 0.06 }); tone(o, { t: 0.1, dur: 0.18, f: note(N.B5), type: "tri", vol: 0.3, r: 0.2 }); tone(o, { t: 0.1, dur: 0.18, f: note(N.E6), type: "sine", vol: 0.1, r: 0.2 }); echo(o, 0.12, 0.25); return finish(o, 0.7); })();

// missão cumprida: fanfarra com bateria
S.done = (() => {
  const o = buf(3.2);
  const b = 0.16; // tempo
  kick(o, 0); snare(o, b * 2); kick(o, b * 3); snare(o, b * 4); kick(o, b * 6); snare(o, b * 6); snare(o, b * 7);
  const brass = { type: "saw", detune: 0.008, a: 0.02, d: 0.1, s: 0.7, vol: 0.5 };
  chord(o, [N.C4, N.E4, N.G4, N.C5], { ...brass, t: 0, dur: b * 1.6 });
  chord(o, [N.F4, N.A4, N.C5], { ...brass, t: b * 2, dur: b * 0.8 });
  chord(o, [N.G4, N.B4, N.D5], { ...brass, t: b * 3, dur: b * 0.8 });
  chord(o, [N.E4, N.G4, N.C5, N.E5], { ...brass, t: b * 4, dur: b * 1.6 });
  chord(o, [N.F4, N.A4, N.C5, N.F5], { ...brass, t: b * 6, dur: b * 0.6 });
  chord(o, [N.G4, N.B4, N.D5, N.G5], { ...brass, t: b * 7, dur: b * 0.6 });
  chord(o, [N.C3, N.G4, N.C5, N.E5, N.G5, N.C6], { ...brass, t: b * 8, dur: 1.1, vib: 0.008, vol: 0.6, r: 0.6 });
  kick(o, b * 8, 0.8); noise(o, { t: b * 8, dur: 1.4, vol: 0.12, from: 0.9, to: 0.6, curve: "down" });
  [N.C6, N.E6, N.G6].forEach((n, i) => tone(o, { t: b * 8 + 0.1 + i * 0.07, dur: 0.1, f: note(n), type: "sine", vol: 0.12, r: 0.4 }));
  echo(o, 0.2, 0.22);
  lowpass(o, 0.5);
  return finish(o);
})();

// chegou ao local (sonar)
S.arrive = (() => { const o = buf(1.4); [0, 0.32].forEach((t) => { tone(o, { t, dur: 0.04, f: 1400, type: "sine", vol: 0.5, a: 0.002, d: 0.03, s: 0.6, r: 0.5 }); tone(o, { t, dur: 0.04, f: 2100, type: "sine", vol: 0.12, a: 0.002, d: 0.03, s: 0.6, r: 0.3 }); }); echo(o, 0.25, 0.3); return finish(o, 0.75); })();

// cancelar / erro
S.cancel = (() => { const o = buf(0.5); tone(o, { dur: 0.1, f: note(N.E4), type: "square", vol: 0.25, r: 0.05 }); tone(o, { t: 0.12, dur: 0.18, f: note(N.C4), f2: note(N.A3), type: "square", vol: 0.25, r: 0.1 }); lowpass(o, 0.3); return finish(o, 0.55); })();

// vínculo do casal: brilho romântico
S.link = (() => { const o = buf(1.8); [N.C5, N.E5, N.G5, N.B5, N.C6, N.E6].forEach((n, i) => bell(o, { t: i * 0.08, f: note(n), vol: 0.22, decay: 0.6 })); chord(o, [N.C4, N.E4, N.G4, N.B4], { t: 0, dur: 0.8, type: "tri", vol: 0.25, a: 0.15, s: 0.8, r: 0.6 }); echo(o, 0.2, 0.3); return finish(o, 0.75); })();

// notificação: atividade do casal (curta, dois tons com coração)
S.notif_activity = (() => { const o = buf(0.9); bell(o, { f: note(N.E5), vol: 0.35, decay: 0.5 }); bell(o, { t: 0.13, f: note(N.A5), vol: 0.35, decay: 0.7 }); echo(o, 0.15, 0.2); return finish(o, 0.8); })();

// notificação: lembrete (três sinos insistentes)
S.notif_reminder = (() => { const o = buf(1.5); [0, 0.18, 0.36].forEach((t, i) => bell(o, { t, f: note(i === 2 ? N.C6 : N.G5), vol: 0.35, decay: 0.45 })); tone(o, { t: 0.55, dur: 0.3, f: note(N.C6), type: "tri", vol: 0.12, vib: 0.02, r: 0.3 }); return finish(o, 0.85); })();

mkdirSync("public/sfx", { recursive: true });
mkdirSync("android/app/src/main/res/raw", { recursive: true });
for (const [k, v] of Object.entries(S)) {
  const data = wav(v);
  if (k.startsWith("notif_")) writeFileSync(`android/app/src/main/res/raw/${k}.wav`, data);
  writeFileSync(`public/sfx/${k}.wav`, data);
  console.log(k, (data.length / 1024).toFixed(0) + " KB");
}
