-- When the business was given its name on purpose. NULL while it still has the
-- one taken from the sign-up email, which saving that same name also ends.
ALTER TABLE merchants ADD COLUMN named_at TEXT;

-- Existing rows: renamed once, created without an email, or given another name.
UPDATE merchants SET named_at = updated_at
WHERE email IS NULL
   OR updated_at <> created_at
   OR name <> CASE WHEN instr(email, '@') > 1 THEN substr(email, 1, instr(email, '@') - 1) ELSE 'Seller' END;
