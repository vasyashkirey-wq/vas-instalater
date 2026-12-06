-- Пропозиція у 2–3 варіантах (напр. газовий котел / тепловий насос, економ / стандарт): клієнт обирає один за посиланням і підписує.
-- variants — JSON [{ id, name, note, items, work_total, mat_total }]; quote_variant — назва варіанта, який клієнт обрав.
ALTER TABLE jobs ADD COLUMN variants TEXT;
ALTER TABLE jobs ADD COLUMN quote_variant TEXT;
