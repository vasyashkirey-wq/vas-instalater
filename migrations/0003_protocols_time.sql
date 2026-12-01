-- Протоколи тлакових зкоушок, облік часу й витрат по заявці
ALTER TABLE jobs ADD COLUMN protocols TEXT NOT NULL DEFAULT '[]';
ALTER TABLE jobs ADD COLUMN time_log TEXT NOT NULL DEFAULT '[]';
ALTER TABLE jobs ADD COLUMN costs TEXT NOT NULL DEFAULT '[]';
