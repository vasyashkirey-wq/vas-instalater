-- Службові ключі сервера (ключі сповіщень). Окремо від settings, щоб не потрапляли в програму на телефоні
CREATE TABLE IF NOT EXISTS server_keys (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
