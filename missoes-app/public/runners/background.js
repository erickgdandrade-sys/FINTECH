// Serviço em 2º plano (Capacitor Background Runner). Roda ~a cada 15 min com o app fechado.
// Busca o que o parceiro fez desde a última olhada e mostra notificação;
// também arma lembretes próximos de tarefas que o app ainda não agendou.

function kvGet(k) { try { const r = CapacitorKV.get(k); return r && r.value ? r.value : null; } catch (e) { return null; } }
function kvSet(k, v) { CapacitorKV.set(k, String(v)); }

function reminderTimes(due, now) {
  const out = [];
  const dueMs = due.getTime();
  const lastHour = dueMs - 3600000;
  for (let d = 5; d >= 1; d--) {
    const t = new Date(due); t.setDate(t.getDate() - d); t.setHours(9, 0, 0, 0);
    if (t.getTime() < lastHour) out.push({ at: t, label: d === 1 ? "É amanhã!" : "Faltam " + d + " dias" });
  }
  const day = new Date(due);
  for (let h = 8; h <= 22; h += 2) {
    day.setHours(h, 0, 0, 0);
    if (day.getTime() < lastHour) {
      const hh = String(due.getHours()).padStart(2, "0"), mm = String(due.getMinutes()).padStart(2, "0");
      out.push({ at: new Date(day), label: "Hoje às " + hh + ":" + mm });
    }
  }
  [60, 45, 30, 15].forEach(function (m) { out.push({ at: new Date(dueMs - m * 60000), label: "Faltam " + m + " min" }); });
  out.push({ at: new Date(dueMs), label: "É agora!" });
  return out.filter(function (r) { return r.at.getTime() > now.getTime(); });
}
function reminderId(itemId, i) {
  let h = 0;
  for (let k = 0; k < itemId.length; k++) h = (h * 31 + itemId.charCodeAt(k)) | 0;
  return (Math.abs(h) % 200000) * 40 + i + 1;
}

addEventListener("auth", (resolve, reject, args) => {
  try {
    kvSet("url", args.url); kvSet("key", args.key); kvSet("refresh", args.refresh);
    kvSet("uid", args.uid); kvSet("lastSeen", args.lastSeen || new Date().toISOString());
    resolve();
  } catch (e) { reject(e); }
});
addEventListener("logout", (resolve) => { ["refresh", "uid", "armed"].forEach((k) => CapacitorKV.remove(k)); resolve(); });
addEventListener("seen", (resolve) => { kvSet("lastSeen", new Date().toISOString()); resolve(); });
addEventListener("armed", (resolve, reject, args) => { kvSet("armed", JSON.stringify(args.armed || {})); resolve(); });
addEventListener("names", (resolve, reject, args) => { kvSet("partnerName", args.partnerName || ""); resolve(); });

addEventListener("checkIn", async (resolve, reject) => {
  try {
    const url = kvGet("url"), key = kvGet("key"), refresh = kvGet("refresh"), uid = kvGet("uid");
    if (!url || !refresh || !uid) return resolve();

    const tk = await fetch(url + "/auth/v1/token?grant_type=refresh_token", {
      method: "POST", headers: { "Content-Type": "application/json", apikey: key },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    if (!tk.ok) return resolve();
    const sess = await tk.json();
    kvSet("refresh", sess.refresh_token);
    const h = { apikey: key, Authorization: "Bearer " + sess.access_token };

    const partner = kvGet("partnerName") || "Seu amor";
    const lastSeen = kvGet("lastSeen") || new Date(Date.now() - 3600000).toISOString();
    const q = url + "/rest/v1/items?select=*&or=(created_by.eq." + uid + ",assigned_to.eq." + uid + ")" +
      "&updated_at=gt." + encodeURIComponent(lastSeen) + "&order=updated_at.asc&limit=50";
    const res = await fetch(q, { headers: h });
    const items = res.ok ? await res.json() : [];
    const now = new Date();
    const notes = [];
    let maxSeen = lastSeen;
    items.forEach(function (it) {
      if (it.updated_at > maxSeen) maxSeen = it.updated_at;
      if (!it.updated_by || it.updated_by === uid) return;
      const what = it.kind === "mission" ? "missão" : "tarefa";
      const isNew = Math.abs(new Date(it.updated_at) - new Date(it.created_at)) < 3000;
      let title, body;
      if (isNew) { title = "🎯 Nova " + what + " de " + partner; body = it.title + (it.note ? " — " + it.note : ""); }
      else if (it.status === "done") { title = "✅ " + partner + " concluiu"; body = it.title; }
      else if (it.status === "active") { title = "🫡 " + partner + " aceitou"; body = it.title; }
      else { title = "✏️ " + partner + " atualizou"; body = it.title; }
      notes.push({ id: 800000000 + Math.floor(Math.random() * 90000000), title: title, body: body, channelId: "atividade_v2", sound: "notif_activity.wav", smallIcon: "ic_stat_heart" });
    });
    if (notes.length > 5) {
      notes.splice(4, notes.length - 4, { id: 899999999, title: "💞 Novidades de " + partner, body: "Mais " + (notes.length - 4) + " atualizações. Abra o app!", channelId: "atividade_v2", sound: "notif_activity.wav", smallIcon: "ic_stat_heart" });
    }
    kvSet("lastSeen", maxSeen);

    // lembretes dos próximos 25 min para tarefas que o app ainda não armou
    let armed = {};
    try { armed = JSON.parse(kvGet("armed") || "{}"); } catch (e) {}
    const r2 = await fetch(url + "/rest/v1/items?select=id,title,note,due_at&assigned_to=eq." + uid +
      "&status=neq.done&due_at=gt." + encodeURIComponent(now.toISOString()), { headers: h });
    const tasks = r2.ok ? await r2.json() : [];
    const horizon = now.getTime() + 25 * 60000;
    tasks.forEach(function (t) {
      if (armed[t.id] && new Date(armed[t.id]).getTime() === new Date(t.due_at).getTime()) return;
      reminderTimes(new Date(t.due_at), now).forEach(function (r, i) {
        if (r.at.getTime() <= horizon) {
          notes.push({ id: reminderId(t.id, i), title: "⏰ " + t.title, body: r.label + (t.note ? " · " + t.note : ""), scheduleAt: r.at, channelId: "lembretes_v2", sound: "notif_reminder.wav", smallIcon: "ic_stat_heart" });
        }
      });
    });

    if (notes.length) CapacitorNotifications.schedule(notes);
    resolve();
  } catch (e) {
    reject(e);
  }
});
