CREATE TABLE room_presence (
 room_id TEXT NOT NULL,
 player_id TEXT NOT NULL,
 last_seen INTEGER NOT NULL,
 PRIMARY KEY (room_id, player_id)
);
--> statement-breakpoint
CREATE INDEX room_presence_last_seen ON room_presence (last_seen);
