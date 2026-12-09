import "@fontsource/oswald/500.css";
import "@fontsource/oswald/700.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "leaflet/dist/leaflet.css";
import "./style.css";

import L from "leaflet";
import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import { Share } from "@capacitor/share";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import {
  CATEGORIES,
  CITIES,
  REGION,
  REWARDS,
  decodeAny,
  distanceM,
  encodeDone,
  encodeMission,
  fmtDist,
  loadMissions,
  loadProfile,
  saveMissions,
  saveProfile,
  uid,
  type Mission,
} from "./data";

/* ================= estado ================= */
let missions: Mission[] = loadMissions();
const profile = loadProfile();
let me: { lat: number; lng: number } | null = null;
let activeId: string | null = missions.find((m) => m.status === "active")?.id ?? null;
const arrivedNotified = new Set<string>();
let cityIdx = 2;

const ARRIVE_RADIUS = 120; // metros
const POINTS = 100;

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const initial = (s: string) => (s.trim()[0] || "?").toUpperCase();
const persist = () => saveMissions(missions);

/* ================= mapa ================= */
const bounds = L.latLngBounds([REGION.south, REGION.west], [REGION.north, REGION.east]);
const map = L.map("map", {
  zoomControl: false,
  attributionControl: true,
  maxBounds: bounds.pad(0.15),
  maxBoundsViscosity: 0.8,
  minZoom: 12,
  maxZoom: 19,
}).setView([CITIES[2].lat, CITIES[2].lng], CITIES[2].zoom);

L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
  subdomains: "abcd",
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a>',
}).addTo(map);

// contorno suave da região do jogo
L.rectangle(bounds, { color: "#ffb020", weight: 2, dashArray: "8 8", fill: false, interactive: false }).addTo(map);

const markerLayer = L.layerGroup().addTo(map);
let meMarker: L.Marker | null = null;
let routeLine: L.Polyline | null = null;

function missionIcon(m: Mission) {
  const cat = CATEGORIES[m.category] ?? CATEGORIES.outro;
  const dist = me ? fmtDist(distanceM(me.lat, me.lng, m.lat, m.lng)) : "";
  const cls = ["mk", m.origin === "sent" ? "mk-sent" : "", m.id === activeId ? "mk-active" : ""].join(" ");
  return L.divIcon({
    className: "",
    iconSize: [64, 80],
    iconAnchor: [32, 52],
    html: `<div class="${cls}">
      <div class="mk-ring"></div>
      <div class="mk-pin"><span>${cat.icon}</span></div>
      ${m.origin === "received" ? '<div class="mk-heart">❤</div>' : ""}
      ${dist && m.origin === "received" ? `<div class="mk-dist">${dist}</div>` : ""}
    </div>`,
  });
}

function renderMarkers() {
  markerLayer.clearLayers();
  for (const m of missions) {
    if (m.status === "done") continue;
    const mk = L.marker([m.lat, m.lng], { icon: missionIcon(m), zIndexOffset: m.id === activeId ? 1000 : 0 });
    mk.on("click", () => {
      if (pickMode) return;
      openMission(m.id);
    });
    mk.addTo(markerLayer);
  }
  if (routeLine) {
    routeLine.remove();
    routeLine = null;
  }
  const act = missions.find((m) => m.id === activeId);
  if (act && me) {
    routeLine = L.polyline(
      [
        [me.lat, me.lng],
        [act.lat, act.lng],
      ],
      { color: "#ffb020", weight: 4, dashArray: "2 10", lineCap: "round", interactive: false },
    ).addTo(map);
  }
  const pending = missions.filter((m) => m.origin === "received" && m.status !== "done").length;
  const badge = $("#badge");
  badge.textContent = String(pending);
  badge.classList.toggle("hidden", pending === 0);
  $("#score span").textContent = String(profile.points);
}

