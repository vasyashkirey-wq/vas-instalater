-- Паспортні дані моделей (котли, бойлери, колектори), знайдені пошуком в інтернеті — кеш на 90 днів
CREATE TABLE IF NOT EXISTS specs (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
