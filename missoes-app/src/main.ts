import "@fontsource/oswald/500.css";
import "@fontsource/oswald/700.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "leaflet/dist/leaflet.css";
import "./style.css";

import L from "leaflet";
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Geolocation } from "@capacitor/geolocation";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { LocalNotifications } from "@capacitor/local-notifications";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { CATEGORIES, CITIES, REGION, REWARDS, distanceM, fmtDist } from "./data";
import { SUPABASE_KEY, SUPABASE_URL, backgroundSession, sb, signIn, signUp, type Item, type Profile } from "./supabase";
import { ic } from "./icons";
import { initSfx, play, setSound, soundOn } from "./sfx";
import { exactAlarms, notifPermission, notifyNow, setupNotifications, syncReminders, tellRunner } from "./notify";

const native = Capacitor.isNativePlatform();

/* ================= estado ================= */
let me: Profile | null = null;
let partner: Profile | null = null; // perfil que eu escolhi
let linked = false; // os dois se escolheram
let invites: { username: string; display_name: string }[] = [];
let items: Item[] = [];
let pos: { lat: number; lng: number } | null = null;
let activeId: string | null = null;
let channel: RealtimeChannel | null = null;
const arrived = new Set<string>();
let cityIdx = 2;

const ARRIVE_RADIUS = 120;
const POINTS = 100;

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const initial = (s: string) => (String(s || "?").trim()[0] || "?").toUpperCase();
const partnerName = () => (partner ? partner.display_name || partner.username : "seu amor");
const nameOf = (id: string | null) => (id === me?.id ? "Você" : id && id === partner?.id ? partnerName() : "Seu amor");

/* ================= login ================= */
let authMode: "login" | "signup" = "login";
document.querySelectorAll<HTMLButtonElement>(".auth-seg button").forEach((b) =>
  b.addEventListener("click", () => {
    authMode = b.dataset.mode as typeof authMode;
    document.querySelectorAll(".auth-seg button").forEach((x) => x.classList.toggle("on", x === b));
    $("#a-name").classList.toggle("hidden", authMode === "login");
    $("#a-go").textContent = authMode === "login" ? "Entrar" : "Criar conta";
    $<HTMLInputElement>("#a-pass").autocomplete = authMode === "login" ? "current-password" : "new-password";
    $("#a-err").textContent = "";
  }),
);

$("#auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = $<HTMLInputElement>("#a-user").value.trim().toLowerCase();
  const pass = $<HTMLInputElement>("#a-pass").value;
  const name = $<HTMLInputElement>("#a-name").value.trim();
  const btn = $<HTMLButtonElement>("#a-go");
  const err = $("#a-err");
  err.textContent = "";
  if (!/^[a-z0-9_.]{3,20}$/.test(user)) {
    err.textContent = "Usuário: 3 a 20 caracteres (letras minúsculas, números, _ ou .)";
    return;
  }
  if (pass.length < 6) {
    err.textContent = "A senha precisa ter pelo menos 6 caracteres";
    return;
  }
  btn.disabled = true;
  btn.textContent = "Aguarde…";
  try {
    if (authMode === "signup") await signUp(user, pass, name || user);
    await signIn(user, pass);
    // sessão separada para o serviço em 2º plano (avisos com o app fechado)
    if (native) {
      const refresh = await backgroundSession(user, pass);
      const { data } = await sb.auth.getUser();
      if (refresh && data.user)
        tellRunner("auth", { url: SUPABASE_URL, key: SUPABASE_KEY, refresh, uid: data.user.id, lastSeen: new Date().toISOString() });
    }
    $<HTMLInputElement>("#a-pass").value = "";
    await enterApp();
  } catch (ex) {
    err.textContent = (ex as Error).message || "Algo deu errado";
  } finally {
    btn.disabled = false;
    btn.textContent = authMode === "login" ? "Entrar" : "Criar conta";
  }
});

function showAuth() {
  $("#app").classList.add("hidden");
  $("#auth").classList.remove("hidden");
}

async function logout() {
  if (!confirm("Sair da conta neste celular?")) return;
  tellRunner("logout", {});
  channel?.unsubscribe();
  channel = null;
  await sb.auth.signOut();
  items = [];
  me = partner = null;
  activeId = null;
  if (native) {
    const p = await LocalNotifications.getPending().catch(() => ({ notifications: [] as { id: number }[] }));
    if (p.notifications.length) await LocalNotifications.cancel({ notifications: p.notifications.map((n) => ({ id: n.id })) });
  }
  closeSheet();
  renderActive();
  showAuth();
}

/* ================= dados ================= */
async function loadProfiles() {
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return;
  const { data } = await sb.from("profiles").select("id,username,display_name,partner_id");
  const list = (data || []) as Profile[];
  me = list.find((p) => p.id === u.user!.id) || null;
  partner = me?.partner_id ? list.find((p) => p.id === me!.partner_id) || null : null;
  linked = !!(partner && partner.partner_id === me?.id);
  const inv = await sb.rpc("pending_invites");
  invites = (inv.data || []) as typeof invites;
  tellRunner("names", { partnerName: partnerName() });
  renderHud();
}

async function loadItems() {
  const { data, error } = await sb.from("items").select("*").order("created_at", { ascending: false }).limit(500);
  if (error) return toast("Sem conexão com o servidor");
  items = (data || []) as Item[];
  afterItemsChange();
}

function afterItemsChange() {
  renderMarkers();
  renderActive();
  renderHud();
  if (!sheet.classList.contains("hidden")) {
    const v = body.dataset.view;
    if (v === "list") showList();
    if (v === "feed") showFeed();
  }
  if (me) syncReminders(items, me.id);
}

