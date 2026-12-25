import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const games = sqliteTable(
  "games",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    source: text("source", { enum: ["gamerpower", "epic", "manual"] }).notNull(),
    externalId: text("external_id").notNull(),
    title: text("title").notNull(),
    platform: text("platform").notNull().default("其他"),
    platforms: text("platforms").notNull().default(""),
    worthCents: integer("worth_cents"),
    description: text("description").notNull().default(""),
    instructions: text("instructions").notNull().default(""),
    claimUrl: text("claim_url").notNull().default(""),
    imageBlobKey: text("image_blob_key"),
    imageSourceUrl: text("image_source_url"),
    startsAt: integer("starts_at", { mode: "timestamp_ms" }),
    endsAt: integer("ends_at", { mode: "timestamp_ms" }),
    endsApprox: integer("ends_approx").notNull().default(0),
    state: text("state", { enum: ["active", "upcoming"] }).notNull().default("active"),
    seenInLatest: integer("seen_in_latest").notNull().default(1),
    claimed: integer("claimed").notNull().default(0),
    claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
    ignored: integer("ignored").notNull().default(0),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("games_source_external").on(t.source, t.externalId)],
);