/* ================= localização ================= */
async function startGeo() {
  const onPos = (lat: number, lng: number) => {
    const first = !me;
    me = { lat, lng };
    if (!meMarker) {
      meMarker = L.marker([lat, lng], {
        icon: L.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 13], html: '<div class="me"></div>' }),
        interactive: false,
        zIndexOffset: 2000,
      }).addTo(map);
    } else meMarker.setLatLng([lat, lng]);
    if (first && bounds.contains([lat, lng])) map.setView([lat, lng], 15);
    checkArrival();
    renderMarkers();
    renderActive();
  };
  try {
    if (Capacitor.isNativePlatform()) {
      const perm = await Geolocation.requestPermissions();
      if (perm.location === "denied") throw new Error("negado");
      await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 20000 }, (pos) => {
        if (pos) onPos(pos.coords.latitude, pos.coords.longitude);
      });
    } else if ("geolocation" in navigator) {
      navigator.geolocation.watchPosition(
        (p) => onPos(p.coords.latitude, p.coords.longitude),
        () => toast("Ative a localização para ver a distância das missões"),
        { enableHighAccuracy: true, maximumAge: 5000 },
      );
    }
  } catch {
    toast("Sem permissão de localização — o mapa funciona, mas sem distância");
  }
}

function checkArrival() {
  if (!me) return;
  for (const m of missions) {
    if (m.status !== "active" || arrivedNotified.has(m.id)) continue;
    if (distanceM(me.lat, me.lng, m.lat, m.lng) <= ARRIVE_RADIUS) {
      arrivedNotified.add(m.id);
      buzz(true);
      chime([660, 880]);
      toast(`🎯 Você chegou! Conclua: ${m.title}`);
    }
  }
}

/* ================= card de missão (topo) ================= */
function openMission(id: string) {
  const m = missions.find((x) => x.id === id);
  if (!m) return;
  if (m.origin === "received" && m.status === "pending") {
    // mostra como "nova missão" para aceitar
    activeId = m.id;
  } else activeId = m.id;
  renderActive();
  renderMarkers();
  map.flyTo([m.lat, m.lng], Math.max(map.getZoom(), 15), { duration: 0.6 });
  closeSheet();
}

function renderActive() {
  const card = $("#active-card");
  const m = missions.find((x) => x.id === activeId);
  if (!m || m.status === "done") {
    card.classList.add("hidden");
    return;
  }
  const dist = me ? distanceM(me.lat, me.lng, m.lat, m.lng) : null;
  const near = dist !== null && dist <= ARRIVE_RADIUS;
  const isNew = m.origin === "received" && m.status === "pending";
  const sent = m.origin === "sent";
  const cat = CATEGORIES[m.category] ?? CATEGORIES.outro;

  card.innerHTML = `
    ${isNew ? '<div class="tag-new">NOVA MISSÃO</div>' : ""}
    ${sent ? '<div class="tag-new tag-sent">ENVIADA POR VOCÊ</div>' : ""}
    <button class="card-x" aria-label="Fechar">×</button>
    <div class="card-head">
      <div class="avatar">${esc(initial(sent ? profile.name || "?" : m.from))}</div>
      <h2>${esc(m.title)}</h2>
    </div>
    ${m.reward ? `<div class="reward"><b>+❤</b> ${esc(m.reward)}</div>` : ""}
    ${m.note ? `<p class="note">${esc(m.note)}</p>` : ""}
    <div class="meta">
      <span>📍 ${esc(m.place || "Local marcado no mapa")}</span>
      <span>${cat.icon} ${esc(cat.label)}${dist !== null ? ` · <b>${fmtDist(dist)}</b>` : ""}</span>
    </div>
    <div class="card-actions">
      ${
        sent
          ? `<button class="btn ghost" data-act="share">Reenviar</button>
             <button class="btn ghost danger" data-act="delete">Cancelar missão</button>`
          : isNew
            ? `<button class="btn ghost" data-act="later">Depois</button>
               <button class="btn primary" data-act="accept">Aceitar missão</button>`
            : `<button class="btn ghost" data-act="route">Rota ↗</button>
               <button class="btn ${near ? "primary pulse" : "secondary"}" data-act="done">${near ? "Concluir missão ✓" : "Concluir"}</button>`
      }
    </div>`;
  card.classList.remove("hidden");

  card.querySelector(".card-x")!.addEventListener("click", () => {
    activeId = null;
    renderActive();
    renderMarkers();
  });
  card.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) =>
    b.addEventListener("click", () => cardAction(m, b.dataset.act!, near)),
  );
}