function subscribe() {
  channel?.unsubscribe();
  channel = sb
    .channel("casal")
    .on("postgres_changes", { event: "*", schema: "public", table: "items" }, (p) => {
      if (p.eventType === "DELETE") {
        const id = (p.old as Item).id;
        const gone = items.find((i) => i.id === id);
        items = items.filter((i) => i.id !== id);
        if (activeId === id) activeId = null;
        if (gone && gone.created_by !== me?.id) {
          notifyNow(`🗑 ${partnerName()} cancelou`, gone.title);
          play("cancel");
        }
      } else {
        const it = p.new as Item;
        const prev = items.find((i) => i.id === it.id);
        items = prev ? items.map((i) => (i.id === it.id ? it : i)) : [it, ...items];
        if (it.updated_by && it.updated_by !== me?.id) announce(it, prev);
      }
      tellRunner("seen", {});
      afterItemsChange();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, () => loadProfiles())
    .subscribe();
}

function announce(it: Item, prev?: Item) {
  const who = partnerName();
  const what = it.kind === "mission" ? "missão" : "tarefa";
  let title: string;
  if (!prev) {
    title = `🎯 Nova ${what} de ${who}`;
    if (it.assigned_to === me?.id) {
      play("new");
      buzz(true);
      activeId = it.id;
      if (body.dataset.view !== "create") closeSheet(); // mostra o card da nova missão
      if (it.lat !== null && it.lng !== null) map.flyTo([it.lat, it.lng], Math.max(map.getZoom(), 15), { duration: 0.6 });
    }
  } else if (it.status === "done" && prev.status !== "done") {
    title = `✅ ${who} concluiu`;
    play("link");
  } else if (it.status === "active" && prev.status === "pending") {
    title = `🫡 ${who} aceitou`;
    play("accept");
  } else {
    title = `✏️ ${who} atualizou`;
    play("notif_activity");
  }
  if (!prev && it.assigned_to !== me?.id) play("notif_activity");
  notifyNow(title, it.title + (it.note && !prev ? ` — ${it.note}` : ""));
  toast(`${title}: ${it.title}`);
}

/* ================= mapa ================= */
const bounds = L.latLngBounds([REGION.south, REGION.west], [REGION.north, REGION.east]);
const map = L.map("map", {
  zoomControl: false,
  maxBounds: bounds.pad(0.15),
  maxBoundsViscosity: 0.8,
  minZoom: 12,
  maxZoom: 19,
}).setView([CITIES[2].lat, CITIES[2].lng], CITIES[2].zoom);

L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
L.rectangle(bounds, { color: "#ff3d9a", weight: 2, dashArray: "8 8", fill: false, interactive: false }).addTo(map);

const markerLayer = L.layerGroup().addTo(map);
let meMarker: L.Marker | null = null;
let routeLine: L.Polyline | null = null;

const hasLoc = (i: Item) => i.lat !== null && i.lng !== null;
const forMe = (i: Item) => i.assigned_to === me?.id;

function markerIcon(i: Item) {
  const cat = CATEGORIES[i.category] ?? CATEGORIES.outro;
  const dist = pos && forMe(i) ? fmtDist(distanceM(pos.lat, pos.lng, i.lat!, i.lng!)) : "";
  const cls = ["mk", forMe(i) ? "" : "mk-sent", i.id === activeId ? "mk-active" : ""].join(" ");
  return L.divIcon({
    className: "",
    iconSize: [64, 80],
    iconAnchor: [32, 52],
    html: `<div class="${cls}"><div class="mk-ring"></div><div class="mk-pin"><span>${ic(cat.icon)}</span></div>
      ${forMe(i) && i.created_by !== me?.id ? `<div class="mk-heart">${ic("heart")}</div>` : ""}
      ${dist ? `<div class="mk-dist">${dist}</div>` : ""}</div>`,
  });
}

function renderMarkers() {
  markerLayer.clearLayers();
  for (const i of items) {
    if (i.status === "done" || !hasLoc(i)) continue;
    L.marker([i.lat!, i.lng!], { icon: markerIcon(i), zIndexOffset: i.id === activeId ? 1000 : 0 })
      .on("click", () => !pickMode && openItem(i.id))
      .addTo(markerLayer);
  }
  routeLine?.remove();
  routeLine = null;
  const act = items.find((i) => i.id === activeId);
  if (act && pos && hasLoc(act) && forMe(act) && act.status === "active") {
    routeLine = L.polyline(
      [
        [pos.lat, pos.lng],
        [act.lat!, act.lng!],
      ],
      { color: "#ff3d9a", weight: 4, dashArray: "2 10", lineCap: "round", interactive: false },
    ).addTo(map);
  }
}

function renderHud() {
  const open = items.filter((i) => forMe(i) && i.status !== "done").length;
  const badge = $("#badge");
  badge.textContent = String(open);
  badge.classList.toggle("hidden", open === 0);
  const done = items.filter((i) => forMe(i) && i.status === "done" && i.created_by !== me?.id).length;
  $("#score span").textContent = String(done * POINTS);
  const chip = $("#couple-chip");
  chip.innerHTML = linked
    ? `<span class="dot on"></span>${esc(partnerName())}`
    : invites.length
      ? `<span class="dot wait"></span>Convite!`
      : `<span class="dot"></span>Vincular`;
}
$("#couple-chip").onclick = () => showProfile();

/* ---------- localização ---------- */
async function startGeo() {
  const onPos = (lat: number, lng: number) => {
    const first = !pos;
    pos = { lat, lng };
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
    if (native) {
      const perm = await Geolocation.requestPermissions();
      if (perm.location === "denied") throw new Error("negado");
      await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 20000 }, (p) => {
        if (p) onPos(p.coords.latitude, p.coords.longitude);
      });
    } else if ("geolocation" in navigator) {
      navigator.geolocation.watchPosition(
        (p) => onPos(p.coords.latitude, p.coords.longitude),
        () => {},
        { enableHighAccuracy: true, maximumAge: 5000 },
      );
    }
  } catch {
    toast("Sem permissão de localização — o mapa funciona, mas sem distância");
  }
}

