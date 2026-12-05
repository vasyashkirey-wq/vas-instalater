-- Розрахунки як проєкти: зберігаються в базі, привʼязані до заявки й клієнта, їх бачить уся команда.
-- data — стан калькулятора (JSON), report — знімок документа «Technická zpráva – výpočet» для клієнта (JSON, чеською).
CREATE TABLE IF NOT EXISTS calcs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  job_id INTEGER,
  client_id INTEGER,
  data TEXT NOT NULL,
  report TEXT,
  report_at TEXT,
  report_by INTEGER,
  public_token TEXT UNIQUE,
  ver INTEGER NOT NULL DEFAULT 1,           -- росте з кожним збереженням: дві людини не перезапишуть одна одну
  created_by INTEGER,
  updated_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS calcs_job ON calcs(job_id);
CREATE INDEX IF NOT EXISTS calcs_client ON calcs(client_id);