async function cardAction(m: Mission, act: string, near: boolean) {
  switch (act) {
    case "accept":
      missions.forEach((x) => {
        if (x.status === "active" && x.id !== m.id) x.status = "pending";
      });
      m.status = "active";
      persist();
      buzz();
      toast("Missão aceita. Boa sorte! 🫡");
      break;
    case "later":
      activeId = null;
      break;
    case "route":
      openExternal(`https://www.google.com/maps/dir/?api=1&destination=${m.lat},${m.lng}`);
      return;
    case "done":
      if (!near && !confirm(me ? "Você ainda não está no local. Concluir mesmo assim?" : "Concluir a missão?")) return;
      completeMission(m);
      return;
    case "share":
      shareMission(m);
      return;
    case "delete":
      if (!confirm("Cancelar esta missão?")) return;
      missions = missions.filter((x) => x.id !== m.id);
      activeId = null;
      persist();
      break;
  }
  renderActive();
  renderMarkers();
}

function completeMission(m: Mission) {
  m.status = "done";
  m.doneAt = Date.now();
  profile.points += POINTS;
  profile.done += 1;
  saveProfile(profile);
  persist();
  activeId = null;
  renderActive();
  renderMarkers();
  buzz(true);
  chime([523, 659, 784, 1046]);

  const sp = $("#splash");
  sp.innerHTML = `
    <div class="splash-inner">
      <div class="splash-kicker">MISSÃO</div>
      <div class="splash-title">CUMPRIDA</div>
      <div class="splash-sub">${esc(m.title)}</div>
      <div class="splash-pts">+${POINTS} ❤ ${m.reward ? `· ${esc(m.reward)}` : ""}</div>
      <button class="btn primary" id="sp-tell">Avisar ${esc(m.from || "quem mandou")}</button>
      <button class="btn ghost" id="sp-close">Fechar</button>
    </div>`;
  sp.classList.remove("hidden");
  $("#sp-close").onclick = () => sp.classList.add("hidden");
  $("#sp-tell").onclick = async () => {
    const code = encodeDone(m, profile.name);
    await shareText(
      `✅ MISSÃO CUMPRIDA: ${m.title}\n${profile.name || "Seu amor"} completou a missão! Recompensa: ${m.reward || "❤"}\n\nCole no app Missões a Dois → Receber:\n${code}`,
    );
    sp.classList.add("hidden");
  };
}

/* ================= sheets ================= */
const sheet = $("#sheet");
const body = $("#sheet-body");
function openSheet(html: string) {
  body.innerHTML = html;
  sheet.classList.remove("hidden");
  requestAnimationFrame(() => sheet.classList.add("open"));
}
function closeSheet() {
  sheet.classList.remove("open");
  sheet.classList.add("hidden");
}
$(".sheet-handle").addEventListener("click", closeSheet);

document.querySelectorAll<HTMLButtonElement>("#tabbar [data-sheet]").forEach((b) =>
  b.addEventListener("click", () => {
    const s = b.dataset.sheet!;
    if (!sheet.classList.contains("hidden") && body.dataset.view === s) return closeSheet();
    if (s === "list") showList();
    if (s === "create") showCreate();
    if (s === "import") showImport();
    if (s === "profile") showProfile();
  }),
);

/* ---------- lista ---------- */
let listTab: "received" | "sent" | "done" = "received";
function showList() {
  const filtered = missions
    .filter((m) =>
      listTab === "done" ? m.status === "done" : m.status !== "done" && m.origin === listTab,
    )
    .sort((a, b) => (b.doneAt || b.createdAt) - (a.doneAt || a.createdAt));
  const item = (m: Mission) => {
    const cat = CATEGORIES[m.category] ?? CATEGORIES.outro;
    const d = me ? fmtDist(distanceM(me.lat, me.lng, m.lat, m.lng)) : "";
    const state =
      m.status === "done" ? "✓ cumprida" : m.status === "active" ? "em andamento" : m.origin === "sent" ? "aguardando" : "nova";
    return `<li data-id="${esc(m.id)}" class="li ${m.status}">
      <span class="li-ico">${cat.icon}</span>
      <div class="li-txt"><b>${esc(m.title)}</b><small>${esc(m.place || "")}${d && m.status !== "done" ? " · " + d : ""}</small></div>
      <span class="li-state">${state}</span>
    </li>`;
  };
  openSheet(`
    <h3>Missões</h3>
    <div class="seg">
      <button data-t="received" class="${listTab === "received" ? "on" : ""}">Recebidas</button>
      <button data-t="sent" class="${listTab === "sent" ? "on" : ""}">Enviadas</button>
      <button data-t="done" class="${listTab === "done" ? "on" : ""}">Cumpridas</button>
    </div>
    <ul class="list">${filtered.map(item).join("") || `<li class="empty">${
      listTab === "received"
        ? "Nenhuma missão ainda. Peça pra ela te mandar uma 😏"
        : listTab === "sent"
          ? "Você ainda não mandou nenhuma missão."
          : "Nenhuma missão cumprida ainda."
    }</li>`}</ul>`);
  body.dataset.view = "list";
  body.querySelectorAll<HTMLButtonElement>(".seg button").forEach((b) =>
    b.addEventListener("click", () => {
      listTab = b.dataset.t as typeof listTab;
      showList();
    }),
  );
  body.querySelectorAll<HTMLLIElement>("li[data-id]").forEach((li) =>
    li.addEventListener("click", () => {
      const m = missions.find((x) => x.id === li.dataset.id);
      if (m && m.status !== "done") openMission(m.id);
    }),
  );
}