function checkArrival() {
  if (!pos) return;
  for (const i of items) {
    if (i.status !== "active" || !forMe(i) || !hasLoc(i) || arrived.has(i.id)) continue;
    if (distanceM(pos.lat, pos.lng, i.lat!, i.lng!) <= ARRIVE_RADIUS) {
      arrived.add(i.id);
      buzz(true);
      play("arrive");
      notifyNow("🎯 Você chegou!", `Conclua: ${i.title}`);
      toast(`🎯 Você chegou! Conclua: ${i.title}`);
    }
  }
}

/* ================= card do item ================= */
function openItem(id: string) {
  const i = items.find((x) => x.id === id);
  if (!i) return;
  activeId = i.id;
  closeSheet();
  renderActive();
  renderMarkers();
  if (hasLoc(i)) map.flyTo([i.lat!, i.lng!], Math.max(map.getZoom(), 15), { duration: 0.6 });
}

function dueText(due: string | null) {
  if (!due) return "";
  const d = new Date(due);
  const diff = d.getTime() - Date.now();
  const hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const sameDay = d.toDateString() === new Date().toDateString();
  const tomorrow = d.toDateString() === new Date(Date.now() + 86400000).toDateString();
  if (diff < 0) return `⚠ Atrasada (${d.toLocaleDateString("pt-BR")} ${hm})`;
  if (diff < 3600000) return `⏱ Faltam ${Math.max(1, Math.round(diff / 60000))} min`;
  if (sameDay) return `⏰ Hoje às ${hm}`;
  if (tomorrow) return `⏰ Amanhã às ${hm}`;
  return `⏰ ${d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" })} às ${hm}`;
}

function renderActive() {
  const card = $("#active-card");
  const i = items.find((x) => x.id === activeId);
  if (!i || i.status === "done") {
    card.classList.add("hidden");
    return;
  }
  const mineToDo = forMe(i);
  const iAsked = i.created_by === me?.id;
  const dist = pos && hasLoc(i) ? distanceM(pos.lat, pos.lng, i.lat!, i.lng!) : null;
  const near = dist !== null && dist <= ARRIVE_RADIUS;
  const isNew = mineToDo && i.status === "pending" && !iAsked;
  const cat = CATEGORIES[i.category] ?? CATEGORIES.outro;
  const asker = iAsked ? me?.display_name || "Você" : partnerName();

  let actions: string;
  if (mineToDo) {
    if (i.kind === "mission" && i.status === "pending")
      actions = `<button class="btn ghost" data-act="later">Depois</button><button class="btn primary" data-act="accept">Aceitar missão</button>`;
    else
      actions = `${hasLoc(i) ? '<button class="btn ghost" data-act="route">Rota ↗</button>' : ""}
        <button class="btn ${near || !hasLoc(i) ? "primary" : "secondary"} ${near ? "pulse" : ""}" data-act="done">${near ? "Concluir ✓" : "Concluir"}</button>`;
    if (iAsked) actions += `<button class="btn ghost danger icon" data-act="delete" aria-label="Apagar">${ic("trash")}</button>`;
  } else {
    actions = `<span class="waiting">${i.status === "active" ? `🫡 ${esc(partnerName())} está fazendo` : `Aguardando ${esc(partnerName())}`}</span>
      <button class="btn ghost danger" data-act="delete">Cancelar</button>`;
  }

  card.innerHTML = `
    ${isNew ? `<div class="tag-new">NOVA ${i.kind === "mission" ? "MISSÃO" : "TAREFA"}</div>` : ""}
    ${!mineToDo ? `<div class="tag-new tag-sent">PARA ${esc(partnerName().toUpperCase())}</div>` : ""}
    <button class="card-x" aria-label="Fechar">${ic("x")}</button>
    <div class="card-head">
      <div class="avatar">${esc(initial(asker))}</div>
      <h2>${esc(i.title)}</h2>
    </div>
    ${i.reward ? `<div class="reward"><b>+${ic("heart")}</b> ${esc(i.reward)}</div>` : ""}
    ${i.note ? `<p class="note">${esc(i.note)}</p>` : ""}
    <div class="meta">
      ${i.due_at ? `<span class="due">${ic("clock")} ${dueText(i.due_at).replace(/^\S+ /, "")}</span>` : ""}
      ${hasLoc(i) ? `<span>${ic("map-pin")} ${esc(i.place || "Local no mapa")}</span>` : ""}
      <span>${ic(cat.icon)} ${esc(cat.label)}${dist !== null ? ` · <b>${fmtDist(dist)}</b>` : ""} · pedido por ${esc(asker)}</span>
    </div>
    <div class="card-actions">${actions}</div>`;
  card.classList.remove("hidden");
  card.querySelector(".card-x")!.addEventListener("click", () => {
    activeId = null;
    renderActive();
    renderMarkers();
  });
  card.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) =>
    b.addEventListener("click", () => cardAction(i, b.dataset.act!, near)),
  );
}

async function updateItem(id: string, patch: Partial<Item>) {
  const { data, error } = await sb.from("items").update(patch).eq("id", id).select().single();
  if (error) {
    toast("Não foi possível salvar. Verifique a internet.");
    return null;
  }
  items = items.map((i) => (i.id === id ? (data as Item) : i));
  afterItemsChange();
  return data as Item;
}

