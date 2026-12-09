/**
 * Lembretes de uma tarefa com prazo (due):
 *  - 5 dias antes até a véspera: 1 por dia, às 09:00
 *  - no dia: de 2 em 2 horas (08h, 10h, 12h…) até 1h antes do prazo
 *  - última hora: 60, 45, 30 e 15 min antes, e na hora
 * Mesma regra é usada em public/runners/background.js (mantenha as duas iguais).
 */
export interface Reminder {
  at: Date;
  label: string;
}

export function reminderTimes(due: Date, now = new Date()): Reminder[] {
  const out: Reminder[] = [];
  const dueMs = due.getTime();
  const lastHour = dueMs - 60 * 60_000;

  for (let d = 5; d >= 1; d--) {
    const t = new Date(due);
    t.setDate(t.getDate() - d);
    t.setHours(9, 0, 0, 0);
    if (t.getTime() < lastHour) out.push({ at: t, label: d === 1 ? "É amanhã!" : `Faltam ${d} dias` });
  }

  const day = new Date(due);
  for (let h = 8; h <= 22; h += 2) {
    day.setHours(h, 0, 0, 0);
    if (day.getTime() < lastHour) {
      const hh = due.getHours().toString().padStart(2, "0");
      const mm = due.getMinutes().toString().padStart(2, "0");
      out.push({ at: new Date(day), label: `Hoje às ${hh}:${mm}` });
    }
  }

  for (const m of [60, 45, 30, 15]) out.push({ at: new Date(dueMs - m * 60_000), label: `Faltam ${m} min` });
  out.push({ at: new Date(dueMs), label: "É agora!" });

  return out.filter((r) => r.at.getTime() > now.getTime());
}

/** id numérico estável (Android exige int32) para o lembrete i de um item. */
export function reminderId(itemId: string, i: number) {
  let h = 0;
  for (const c of itemId) h = (h * 31 + c.charCodeAt(0)) | 0;
  return (Math.abs(h) % 200_000) * 40 + i + 1; // 1 .. 8.000.000
}
export const REMINDER_ID_MAX = 8_000_001;