/* ---------- criar ---------- */
interface Draft {
  title: string;
  note: string;
  category: string;
  reward: string;
  lat?: number;
  lng?: number;
  place: string;
}
let draft: Draft = { title: "", note: "", category: "cafe", reward: REWARDS[0], place: "" };
let pickMode = false;
let draftMarker: L.Marker | null = null;

function showCreate() {
  const cats = Object.entries(CATEGORIES)
    .map(
      ([k, v]) =>
        `<button type="button" class="chip ${draft.category === k ? "on" : ""}" data-cat="${k}">${v.icon} ${v.label}</button>`,
    )
    .join("");
  const rewards = REWARDS.map(
    (r) => `<button type="button" class="chip ${draft.reward === r ? "on" : ""}" data-rw="${esc(r)}">${esc(r)}</button>`,
  ).join("");
  openSheet(`
    <h3>Nova missão</h3>
    <label>Missão<input id="f-title" maxlength="80" placeholder="Ex.: Traga um café pra mim" value="${esc(draft.title)}"></label>
    <label>Detalhes<textarea id="f-note" maxlength="300" rows="2" placeholder="Um café gelado, por favor. Estou com muito sono.">${esc(draft.note)}</textarea></label>
    <div class="lbl">Tipo</div>
    <div class="chips">${cats}</div>
    <div class="lbl">Local</div>
    <div class="loc-box">
      <div id="loc-label" class="${draft.lat ? "ok" : ""}">${draft.lat ? "📍 " + esc(draft.place) : "Nenhum local escolhido"}</div>
      <div class="row">
        <button type="button" class="btn ghost sm" id="b-pick">🗺 Marcar no mapa</button>
        <button type="button" class="btn ghost sm" id="b-here">◎ Onde estou</button>
      </div>
      <div class="search">
        <input id="f-search" placeholder="Buscar endereço em Criciúma ou Içara…" autocomplete="off">
        <ul id="search-res"></ul>
      </div>
    </div>
    <div class="lbl">Recompensa</div>
    <div class="chips">${rewards}</div>
    <input id="f-reward" maxlength="60" placeholder="ou escreva outra recompensa" value="${REWARDS.includes(draft.reward) ? "" : esc(draft.reward)}">
    <button class="btn primary block" id="b-send">Enviar missão 🚀</button>
  `);
  body.dataset.view = "create";

  const title = $<HTMLInputElement>("#f-title");
  const note = $<HTMLTextAreaElement>("#f-note");
  title.oninput = () => (draft.title = title.value);
  note.oninput = () => (draft.note = note.value);
  body.querySelectorAll<HTMLButtonElement>("[data-cat]").forEach((b) =>
    b.addEventListener("click", () => {
      draft.category = b.dataset.cat!;
      body.querySelectorAll("[data-cat]").forEach((x) => x.classList.toggle("on", x === b));
    }),
  );
  const rwInput = $<HTMLInputElement>("#f-reward");
  body.querySelectorAll<HTMLButtonElement>("[data-rw]").forEach((b) =>
    b.addEventListener("click", () => {
      draft.reward = b.dataset.rw!;
      rwInput.value = "";
      body.querySelectorAll("[data-rw]").forEach((x) => x.classList.toggle("on", x === b));
    }),
  );
  rwInput.oninput = () => {
    draft.reward = rwInput.value || REWARDS[0];
    body.querySelectorAll("[data-rw]").forEach((x) => x.classList.toggle("on", !rwInput.value && (x as HTMLElement).dataset.rw === draft.reward));
  };

  $("#b-pick").onclick = startPick;
  $("#b-here").onclick = () => {
    if (!me) return toast("Ainda buscando sua localização…");
    setDraftLocation(me.lat, me.lng);
  };

  let t: number | undefined;
  const search = $<HTMLInputElement>("#f-search");
  search.oninput = () => {
    clearTimeout(t);
    t = window.setTimeout(() => doSearch(search.value), 450);
  };

  $("#b-send").onclick = sendDraft;
}