async function cardAction(i: Item, act: string, near: boolean) {
  switch (act) {
    case "accept":
      if (await updateItem(i.id, { status: "active" })) {
        play("accept");
        buzz();
        toast("Missão aceita. Boa sorte! 🫡");
      }
      break;
    case "later":
      activeId = null;
      renderActive();
      renderMarkers();
      break;
    case "route":
      openExternal(`https://www.google.com/maps/dir/?api=1&destination=${i.lat},${i.lng}`);
      break;
    case "done":
      if (hasLoc(i) && !near && !confirm(pos ? "Você ainda não está no local. Concluir mesmo assim?" : "Concluir?")) return;
      await completeItem(i);
      break;
    case "delete": {
      if (!confirm(`Cancelar "${i.title}"?`)) return;
      const { error } = await sb.from("items").delete().eq("id", i.id);
      if (error) return toast("Não foi possível apagar");
      items = items.filter((x) => x.id !== i.id);
      activeId = null;
      play("cancel");
      afterItemsChange();
      break;
    }
  }
}

async function completeItem(i: Item) {
  const done = await updateItem(i.id, { status: "done" });
  if (!done) return;
  activeId = null;
  renderActive();
  buzz(true);
  play("done");
  const fromPartner = i.created_by !== me?.id;
  const sp = $("#splash");
  sp.innerHTML = `
    <div class="splash-inner">
      <div class="splash-kicker">${i.kind === "mission" ? "MISSÃO" : "TAREFA"}</div>
      <div class="splash-title">CUMPRIDA</div>
      <div class="splash-sub">${esc(i.title)}</div>
      ${fromPartner ? `<div class="splash-pts">+${POINTS} ❤ ${i.reward ? `· ${esc(i.reward)}` : ""}</div>` : ""}
      <p class="muted">${fromPartner ? `${esc(partnerName())} já foi avisado(a) 💌` : ""}</p>
      <button class="btn primary" id="sp-close">Continuar</button>
    </div>`;
  sp.classList.remove("hidden");
  $("#sp-close").onclick = () => sp.classList.add("hidden");
}

/* ================= folhas ================= */
const sheet = $("#sheet");
const body = $("#sheet-body");
function openSheet(view: string, html: string) {
  body.innerHTML = html;
  body.dataset.view = view;
  if (sheet.classList.contains("hidden")) play("open");
  sheet.classList.remove("hidden");
  setTab(view);
  requestAnimationFrame(() => sheet.classList.add("open"));
}
function closeSheet() {
  sheet.classList.remove("open");
  sheet.classList.add("hidden");
  body.dataset.view = "";
  setTab("map");
}
function setTab(view: string) {
  document.querySelectorAll<HTMLElement>("#tabbar .tab").forEach((t) => t.classList.toggle("on", t.dataset.sheet === view));
}
$(".sheet-handle").addEventListener("click", closeSheet);

document.querySelectorAll<HTMLButtonElement>("#tabbar [data-sheet]").forEach((b) =>
  b.addEventListener("click", () => {
    const s = b.dataset.sheet!;
    if (s === "map" || (!sheet.classList.contains("hidden") && body.dataset.view === s)) return closeSheet();
    if (s === "list") showList();
    if (s === "create") showCreate();
    if (s === "feed") showFeed();
    if (s === "profile") showProfile();
  }),
);

/* ---------- lista de tarefas ---------- */
let listTab: "mine" | "asked" | "done" = "mine";
function showList() {
  const now = Date.now();
  const filtered = items
    .filter((i) =>
      listTab === "done"
        ? i.status === "done"
        : i.status !== "done" && (listTab === "mine" ? forMe(i) : i.created_by === me?.id && !forMe(i)),
    )
    .sort((a, b) => {
      if (listTab === "done") return +new Date(b.done_at || b.updated_at) - +new Date(a.done_at || a.updated_at);
      const da = a.due_at ? +new Date(a.due_at) : now + 1e12;
      const db = b.due_at ? +new Date(b.due_at) : now + 1e12;
      return da - db;
    });
  const row = (i: Item) => {
    const cat = CATEGORIES[i.category] ?? CATEGORIES.outro;
    const late = i.due_at && i.status !== "done" && +new Date(i.due_at) < now;
    const sub = [
      i.status === "done" ? `✓ por ${nameOf(i.assigned_to)}` : dueText(i.due_at),
      hasLoc(i) ? "📍 " + (i.place || "no mapa") : "",
      i.created_by !== i.assigned_to ? (forMe(i) ? `de ${nameOf(i.created_by)}` : `para ${nameOf(i.assigned_to)}`) : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const canCheck = forMe(i) && i.status !== "done";
    return `<li data-id="${esc(i.id)}" class="li ${i.status} ${late ? "late" : ""}">
      ${canCheck ? `<button class="check" data-check="${esc(i.id)}" aria-label="Concluir">${ic("check")}</button>` : `<span class="check done">${ic("check")}</span>`}
      <div class="li-txt"><b>${esc(i.title)}</b><small>${esc(sub)}</small></div>
      <span class="li-ico">${ic(cat.icon)}</span>
    </li>`;
  };
  openSheet(
    "list",
    `<h3>Tarefas & missões</h3>
    <div class="seg">
      <button data-t="mine" class="${listTab === "mine" ? "on" : ""}">Pra mim</button>
      <button data-t="asked" class="${listTab === "asked" ? "on" : ""}">Que eu pedi</button>
      <button data-t="done" class="${listTab === "done" ? "on" : ""}">Feitas</button>
    </div>
    <ul class="list">${
      filtered.map(row).join("") ||
      `<li class="empty">${listTab === "mine" ? "Nada pendente. Aproveita 😎" : listTab === "asked" ? `Você não pediu nada pra ${esc(partnerName())} ainda.` : "Nada concluído ainda."}</li>`
    }</ul>`,
  );
  body.querySelectorAll<HTMLButtonElement>(".seg button").forEach((b) =>
    b.addEventListener("click", () => {
      listTab = b.dataset.t as typeof listTab;
      showList();
    }),
  );
  body.querySelectorAll<HTMLButtonElement>("[data-check]").forEach((b) =>
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      const i = items.find((x) => x.id === b.dataset.check);
      if (!i) return;
      b.classList.add("on");
      completeItem(i);
    }),
  );
  body.querySelectorAll<HTMLLIElement>("li[data-id]").forEach((li) =>
    li.addEventListener("click", () => {
      const i = items.find((x) => x.id === li.dataset.id);
      if (i && i.status !== "done") openItem(i.id);
    }),
  );
}

