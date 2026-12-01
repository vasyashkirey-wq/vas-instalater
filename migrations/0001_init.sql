-- Váš Instalatér — база програми (Cloudflare D1)
-- Застосувати: npx wrangler d1 migrations apply vas-instalater --remote

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  login TEXT NOT NULL UNIQUE,          -- телефон або e-mail у нижньому регістрі, лише цифри для телефону
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'master', -- owner | partner | master
  color TEXT NOT NULL DEFAULT '#1D5FA8',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE invites (
  token TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  name TEXT,
  phone TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  used_by INTEGER REFERENCES users(id)
);

CREATE TABLE clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT,
  phone_digits TEXT,
  email TEXT,
  address TEXT,
  note TEXT,
  lang TEXT DEFAULT 'cz',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX clients_phone ON clients(phone_digits);

CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'manual', -- web | manual
  status TEXT NOT NULL DEFAULT 'new',    -- new | planned | done | paid | cancel
  title TEXT,
  description TEXT,
  address TEXT,
  preferred TEXT,
  start_at TEXT,                          -- 'YYYY-MM-DDTHH:MM' місцевий час
  worker_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  urgent INTEGER NOT NULL DEFAULT 0,
  items TEXT NOT NULL DEFAULT '[]',       -- рядки кошторису [{kind,name,unit,price,qty}]
  work_total INTEGER NOT NULL DEFAULT 0,
  mat_total INTEGER NOT NULL DEFAULT 0,
  note TEXT,                              -- гарантія / примітка в акті
  voice_note TEXT,
  invoice_no TEXT,
  paid_method TEXT,
  paid_at TEXT,
  done_at TEXT,
  public_token TEXT UNIQUE,
  page TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX jobs_start ON jobs(start_at);
CREATE INDEX jobs_status ON jobs(status);

CREATE TABLE photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                     -- client | before | after | sign | receipt
  r2_key TEXT NOT NULL,
  content_type TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE catalog (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                     -- work | mat
  category TEXT,
  name TEXT NOT NULL,
  name_cz TEXT,                           -- як писати в документах для клієнта
  unit TEXT NOT NULL DEFAULT 'шт',
  price INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE stock (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_cz TEXT,
  unit TEXT NOT NULL DEFAULT 'шт',
  qty REAL NOT NULL DEFAULT 0,
  min_qty REAL NOT NULL DEFAULT 0,
  place TEXT NOT NULL DEFAULT 'car',      -- car | store
  price INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE equipment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  installed_at TEXT,
  warranty_until TEXT,
  service_every_months INTEGER,           -- як часто нагадувати про сервіс
  next_service TEXT,
  reminded_at TEXT
);

CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

INSERT INTO settings(key, value) VALUES ('invoice_seq', '0');