async function doSearch(q: string) {
  const ul = $("#search-res");
  if (!ul) return;
  if (q.trim().length < 3) {
    ul.innerHTML = "";
    return;
  }
  ul.innerHTML = '<li class="muted">Buscando…</li>';
  try {
    const url =
      "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&bounded=1&accept-language=pt-BR" +
      `&viewbox=${REGION.west},${REGION.north},${REGION.east},${REGION.south}&q=${encodeURIComponent(q)}`;
    const res: Array<{ lat: string; lon: string; display_name: string; name?: string }> = await (
      await fetch(url)
    ).json();
    if (!res.length) {
      ul.innerHTML = '<li class="muted">Nada encontrado. Tente marcar no mapa.</li>';
      return;
    }
    ul.innerHTML = res
      .map(
        (r, i) =>
          `<li data-i="${i}"><b>${esc(r.name || r.display_name.split(",")[0])}</b><small>${esc(r.display_name.split(",").slice(1, 4).join(","))}</small></li>`,
      )
      .join("");
    ul.querySelectorAll<HTMLLIElement>("li[data-i]").forEach((li) =>
      li.addEventListener("click", () => {
        const r = res[+li.dataset.i!];
        const label = r.name || r.display_name.split(",").slice(0, 2).join(",");
        setDraftLocation(+r.lat, +r.lon, label);
        ul.innerHTML = "";
      }),
    );
  } catch {
    ul.innerHTML = '<li class="muted">Sem internet para buscar. Marque no mapa.</li>';
  }
}

function startPick() {
  draft.title = $<HTMLInputElement>("#f-title")?.value ?? draft.title;
  draft.note = $<HTMLTextAreaElement>("#f-note")?.value ?? draft.note;
  closeSheet();
  pickMode = true;
  $("#pick-banner").classList.remove("hidden");
  document.body.classList.add("picking");
}
function endPick() {
  pickMode = false;
  $("#pick-banner").classList.add("hidden");
  document.body.classList.remove("picking");
}
$("#pick-cancel").onclick = () => {
  endPick();
  showCreate();
};
map.on("click", (e: L.LeafletMouseEvent) => {
  if (!pickMode) return;
  endPick();
  setDraftLocation(e.latlng.lat, e.latlng.lng);
  showCreate();
});

async function setDraftLocation(lat: number, lng: number, label?: string) {
  if (!bounds.contains([lat, lng])) {
    toast("Escolha um local dentro de Criciúma ou Içara");
    return;
  }
  draft.lat = lat;
  draft.lng = lng;
  draft.place = label || "Buscando endereço…";
  if (draftMarker) draftMarker.remove();
  draftMarker = L.marker([lat, lng], {
    icon: L.divIcon({ className: "", iconSize: [30, 30], iconAnchor: [15, 30], html: '<div class="draft-pin">✚</div>' }),
    interactive: false,
  }).addTo(map);
  updateLocLabel();
  if (!label) {
    draft.place = await reverseGeocode(lat, lng);
    updateLocLabel();
  }
}
function updateLocLabel() {
  const el = document.getElementById("loc-label");
  if (el) {
    el.textContent = "📍 " + draft.place;
    el.classList.add("ok");
  }
}

