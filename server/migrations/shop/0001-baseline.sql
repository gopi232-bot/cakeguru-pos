-- 0001 baseline: the shop's database as it was on 6 Dec 2026 (BakeWise service worker cg-v122).
-- Those tables are built by server/db.js and by the modules' own CREATE TABLE IF NOT EXISTS lines
-- (backup.js, lockouts.js, outside.js, finance-workspace.js, sync-site.js, index.js). That code is frozen:
-- it is never changed to alter a table again. Every later change is a new numbered file in this folder.
-- This file changes nothing, so existing shops and new ones both start at version 1 with the same tables.
SELECT 1;
