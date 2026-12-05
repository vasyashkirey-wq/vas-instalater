-- Контроль власника, каса, зарплата, виїзди, вихідні, витрати фірми, підтвердження кошторису, боржники

-- Журнал змін: хто, коли й що змінив (бачать власник і партнер)
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  user_id INTEGER,
  user_name TEXT,
  action TEXT NOT NULL,                   -- job.create, job.update, job.delete, cash.handover, stock.qty …
  entity TEXT,                            -- job | client | catalog | stock | team | settings | expense | payout | cash
  entity_id INTEGER,
  text TEXT NOT NULL,                     -- коротко українською
  data TEXT                               -- службове (напр. попередня кількість на складі)
);
CREATE INDEX IF NOT EXISTS audit_log_entity ON audit_log(entity, entity_id);

-- Кошик: видалена заявка 30 днів чекає, поки її не відновлять
ALTER TABLE jobs ADD COLUMN deleted_at TEXT;
ALTER TABLE jobs ADD COLUMN deleted_by INTEGER;
-- Виїзд: «Їду» (і коли буде), «На місці»
ALTER TABLE jobs ADD COLUMN onway_at TEXT;
ALTER TABLE jobs ADD COLUMN eta TEXT;
ALTER TABLE jobs ADD COLUMN arrived_at TEXT;
-- Каса: хто взяв гроші й коли готівку здали власнику
ALTER TABLE jobs ADD COLUMN paid_by INTEGER;
ALTER TABLE jobs ADD COLUMN cash_handed_at TEXT;
ALTER TABLE jobs ADD COLUMN cash_handed_to INTEGER;
-- Клієнт підтвердив кошторис за посиланням
ALTER TABLE jobs ADD COLUMN quote_accepted_at TEXT;
ALTER TABLE jobs ADD COLUMN quote_accepted_name TEXT;
ALTER TABLE jobs ADD COLUMN quote_accepted_total INTEGER;
ALTER TABLE jobs ADD COLUMN quote_signature TEXT;
-- Нагадування про оплату й прохання про відгук
ALTER TABLE jobs ADD COLUMN pay_reminded_at TEXT;
ALTER TABLE jobs ADD COLUMN pay_reminders INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN review_asked_at TEXT;
CREATE INDEX IF NOT EXISTS jobs_worker_day ON jobs(worker_id, start_at);

-- Оплата праці: none | hour (Kč за годину) | percent (% від робіт); field = їздить на виклики (місця онлайн-запису)
ALTER TABLE users ADD COLUMN pay_type TEXT NOT NULL DEFAULT 'none';
ALTER TABLE users ADD COLUMN pay_rate REAL NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN field INTEGER NOT NULL DEFAULT 1;

-- Вихідні й відпустки (цілі дні, обидві дати включно)
CREATE TABLE IF NOT EXISTS absences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS absences_dates ON absences(date_to, date_from);

-- Витрати фірми поза заявками (пальне, інструмент, страхування…)
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  category TEXT NOT NULL,
  amount INTEGER NOT NULL,
  note TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS expenses_day ON expenses(day);

-- Виплати зарплати
CREATE TABLE IF NOT EXISTS payouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,                    -- за який місяць, YYYY-MM
  amount INTEGER NOT NULL,
  note TEXT,
  paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by INTEGER
);
CREATE INDEX IF NOT EXISTS payouts_month ON payouts(month);