/* ---------- atividade ---------- */
function showFeed() {
  const ev = [...items]
    .sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at))
    .slice(0, 30)
    .map((i) => {
      const who = nameOf(i.updated_by || i.created_by);
      const isNew = Math.abs(+new Date(i.updated_at) - +new Date(i.created_at)) < 3000;
      const target = i.assigned_to === i.created_by ? "(pra si)" : `pra ${nameOf(i.assigned_to) === "Você" ? "você" : nameOf(i.assigned_to)}`;
      const verb = i.status === "done" ? "concluiu" : isNew ? `criou ${target}` : i.status === "active" ? "aceitou" : "atualizou";
      const when = new Date(i.updated_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      return `<li class="feed-li" data-id="${esc(i.id)}"><span class="avatar sm">${esc(initial(who))}</span>
        <div><b>${esc(who)}</b> ${esc(verb)} <i>${esc(i.title)}</i><small>${when}</small></div></li>`;
    })
    .join("");
  openSheet("feed", `<h3>Atividade do casal</h3><ul class="list">${ev || '<li class="empty">Nada por aqui ainda.</li>'}</ul>`);
  body.querySelectorAll<HTMLLIElement>("li[data-id]").forEach((li) =>
    li.addEventListener("click", () => {
      const i = items.find((x) => x.id === li.dataset.id);
      if (i && i.status !== "done") openItem(i.id);
    }),
  );
}

/* ---------- criar ---------- */
interface Draft {
  kind: "task" | "mission";
  forPartner: boolean;
  title: string;
  note: string;
  category: string;
  reward: string;
  due: string;
  lat?: number;
  lng?: number;
  place: string;
}
const emptyDraft = (): Draft => ({
  kind: "task",
  forPartner: true,
  title: "",
  note: "",
  category: "lembrar",
  reward: REWARDS[0],
  due: "",
  place: "",
});
let draft = emptyDraft();
let pickMode = false;
let draftMarker: L.Marker | null = null;

function readForm() {
  const g = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value;
  draft.title = g("f-title") ?? draft.title;
  draft.note = g("f-note") ?? draft.note;
  draft.due = g("f-due") ?? draft.due;
}

