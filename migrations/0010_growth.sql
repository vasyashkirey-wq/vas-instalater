-- Звідки клієнт, záloha і dobropis, фото й відгуки з програми на сайт

-- Звідки прийшла заявка: web | google | google_ads | meta | seznam | referral | repeat | offline | other (NULL — не вказано)
ALTER TABLE jobs ADD COLUMN lead_src TEXT;
-- Подробиці з посилання реклами (utm_campaign тощо) і сайт, з якого прийшли, — JSON
ALTER TABLE jobs ADD COLUMN lead_info TEXT;

-- Zálohová faktura: одна záloha на заявку, своя нумерація ZF<рік><номер>
ALTER TABLE jobs ADD COLUMN deposit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN deposit_no TEXT;
ALTER TABLE jobs ADD COLUMN deposit_at TEXT;
ALTER TABLE jobs ADD COLUMN deposit_due TEXT;
ALTER TABLE jobs ADD COLUMN deposit_paid_at TEXT;
ALTER TABLE jobs ADD COLUMN deposit_method TEXT;
ALTER TABLE jobs ADD COLUMN deposit_paid_by INTEGER;
ALTER TABLE jobs ADD COLUMN deposit_cash_handed_at TEXT;
ALTER TABLE jobs ADD COLUMN deposit_cash_handed_to INTEGER;
-- Скільки клієнт заплатив при остаточній оплаті (сума фактури мінус záloha і dobropisy на той момент)
ALTER TABLE jobs ADD COLUMN paid_amount INTEGER;

-- Dobropisy (opravné doklady) до виданої фактури: зменшують суму, яку клієнт винен; якщо вже заплатив — гроші повертаються
CREATE TABLE IF NOT EXISTS credit_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  no TEXT NOT NULL,
  amount INTEGER NOT NULL,                -- на скільки зменшується фактура, Kč
  reason TEXT NOT NULL,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  refund_at TEXT,                         -- коли гроші повернули клієнту (якщо фактура вже була оплачена)
  refund_amount INTEGER,                  -- скільки повернули
  refund_method TEXT,
  refund_by INTEGER
);
CREATE INDEX IF NOT EXISTS credit_notes_job ON credit_notes(job_id);

-- Фото «до/після» і відгуки для сайту. Згоду дає сам клієнт на сторінці свого акту; власник вирішує, що показати.
CREATE TABLE IF NOT EXISTS showcase (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                     -- work (фото до/після) | review (відгук)
  consent_at TEXT,                        -- коли клієнт дав згоду на публікацію; NULL — згоди немає або її відкликано
  stars INTEGER,                          -- відгук: оцінка 1–5
  text TEXT,                              -- відгук: текст, як написав клієнт (не редагується)
  name TEXT,                              -- відгук: підпис, напр. «Jana N.»
  title_cz TEXT,                          -- робота: назва для сайту трьома мовами
  title_ua TEXT,
  title_en TEXT,
  area TEXT,                              -- район (Praha 5) — без адреси
  photo_before INTEGER,
  photo_after INTEGER,
  status TEXT NOT NULL DEFAULT 'new',     -- new (чекає рішення) | published | hidden
  published_at TEXT,
  published_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS showcase_job_kind ON showcase(job_id, kind);
CREATE INDEX IF NOT EXISTS showcase_status ON showcase(status);
