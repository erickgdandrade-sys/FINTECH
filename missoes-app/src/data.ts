export type Status = "pending" | "active" | "done";
export type Origin = "received" | "sent";

export interface Mission {
  id: string;
  title: string;
  note: string;
  category: string;
  lat: number;
  lng: number;
  place: string;
  reward: string;
  from: string;
  createdAt: number;
  status: Status;
  origin: Origin;
  doneAt?: number;
}

export interface Profile {
  name: string;
  partner: string;
  points: number;
  done: number;
}

export const CATEGORIES: Record<string, { icon: string; label: string }> = {
  cafe: { icon: "☕", label: "Café" },
  comida: { icon: "🍔", label: "Comida" },
  mercado: { icon: "🛒", label: "Mercado" },
  roupa: { icon: "👕", label: "Lavanderia" },
  farmacia: { icon: "💊", label: "Farmácia" },
  flores: { icon: "💐", label: "Flores" },
  doce: { icon: "🍫", label: "Doce" },
  pacote: { icon: "📦", label: "Buscar algo" },
  outro: { icon: "⭐", label: "Outro" },
};

export const REWARDS = [
  "Ela vai amar isso",
  "+1 beijo garantido",
  "Massagem liberada",
  "Escolhe o filme hoje",
  "Jantar por minha conta",
];

/** Região de Criciúma + Içara (SC). */
export const REGION = {
  south: -28.82,
  west: -49.52,
  north: -28.56,
  east: -49.18,
};

export const CITIES = [
  { name: "Criciúma", lat: -28.6775, lng: -49.3697, zoom: 14 },
  { name: "Içara", lat: -28.7135, lng: -49.3087, zoom: 14 },
  { name: "Criciúma + Içara", lat: -28.695, lng: -49.34, zoom: 13 },
];

const KEY_M = "mad:missions:v1";
const KEY_P = "mad:profile:v1";

export function loadMissions(): Mission[] {
  try {
    return JSON.parse(localStorage.getItem(KEY_M) || "[]");
  } catch {
    return [];
  }
}
export function saveMissions(list: Mission[]) {
  localStorage.setItem(KEY_M, JSON.stringify(list));
}
export function loadProfile(): Profile {
  try {
    const p = JSON.parse(localStorage.getItem(KEY_P) || "null");
    if (p) return p;
  } catch {}
  return { name: "", partner: "", points: 0, done: 0 };
}
export function saveProfile(p: Profile) {
  localStorage.setItem(KEY_P, JSON.stringify(p));
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/* ---------- códigos de compartilhamento (sem servidor) ---------- */

function b64urlEncode(str: string) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s: string) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

const clip = (v: unknown, n: number) => String(v ?? "").slice(0, n);

export function encodeMission(m: Mission) {
  const payload = {
    i: m.id,
    t: m.title,
    n: m.note,
    c: m.category,
    a: +m.lat.toFixed(6),
    o: +m.lng.toFixed(6),
    p: m.place,
    r: m.reward,
    f: m.from,
  };
  return "MAD1." + b64urlEncode(JSON.stringify(payload));
}

export function encodeDone(m: Mission, by: string) {
  return "MADOK." + b64urlEncode(JSON.stringify({ i: m.id, b: by, d: m.doneAt }));
}

export type Decoded =
  | { kind: "mission"; mission: Mission }
  | { kind: "done"; id: string; by: string; doneAt: number };

/** Acha um código dentro de qualquer texto colado (ex.: mensagem do WhatsApp). */
export function decodeAny(text: string): Decoded | null {
  const m = text.match(/MAD(1|OK)\.([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try {
    const d = JSON.parse(b64urlDecode(m[2]));
    if (m[1] === "OK") {
      return { kind: "done", id: clip(d.i, 40), by: clip(d.b, 40), doneAt: Number(d.d) || Date.now() };
    }
    const lat = Number(d.a), lng = Number(d.o);
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return {
      kind: "mission",
      mission: {
        id: clip(d.i, 40) || uid(),
        title: clip(d.t, 80) || "Missão",
        note: clip(d.n, 300),
        category: d.c in CATEGORIES ? d.c : "outro",
        lat,
        lng,
        place: clip(d.p, 120),
        reward: clip(d.r, 60),
        from: clip(d.f, 40),
        createdAt: Date.now(),
        status: "pending",
        origin: "received",
      },
    };
  } catch {
    return null;
  }
}

export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function fmtDist(m: number) {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2).replace(".", ",")} km`;
}