function showCreate() {
  const toPartner = draft.forPartner && linked;
  const cats = Object.entries(CATEGORIES)
    .map(([k, v]) => `<button type="button" class="chip ${draft.category === k ? "on" : ""}" data-cat="${k}">${ic(v.icon)} ${v.label}</button>`)
    .join("");
  const rewards = REWARDS.map(
    (r) => `<button type="button" class="chip ${draft.reward === r ? "on" : ""}" data-rw="${esc(r)}">${esc(r)}</button>`,
  ).join("");
  const minDue = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  openSheet(
    "create",
    `<h3>Nova ${draft.kind === "mission" ? "missão" : "tarefa"}</h3>
    <div class="seg">
      <button data-kind="task" class="${draft.kind === "task" ? "on" : ""}">${ic("note-pencil")} Tarefa</button>
      <button data-kind="mission" class="${draft.kind === "mission" ? "on" : ""}">${ic("map-trifold")} Missão no mapa</button>
    </div>
    <div class="lbl">Para quem</div>
    <div class="seg">
      <button data-for="1" class="${toPartner ? "on" : ""}" ${linked ? "" : "disabled"}>${ic("heart")} ${esc(linked ? partnerName() : "Vincule o casal")}</button>
      <button data-for="0" class="${!toPartner ? "on" : ""}">Pra mim</button>
    </div>
    <label>${draft.kind === "mission" ? "Missão" : "Tarefa"}<input id="f-title" maxlength="80" placeholder="${draft.kind === "mission" ? "Ex.: Traga um café pra mim" : "Ex.: Pagar a conta de luz"}" value="${esc(draft.title)}"></label>
    <label>Detalhes<textarea id="f-note" maxlength="300" rows="2" placeholder="${draft.kind === "mission" ? "Um café gelado, por favor. Estou com muito sono." : "Opcional"}">${esc(draft.note)}</textarea></label>
    <label>Prazo ${draft.kind === "task" ? "(ativa os lembretes)" : "(opcional)"}<input id="f-due" type="datetime-local" min="${minDue}" value="${esc(draft.due)}"></label>
    <p class="hint">${ic("bell")} Lembretes: 1× por dia nos 5 dias antes · de 2 em 2h no dia · de 15 em 15 min na última hora.</p>
    <div class="lbl">Tipo</div>
    <div class="chips">${cats}</div>
    <div class="lbl">Local ${draft.kind === "task" ? "(opcional)" : ""}</div>
    <div class="loc-box">
      <div id="loc-label" class="${draft.lat !== undefined ? "ok" : ""}">${draft.lat !== undefined ? "📍 " + esc(draft.place) : "Nenhum local escolhido"}</div>
      <div class="row">
        <button type="button" class="btn ghost sm" id="b-pick">${ic("map-pin")} Marcar no mapa</button>
        <button type="button" class="btn ghost sm" id="b-here">${ic("crosshair")} Onde estou</button>
        ${draft.lat !== undefined ? '<button type="button" class="btn ghost sm icon" id="b-noloc" aria-label="Tirar local">${ic("x")}</button>' : ""}
      </div>
      <div class="search">
        <input id="f-search" placeholder="Buscar endereço em Criciúma ou Içara…" autocomplete="off">
        <ul id="search-res"></ul>
      </div>
    </div>
    ${
      toPartner
        ? `<div class="lbl">Recompensa</div>
    <div class="chips">${rewards}</div>
    <input id="f-reward" class="free" maxlength="60" placeholder="ou escreva outra recompensa" value="${REWARDS.includes(draft.reward) ? "" : esc(draft.reward)}">`
        : ""
    }
    <button class="btn primary block" id="b-send">${toPartner ? `Enviar pra ${esc(partnerName())} 🚀` : "Salvar"}</button>`,
  );

  body.querySelectorAll<HTMLButtonElement>("[data-kind]").forEach((b) =>
    b.addEventListener("click", () => {
      readForm();
      draft.kind = b.dataset.kind as Draft["kind"];
      if (draft.kind === "mission" && draft.category === "lembrar") draft.category = "cafe";
      showCreate();
    }),
  );
  body.querySelectorAll<HTMLButtonElement>("[data-for]").forEach((b) =>
    b.addEventListener("click", () => {
      readForm();
      draft.forPartner = b.dataset.for === "1";
      showCreate();
    }),
  );
  body.querySelectorAll<HTMLButtonElement>("[data-cat]").forEach((b) =>
    b.addEventListener("click", () => {
      draft.category = b.dataset.cat!;
      body.querySelectorAll("[data-cat]").forEach((x) => x.classList.toggle("on", x === b));
    }),
  );
  const rwInput = document.getElementById("f-reward") as HTMLInputElement | null;
  body.querySelectorAll<HTMLButtonElement>("[data-rw]").forEach((b) =>
    b.addEventListener("click", () => {
      draft.reward = b.dataset.rw!;
      if (rwInput) rwInput.value = "";
      body.querySelectorAll("[data-rw]").forEach((x) => x.classList.toggle("on", x === b));
    }),
  );
  if (rwInput)
    rwInput.oninput = () => {
      draft.reward = rwInput.value || REWARDS[0];
      body.querySelectorAll<HTMLElement>("[data-rw]").forEach((x) => x.classList.toggle("on", !rwInput.value && x.dataset.rw === draft.reward));
    };
  $("#b-pick").onclick = startPick;
  $("#b-here").onclick = () => {
    if (!pos) return toast("Ainda buscando sua localização…");
    readForm();
    setDraftLocation(pos.lat, pos.lng);
  };
  document.getElementById("b-noloc")?.addEventListener("click", () => {
    readForm();
    draft.lat = draft.lng = undefined;
    draft.place = "";
    draftMarker?.remove();
    showCreate();
  });
  let t: number | undefined;
  const search = $<HTMLInputElement>("#f-search");
  search.oninput = () => {
    clearTimeout(t);
    t = window.setTimeout(() => doSearch(search.value), 450);
  };
  $("#b-send").onclick = sendDraft;
}

async function doSearch(q: string) {
  const ul = document.getElementById("search-res");
  if (!ul) return;
  if (q.trim().length < 3) return void (ul.innerHTML = "");
  ul.innerHTML = '<li class="muted">Buscando…</li>';
  try {
    const url =
      "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&bounded=1&accept-language=pt-BR" +
      `&viewbox=${REGION.west},${REGION.north},${REGION.east},${REGION.south}&q=${encodeURIComponent(q)}`;
    const res: Array<{ lat: string; lon: string; display_name: string; name?: string }> = await (await fetch(url)).json();
    if (!res.length) return void (ul.innerHTML = '<li class="muted">Nada encontrado. Tente marcar no mapa.</li>');
    ul.innerHTML = res
      .map(
        (r, i) =>
          `<li data-i="${i}"><b>${esc(r.name || r.display_name.split(",")[0])}</b><small>${esc(r.display_name.split(",").slice(1, 4).join(","))}</small></li>`,
      )
      .join("");
    ul.querySelectorAll<HTMLLIElement>("li[data-i]").forEach((li) =>
      li.addEventListener("click", () => {
        const r = res[+li.dataset.i!];
        readForm();
        setDraftLocation(+r.lat, +r.lon, r.name || r.display_name.split(",").slice(0, 2).join(","));
      }),
    );
  } catch {
    ul.innerHTML = '<li class="muted">Sem internet para buscar. Marque no mapa.</li>';
  }
}

function startPick() {
  readForm();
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
  showCreate();
  setDraftLocation(e.latlng.lat, e.latlng.lng);
});

async function setDraftLocation(lat: number, lng: number, label?: string) {
  if (!bounds.contains([lat, lng])) return toast("Escolha um local dentro de Criciúma ou Içara");
  draft.lat = lat;
  draft.lng = lng;
  draft.place = label || "Buscando endereço…";
  draftMarker?.remove();
  draftMarker = L.marker([lat, lng], {
    icon: L.divIcon({ className: "", iconSize: [30, 30], iconAnchor: [15, 30], html: '<div class="draft-pin">✚</div>' }),
    interactive: false,
  }).addTo(map);
  if (body.dataset.view === "create") showCreate();
  if (!label) {
    draft.place = await reverseGeocode(lat, lng);
    const el = document.getElementById("loc-label");
    if (el) el.textContent = "📍 " + draft.place;
  }
}