async function reverseGeocode(lat: number, lng: number) {
  try {
    const r = await (
      await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=pt-BR&lat=${lat}&lon=${lng}`,
      )
    ).json();
    const a = r.address || {};
    const street = a.road || a.pedestrian || a.neighbourhood || "";
    const hood = a.suburb || a.neighbourhood || "";
    const city = a.city || a.town || a.municipality || "";
    const first = r.name && r.name !== street ? r.name : street;
    return [first, hood !== first ? hood : "", city].filter(Boolean).join(", ") || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  } catch {
    return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }
}

async function sendDraft() {
  draft.title = $<HTMLInputElement>("#f-title").value.trim();
  draft.note = $<HTMLTextAreaElement>("#f-note").value.trim();
  if (!draft.title) return toast("Dê um nome para a missão");
  if (draft.lat === undefined || draft.lng === undefined) return toast("Escolha o local da missão");
  if (!profile.name) {
    toast("Coloque seu nome no Perfil primeiro");
    return showProfile();
  }
  const m: Mission = {
    id: uid(),
    title: draft.title,
    note: draft.note,
    category: draft.category,
    lat: draft.lat,
    lng: draft.lng,
    place: draft.place,
    reward: draft.reward,
    from: profile.name,
    createdAt: Date.now(),
    status: "pending",
    origin: "sent",
  };
  missions.push(m);
  persist();
  draft = { title: "", note: "", category: "cafe", reward: REWARDS[0], place: "" };
  draftMarker?.remove();
  draftMarker = null;
  closeSheet();
  renderMarkers();
  await shareMission(m);
}

async function shareMission(m: Mission) {
  const cat = CATEGORIES[m.category] ?? CATEGORIES.outro;
  const to = profile.partner ? `, ${profile.partner}` : "";
  await shareText(
    `🎯 NOVA MISSÃO${to}!\n${cat.icon} ${m.title.toUpperCase()}\n${m.note ? m.note + "\n" : ""}📍 ${m.place}\n❤ ${m.reward}\n\nAbra o app Missões a Dois → Receber e cole:\n${encodeMission(m)}`,
  );
}

/* ---------- receber ---------- */
function showImport() {
  openSheet(`
    <h3>Receber</h3>
    <p class="muted">Cole aqui a mensagem que você recebeu no WhatsApp (missão nova ou aviso de missão cumprida).</p>
    <textarea id="f-code" rows="4" placeholder="Cole a mensagem inteira aqui…"></textarea>
    <div class="row">
      <button class="btn ghost" id="b-paste">Colar</button>
      <button class="btn primary" id="b-import">Receber</button>
    </div>`);
  body.dataset.view = "import";
  const ta = $<HTMLTextAreaElement>("#f-code");
  $("#b-paste").onclick = async () => {
    try {
      ta.value = await navigator.clipboard.readText();
    } catch {
      toast("Segure no campo e toque em Colar");
    }
  };
  $("#b-import").onclick = () => {
    if (importText(ta.value)) closeSheet();
  };
}

function importText(text: string): boolean {
  const d = decodeAny(text);
  if (!d) {
    toast("Não achei nenhum código de missão nesse texto");
    return false;
  }
  if (d.kind === "done") {
    const m = missions.find((x) => x.id === d.id && x.origin === "sent");
    if (!m) {
      toast("Essa missão não foi enviada deste celular");
      return false;
    }
    if (m.status !== "done") {
      m.status = "done";
      m.doneAt = d.doneAt;
      persist();
      renderMarkers();
      if (activeId === m.id) activeId = null;
      renderActive();
    }
    chime([523, 659, 784]);
    toast(`✅ ${d.by || "Seu amor"} cumpriu: ${m.title}`);
    return true;
  }
  const existing = missions.find((x) => x.id === d.mission.id);
  if (existing) {
    toast(existing.origin === "sent" ? "Essa missão foi você que mandou 😉" : "Você já recebeu essa missão");
    openMission(existing.id);
    return true;
  }
  missions.push(d.mission);
  persist();
  buzz(true);
  chime([440, 660, 880]);
  openMission(d.mission.id);
  return true;
}

/* ---------- perfil ---------- */
function showProfile(onboarding = false) {
  const done = missions.filter((m) => m.status === "done" && m.origin === "received").length;
  const sentDone = missions.filter((m) => m.status === "done" && m.origin === "sent").length;
  const rank =
    profile.points >= 2000 ? "Lenda do Bairro" : profile.points >= 1000 ? "Parceiro de Elite" : profile.points >= 500 ? "Namorado Confiável" : profile.points >= 200 ? "Recruta Dedicado" : "Novato";
  openSheet(`
    <h3>${onboarding ? "Bem-vindo(a)!" : "Perfil"}</h3>
    ${onboarding ? '<p class="muted">Transforme as tarefas do dia a dia em missões no mapa de Criciúma e Içara. Um manda, o outro cumpre — e ganha recompensa.</p>' : ""}
    <label>Seu nome<input id="p-name" maxlength="40" value="${esc(profile.name)}" placeholder="Ex.: Jéssica"></label>
    <label>Nome do seu amor<input id="p-partner" maxlength="40" value="${esc(profile.partner)}" placeholder="Ex.: Lucas"></label>
    ${
      onboarding
        ? ""
        : `<div class="stats">
      <div><b>${profile.points}</b><small>pontos ❤</small></div>
      <div><b>${done}</b><small>cumpridas</small></div>
      <div><b>${sentDone}</b><small>que mandei e foram feitas</small></div>
    </div>
    <div class="rank">Patente: <b>${rank}</b></div>`
    }
    <button class="btn primary block" id="p-save">${onboarding ? "Começar" : "Salvar"}</button>
    ${onboarding ? "" : '<button class="btn ghost danger block" id="p-reset">Apagar tudo deste celular</button>'}
  `);
  body.dataset.view = "profile";
  $("#p-save").onclick = () => {
    profile.name = $<HTMLInputElement>("#p-name").value.trim();
    profile.partner = $<HTMLInputElement>("#p-partner").value.trim();
    if (!profile.name) return toast("Digite seu nome");
    saveProfile(profile);
    closeSheet();
    toast("Salvo ✓");
  };
  $("#p-reset")?.addEventListener("click", () => {
    if (!confirm("Apagar todas as missões e pontos deste celular?")) return;
    missions = [];
    profile.points = 0;
    profile.done = 0;
    persist();
    saveProfile(profile);
    activeId = null;
    renderMarkers();
    renderActive();
    closeSheet();
  });
}

/* ================= utilidades ================= */
let toastTimer: number | undefined;
function toast(msg: string) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.add("hidden"), 3200);
}

async function shareText(text: string) {
  try {
    if (Capacitor.isNativePlatform()) {
      await Share.share({ title: "Missões a Dois", text, dialogTitle: "Enviar pelo…" });
      return;
    }
    if (navigator.share) {
      await navigator.share({ text });
      return;
    }
  } catch (e) {
    if ((e as Error)?.name === "AbortError" || /cancel/i.test(String((e as Error)?.message))) return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast("Copiado! Cole no WhatsApp 📋");
  } catch {
    prompt("Copie e envie:", text);
  }
}

function openExternal(url: string) {
  // no app Android, navegar para um link externo abre o Google Maps / navegador
  if (Capacitor.isNativePlatform()) location.href = url;
  else window.open(url, "_blank");
}

function buzz(strong = false) {
  if (Capacitor.isNativePlatform()) Haptics.impact({ style: strong ? ImpactStyle.Heavy : ImpactStyle.Light }).catch(() => {});
  else navigator.vibrate?.(strong ? [60, 40, 120] : 30);
}

let actx: AudioContext | null = null;
function chime(freqs: number[]) {
  try {
    actx ??= new AudioContext();
    const t0 = actx.currentTime;
    freqs.forEach((f, i) => {
      const o = actx!.createOscillator();
      const g = actx!.createGain();
      o.type = "triangle";
      o.frequency.value = f;
      const t = t0 + i * 0.11;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.connect(g).connect(actx!.destination);
      o.start(t);
      o.stop(t + 0.4);
    });
  } catch {}
}

/* ================= botões flutuantes ================= */
$("#btn-locate").onclick = () => {
  if (me) map.flyTo([me.lat, me.lng], 16, { duration: 0.6 });
  else toast("Buscando sua localização…");
};
$("#btn-city").onclick = () => {
  cityIdx = (cityIdx + 1) % CITIES.length;
  const c = CITIES[cityIdx];
  map.flyTo([c.lat, c.lng], c.zoom, { duration: 0.8 });
  toast(c.name);
};

/* ================= início ================= */
renderMarkers();
renderActive();
startGeo();

// link com código no endereço (#MAD1.xxx)
if (location.hash.includes("MAD")) {
  importText(decodeURIComponent(location.hash));
  history.replaceState(null, "", location.pathname);
}
if (!profile.name) showProfile(true);

if ("serviceWorker" in navigator && !Capacitor.isNativePlatform() && location.protocol === "https:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
