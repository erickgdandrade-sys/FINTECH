// Efeitos sonoros do app (arquivos em public/sfx, gerados por scripts/make-sfx.mjs)
export type Sfx = "tap" | "open" | "new" | "accept" | "done" | "arrive" | "cancel" | "link" | "notif_activity" | "notif_reminder";

const NAMES: Sfx[] = ["tap", "open", "new", "accept", "done", "arrive", "cancel", "link", "notif_activity", "notif_reminder"];
const VOL: Partial<Record<Sfx, number>> = { tap: 0.35, open: 0.4 };
const KEY = "mad:sound";

let ctx: AudioContext | null = null;
const buffers = new Map<Sfx, AudioBuffer>();
let loading: Promise<void> | null = null;

export const soundOn = () => localStorage.getItem(KEY) !== "off";
export function setSound(on: boolean) {
  localStorage.setItem(KEY, on ? "on" : "off");
}

function load() {
  if (loading) return loading;
  ctx ??= new AudioContext();
  loading = Promise.all(
    NAMES.map(async (n) => {
      try {
        const res = await fetch(`./sfx/${n}.wav`);
        buffers.set(n, await ctx!.decodeAudioData(await res.arrayBuffer()));
      } catch {}
    }),
  ).then(() => {});
  return loading;
}

/** desbloqueia o áudio no primeiro toque (exigência dos navegadores) */
export function initSfx() {
  const unlock = () => {
    load();
    ctx?.resume();
  };
  window.addEventListener("pointerdown", unlock, { capture: true });
  load();
}

export async function play(name: Sfx) {
  if (!soundOn()) return;
  await load();
  const b = buffers.get(name);
  if (!b || !ctx) return;
  if (ctx.state === "suspended") await ctx.resume().catch(() => {});
  const src = ctx.createBufferSource();
  const g = ctx.createGain();
  g.gain.value = VOL[name] ?? 0.9;
  src.buffer = b;
  src.connect(g).connect(ctx.destination);
  src.start();
}
