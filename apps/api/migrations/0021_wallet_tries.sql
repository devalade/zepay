-- The same count for live mobile money payments, kept apart from cards.
ALTER TABLE card_tries ADD COLUMN method TEXT NOT NULL DEFAULT 'card';
