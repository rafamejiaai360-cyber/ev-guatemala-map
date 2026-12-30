-- Migración: color y nombre del auto en la cuenta de cada usuario (dic 2026).
-- Correr UNA vez por base (staging y prod); volver a correrla da error
-- "duplicate column", que es inofensivo. Sin las columnas, la app guarda el
-- color y el nombre solo en el teléfono y nada se rompe.
ALTER TABLE users ADD COLUMN car_color TEXT;
ALTER TABLE users ADD COLUMN car_name TEXT;
