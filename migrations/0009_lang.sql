-- The language of the app for each person: 'uk' (Ukrainian) or 'cs' (Czech), the same on every phone
ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'uk';
