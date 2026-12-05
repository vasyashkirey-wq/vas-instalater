// Журнал змін програми: хто, коли й що змінив. Бачать власник і партнер (Гроші → Журнал).
// Пишуть сервер програми, форма на сайті й сторінка кошторису для клієнта.
// Помилка запису в журнал ніколи не зупиняє саму дію.
export async function audit(db, who, action, entity, entityId, text, data) {
  try {
    await db.prepare("INSERT INTO audit_log(user_id, user_name, action, entity, entity_id, text, data) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(who && who.id ? who.id : null, (who && who.name) || "—", action, entity || null, entityId ?? null, String(text).slice(0, 600), data ? JSON.stringify(data) : null)
      .run();
  } catch (e) {
    console.log("audit failed", e && e.message);
  }
}

// "2026-12-05T14:30" / "2026-12-05 13:30:00" → "05.12. 14:30"
export function shortWhen(s) {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  return m ? `${m[3]}.${m[2]}.${m[4] ? ` ${m[4]}:${m[5]}` : ""}` : "—";
}

export const kc = (n) => Math.round(Number(n) || 0).toLocaleString("cs-CZ").replace(/[\u00a0\u202f]/g, " ") + " Kč";
