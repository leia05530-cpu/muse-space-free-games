DROP TABLE entry_details;
--> statement-breakpoint
DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT '其他',
  platforms TEXT NOT NULL DEFAULT '',
  worth_cents INTEGER,
  description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  claim_url TEXT NOT NULL DEFAULT '',
  image_blob_key TEXT,
  image_source_url TEXT,
  starts_at INTEGER,
  ends_at INTEGER,
  ends_approx INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'active',
  seen_in_latest INTEGER NOT NULL DEFAULT 1,
  claimed INTEGER NOT NULL DEFAULT 0,
  claimed_at INTEGER,
  ignored INTEGER NOT NULL DEFAULT 0,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX games_source_external ON games (source, external_id);
