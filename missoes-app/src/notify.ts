import { Capacitor } from "@capacitor/core";
import { LocalNotifications, type LocalNotificationSchema } from "@capacitor/local-notifications";
import { BackgroundRunner } from "@capacitor/background-runner";
import { REMINDER_ID_MAX, reminderId, reminderTimes } from "./reminders";
import type { Item } from "./supabase";

const native = Capacitor.isNativePlatform();
const RUNNER = "br.sc.missoesadois.bg";

export async function setupNotifications() {
  if (!native) return;
  try {
    // canais antigos (sem som próprio): o Android não deixa trocar o som de um canal existente
    await LocalNotifications.deleteChannel({ id: "lembretes" }).catch(() => {});
    await LocalNotifications.deleteChannel({ id: "atividade" }).catch(() => {});
    await LocalNotifications.createChannel({
      id: "lembretes_v2",
      name: "Lembretes de tarefas",
      sound: "notif_reminder.wav",
      description: "Avisos antes do prazo das tarefas",
      importance: 5,
      visibility: 1,
      vibration: true,
    });
    await LocalNotifications.createChannel({
      id: "atividade_v2",
      name: "Atividade do casal",
      sound: "notif_activity.wav",
      description: "Quando seu amor cria, aceita ou conclui algo",
      importance: 4,
      visibility: 1,
      vibration: true,
    });
  } catch {}
}

export async function notifPermission(ask = false): Promise<"granted" | "denied" | "prompt"> {
  if (native) {
    const p = ask ? await LocalNotifications.requestPermissions() : await LocalNotifications.checkPermissions();
    return p.display === "granted" ? "granted" : p.display === "denied" ? "denied" : "prompt";
  }
  if (!("Notification" in window)) return "denied";
  if (ask && Notification.permission === "default") await Notification.requestPermission();
  return Notification.permission === "default" ? "prompt" : (Notification.permission as "granted" | "denied");
}

export async function exactAlarms(ask = false): Promise<boolean> {
  if (!native) return true;
  try {
    const s = await LocalNotifications.checkExactNotificationSetting();
    if (s.exact_alarm === "granted") return true;
    if (ask) await LocalNotifications.changeExactNotificationSetting();
    return false;
  } catch {
    return true;
  }
}

let evtId = 900_000_000;
/** Notificação imediata (atividade do casal). */
export async function notifyNow(title: string, body: string) {
  if (native) {
    await LocalNotifications.schedule({
      notifications: [{ id: evtId++, title, body, channelId: "atividade_v2", sound: "notif_activity.wav", smallIcon: "ic_stat_heart" }],
    }).catch(() => {});
  } else if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(title, { body, icon: "./icon.svg" });
    } catch {}
  }
}

/** Reagenda todos os lembretes das tarefas com prazo atribuídas a mim. */
export async function syncReminders(items: Item[], myId: string) {
  const mine = items.filter((i) => i.assigned_to === myId && i.status !== "done" && i.due_at);
  if (!native) return countReminders(mine);
  try {
    const pending = await LocalNotifications.getPending();
    const old = pending.notifications.filter((n) => n.id < REMINDER_ID_MAX);
    if (old.length) await LocalNotifications.cancel({ notifications: old.map((n) => ({ id: n.id })) });

    const list: (LocalNotificationSchema & { schedule: { at: Date } })[] = [];
    for (const it of mine) {
      const times = reminderTimes(new Date(it.due_at!));
      times.forEach((r, i) =>
        list.push({
          id: reminderId(it.id, i),
          title: `⏰ ${it.title}`,
          body: `${r.label}${it.note ? " · " + it.note : ""}`,
          channelId: "lembretes_v2",
          sound: "notif_reminder.wav",
          smallIcon: "ic_stat_heart",
          schedule: { at: r.at, allowWhileIdle: true },
          extra: { itemId: it.id },
        }),
      );
    }
    // Android limita ~500 alarmes por app: mantém os mais próximos
    list.sort((a, b) => +a.schedule.at - +b.schedule.at);
    const capped = list.slice(0, 400);
    if (capped.length) await LocalNotifications.schedule({ notifications: capped });
    // avisa o serviço de 2º plano quais tarefas já estão com lembretes armados
    tellRunner("armed", { armed: Object.fromEntries(mine.map((i) => [i.id, i.due_at])) });
  } catch (e) {
    console.warn("lembretes", e);
  }
  return countReminders(mine);
}

function countReminders(mine: Item[]) {
  return mine.reduce((n, it) => n + reminderTimes(new Date(it.due_at!)).length, 0);
}

export function tellRunner(event: string, details: Record<string, unknown>) {
  if (!native) return;
  BackgroundRunner.dispatchEvent({ label: RUNNER, event, details }).catch(() => {});
}