async function reverseGeocode(lat: number, lng: number) {
  try {
    const r = await (
      await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=pt-BR&lat=${lat}&lon=${lng}`)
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
  readForm();
  if (!me) return;
  const title = draft.title.trim();
  if (!title) return toast("Dê um nome para a tarefa");
  if (draft.kind === "mission" && draft.lat === undefined) return toast("Missão no mapa precisa de um local");
  const toPartner = draft.forPartner && linked && partner;
  const dueIso = draft.due ? new Date(draft.due).toISOString() : null;
  if (dueIso && +new Date(dueIso) < Date.now()) return toast("O prazo já passou");
  const btn = $<HTMLButtonElement>("#b-send");
  btn.disabled = true;
  const { data, error } = await sb
    .from("items")
    .insert({
      kind: draft.kind,
      assigned_to: toPartner ? partner!.id : me.id,
      title,
      note: draft.note.trim(),
      category: draft.category,
      lat: draft.lat ?? null,
      lng: draft.lng ?? null,
      place: draft.lat !== undefined ? draft.place : "",
      reward: toPartner ? draft.reward : "",
      due_at: dueIso,
    })
    .select()
    .single();
  btn.disabled = false;
  if (error) return toast("Não foi possível enviar. Verifique a internet.");
  const it = data as Item;
  items = [it, ...items.filter((i) => i.id !== it.id)];
  draft = emptyDraft();
  draftMarker?.remove();
  draftMarker = null;
  closeSheet();
  afterItemsChange();
  toast(toPartner ? `Enviado pra ${partnerName()} 🚀` : "Salvo ✓");
  if (dueIso && !toPartner) ensureNotifPermission();
}

/* ---------- casal / perfil ---------- */
async function showProfile() {
  const doneByMe = items.filter((i) => forMe(i) && i.status === "done" && i.created_by !== me?.id).length;
  const doneByPartner = items.filter((i) => i.assigned_to === partner?.id && i.status === "done").length;
  const pts = doneByMe * POINTS;
  const rank = pts >= 2000 ? "Lenda do Bairro" : pts >= 1000 ? "Parceiro(a) de Elite" : pts >= 500 ? "Amor Confiável" : pts >= 200 ? "Recruta Dedicado(a)" : "Novato(a)";
  const perm = await notifPermission();
  const exact = await exactAlarms();
  const coupleBox = linked
    ? `<div class="couple linked"><span class="avatar">${esc(initial(partnerName()))}</span><div><b>${esc(partnerName())}</b><small>@${esc(partner!.username)} · vinculados ❤</small></div>
       <button class="btn ghost sm" id="c-unlink">Desvincular</button></div>`
    : `${invites
        .map(
          (v) =>
            `<div class="couple invite"><span class="avatar">${esc(initial(v.display_name || v.username))}</span><div><b>${esc(v.display_name || v.username)}</b><small>@${esc(v.username)} quer vincular com você</small></div>
             <button class="btn primary sm" data-accept="${esc(v.username)}">Aceitar</button></div>`,
        )
        .join("")}
      ${partner && !linked ? `<p class="muted">⏳ Esperando <b>@${esc(partner.username)}</b> adicionar você (<b>@${esc(me!.username)}</b>) de volta.</p>` : ""}
      ${!partner && !invites.length ? `<p class="muted">Vincule com o usuário do seu amor para um ver as tarefas do outro. Seu usuário é <b>@${esc(me?.username || "")}</b>.</p>` : ""}
      <label>Usuário do seu amor<input id="c-user" maxlength="20" autocapitalize="none" placeholder="ex.: lucas" value="${esc(partner?.username || "")}"></label>
      <button class="btn primary block" id="c-link">Vincular</button>`;

  openSheet(
    "profile",
    `<h3>Casal</h3>
    <div class="me-row"><span class="avatar">${esc(initial(me?.display_name || me?.username || "?"))}</span>
      <div><b>${esc(me?.display_name || "")}</b><small>@${esc(me?.username || "")}</small></div></div>
    ${coupleBox}
    <div class="stats">
      <div><b>${pts}</b><small>meus pontos ❤</small></div>
      <div><b>${doneByMe}</b><small>que cumpri</small></div>
      <div><b>${doneByPartner}</b><small>que ${esc(partnerName())} cumpriu</small></div>
    </div>
    <div class="rank">Patente: <b>${rank}</b></div>
    <div class="lbl">Notificações</div>
    <div class="notif-box">
      <div>${perm === "granted" ? `${ic("bell")} Notificações ligadas` : `${ic("warning")} Notificações desligadas`}</div>
      ${perm !== "granted" ? '<button class="btn primary sm" id="n-perm">Ativar notificações</button>' : ""}
      ${native ? `<div>${exact ? `${ic("clock")} Lembretes no horário exato` : `${ic("warning")} Lembretes podem atrasar`}</div>${exact ? "" : '<button class="btn ghost sm" id="n-exact">Permitir alarmes exatos</button>'}` : '<p class="hint">Na versão web os lembretes agendados só funcionam no app Android.</p>'}
      <button class="btn ghost sm" id="n-test">Testar notificação</button>
    </div>
    <div class="lbl">Sons</div>
    <div class="notif-box">
      <button class="btn ghost sm" id="s-toggle">${soundOn() ? `${ic("speaker-high")} Efeitos sonoros ligados` : `${ic("speaker-slash")} Efeitos sonoros desligados`}</button>
      <div class="sfx-row">
        <button class="chip" data-sfx="new">Nova missão</button><button class="chip" data-sfx="done">Cumprida</button>
        <button class="chip" data-sfx="arrive">Chegou</button><button class="chip" data-sfx="notif_reminder">Lembrete</button>
      </div>
    </div>
    <label>Seu nome<input id="p-name" maxlength="40" value="${esc(me?.display_name || "")}"></label>
    <button class="btn ghost block" id="p-save">Salvar nome</button>
    <button class="btn ghost danger block" id="p-out">Sair da conta</button>`,
  );

  document.getElementById("c-link")?.addEventListener("click", async () => {
    const u = $<HTMLInputElement>("#c-user").value.trim().toLowerCase();
    if (!u) return toast("Digite o usuário");
    await linkWith(u);
  });
  body.querySelectorAll<HTMLButtonElement>("[data-accept]").forEach((b) => b.addEventListener("click", () => linkWith(b.dataset.accept!)));
  document.getElementById("c-unlink")?.addEventListener("click", async () => {
    if (!confirm(`Desvincular de ${partnerName()}?`)) return;
    await sb.rpc("unlink_partner");
    await loadProfiles();
    showProfile();
  });
  document.getElementById("n-perm")?.addEventListener("click", async () => {
    await notifPermission(true);
    showProfile();
  });
  document.getElementById("n-exact")?.addEventListener("click", () => exactAlarms(true));
  $("#s-toggle").onclick = () => {
    setSound(!soundOn());
    showProfile();
    play("tap");
  };
  body.querySelectorAll<HTMLButtonElement>("[data-sfx]").forEach((b) => b.addEventListener("click", () => play(b.dataset.sfx as Parameters<typeof play>[0])));
  $("#n-test").onclick = async () => {
    await ensureNotifPermission();
    notifyNow("💞 Missões a Dois", "As notificações estão funcionando!");
  };
  $("#p-save").onclick = async () => {
    const n = $<HTMLInputElement>("#p-name").value.trim();
    if (!n || !me) return;
    const { error } = await sb.from("profiles").update({ display_name: n }).eq("id", me.id);
    if (error) return toast("Não foi possível salvar");
    me.display_name = n;
    toast("Salvo ✓");
  };
  $("#p-out").onclick = logout;
}

async function linkWith(username: string) {
  const { data, error } = await sb.rpc("link_partner", { p_username: username });
  if (error) return toast("Erro ao vincular");
  const msg: Record<string, string> = {
    not_found: "Usuário não encontrado",
    self: "Esse é você 😅",
    waiting: `Pedido feito! Agora @${username} precisa adicionar você.`,
    linked: "Vinculados! ❤",
  };
  toast(msg[data as string] || "Ok");
  if (data === "linked") {
    play("link");
    buzz(true);
  }
  await loadProfiles();
  await loadItems();
  showProfile();
}

async function ensureNotifPermission() {
  const p = await notifPermission();
  if (p !== "granted") await notifPermission(true);
  if (native && !(await exactAlarms())) toast("Dica: em Casal, permita 'alarmes exatos' para lembretes no horário certo");
}

/* ================= utilidades ================= */
let toastTimer: number | undefined;
function toast(msg: string) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.add("hidden"), 3400);
}
function openExternal(url: string) {
  if (native) location.href = url;
  else window.open(url, "_blank");
}
function buzz(strong = false) {
  if (native) Haptics.impact({ style: strong ? ImpactStyle.Heavy : ImpactStyle.Light }).catch(() => {});
  else navigator.vibrate?.(strong ? [60, 40, 120] : 30);
}
$("#btn-locate").onclick = () => {
  if (pos) map.flyTo([pos.lat, pos.lng], 16, { duration: 0.6 });
  else toast("Buscando sua localização…");
};
$("#btn-city").onclick = () => {
  cityIdx = (cityIdx + 1) % CITIES.length;
  const c = CITIES[cityIdx];
  map.flyTo([c.lat, c.lng], c.zoom, { duration: 0.8 });
  toast(c.name);
};

/* ================= início ================= */
initSfx();
const TAB_ICONS: Record<string, string> = { map: "map-trifold", list: "list-checks", create: "plus", feed: "lightning", profile: "heart" };
document.querySelectorAll<HTMLElement>("#tabbar .tab").forEach((t) => (t.querySelector("i")!.innerHTML = ic(TAB_ICONS[t.dataset.sheet!])));
$("#btn-locate").innerHTML = ic("crosshair");
$("#btn-city").innerHTML = ic("arrows-left-right");
$("#score").innerHTML = `${ic("heart")} <span>0</span>`;
// clique suave em botões (o abrir/fechar de abas tem som próprio)
document.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (b && !b.closest("#tabbar") && !b.dataset.sfx && !b.dataset.act && !b.dataset.check && b.id !== "s-toggle") play("tap");
});
let started = false;
async function enterApp() {
  $("#auth").classList.add("hidden");
  $("#app").classList.remove("hidden");
  map.invalidateSize();
  await loadProfiles();
  await loadItems();
  subscribe();
  tellRunner("seen", {});
  if (!started) {
    started = true;
    startGeo();
    await setupNotifications();
    setTimeout(() => ensureNotifPermission(), 1500);
  }
  if (invites.length) toast("Você tem um convite de casal! Toque em Casal ❤");
  else if (!linked) setTimeout(() => showProfile(), 400);
}

if (native) {
  App.addListener("resume", async () => {
    if (!me) return;
    await loadProfiles();
    await loadItems();
    tellRunner("seen", {});
  });
  LocalNotifications.addListener("localNotificationActionPerformed", (a) => {
    const id = a.notification.extra?.itemId;
    if (id) setTimeout(() => openItem(id), 600);
  });
}

(async () => {
  const { data } = await sb.auth.getSession();
  if (data.session) await enterApp();
  else showAuth();
})();

if ("serviceWorker" in navigator && !native && location.protocol === "https:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
