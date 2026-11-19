CREATE TABLE rooms (
 id TEXT PRIMARY KEY NOT NULL,
 data TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL,
 private INTEGER NOT NULL DEFAULT 1,
 language INTEGER NOT NULL DEFAULT 0,
 population INTEGER NOT NULL DEFAULT 0,
 slots INTEGER NOT NULL DEFAULT 8
);
--> statement-breakpoint
CREATE INDEX rooms_matchmaking ON rooms (private, language, updated_at);
--> statement-breakpoint
CREATE TABLE reports (
 id TEXT PRIMARY KEY NOT NULL,
 data TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
