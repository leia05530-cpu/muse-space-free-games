import {
  defineAction,
  refreshData,
  refreshStatus,
  refreshStatusSchema,
  z,
  type ActionsModule,
  type Ctx,
} from "@hatch/space-sdk";
import { asc, eq, ne } from "drizzle-orm";
import * as schema from "./schema";

const REFRESH_KEY = "free-games";
const GP_URL = "https://www.gamerpower.com/api/giveaways?type=game&sort-by=date";
const EPIC_URL =
  "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN";

const gameSchema = z.object({
  id: z.number(),
  source: z.enum(["gamerpower", "epic", "manual"]),
  title: z.string(),
  platform: z.string(),
  platforms: z.string(),
  worthCents: z.number().nullable(),
  description: z.string(),
  instructions: z.string(),
  claimUrl: z.string(),
  imageUrl: z.string().nullable(),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  endsApprox: z.boolean(),
  state: z.enum(["active", "upcoming"]),
  seenInLatest: z.boolean(),
  claimed: z.boolean(),
  claimedAt: z.string().nullable(),
  ignored: z.boolean(),
});

export const Actions = {
  listGames: defineAction({
    description: "列出全部追踪中的免费游戏（含已领/未领状态）与上次刷新状态。",
    request: z.object({}),
    response: z.object({
      games: z.array(gameSchema),
      status: refreshStatusSchema,
      serverNow: z.string(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.games).orderBy(asc(schema.games.id));
      const games = await Promise.all(
        rows.map(async (r) => ({
          id: r.id,
          source: r.source,
          title: r.title,
          platform: r.platform,
          platforms: r.platforms,
          worthCents: r.worthCents,
          description: r.description,
          instructions: r.instructions,
          claimUrl: r.claimUrl,
          imageUrl: r.imageBlobKey ? await ctx.blobs.getUrl(r.imageBlobKey).catch(() => null) : null,
          startsAt: r.startsAt?.toISOString() ?? null,
          endsAt: r.endsAt?.toISOString() ?? null,
          endsApprox: r.endsApprox === 1,
          state: r.state,
          seenInLatest: r.seenInLatest === 1,
          claimed: r.claimed === 1,
          claimedAt: r.claimedAt?.toISOString() ?? null,
          ignored: r.ignored === 1,
        })),
      );
      return { games, status: await refreshStatus(ctx, REFRESH_KEY), serverNow: new Date().toISOString() };
    },
  }),

  refreshGames: defineAction({
    description: "从 GamerPower 与 Epic 官方接口拉取最新限免游戏并合并保存，保留已领标记。",
    request: z.object({}),
    response: z.object({ status: refreshStatusSchema, count: z.number() }),
    async handler(ctx) {
      let count = 0;
      const status = await refreshData(ctx, REFRESH_KEY, {
        label: "免费游戏列表",
        timeoutMs: 150_000,
        fetch: (signal) => fetchFeeds(signal),
        save: async (feeds) => {
          count = await saveFeeds(ctx, feeds);
        },
      });
      ctx.invalidateQueries();
      return { status, count };
    },
  }),

  setClaimed: defineAction({
    description: "标记一款游戏已领取或取消已领取。",
    request: z.object({ id: z.number().int().positive(), claimed: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.games)
        .set({ claimed: args.claimed ? 1 : 0, claimedAt: args.claimed ? new Date() : null })
        .where(eq(schema.games.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setIgnored: defineAction({
    description: "忽略一款不想领的游戏，或恢复显示。",
    request: z.object({ id: z.number().int().positive(), ignored: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.games)
        .set({ ignored: args.ignored ? 1 : 0 })
        .where(eq(schema.games.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addManual: defineAction({
    description: "手动添加一款自己发现的限免游戏到追踪列表。",
    request: z.object({
      title: z.string().trim().min(1, "请填写游戏名").max(120),
      platform: z.string().trim().min(1).max(30),
      claimUrl: z.string().trim().max(500).default(""),
      endsAt: z.string().trim().max(40).default(""),
      worthUsd: z.number().min(0).max(10000).nullable().default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      if (args.claimUrl && !/^https?:\/\//i.test(args.claimUrl)) {
        throw new Error("领取链接需以 http:// 或 https:// 开头");
      }
      const ends = args.endsAt ? new Date(args.endsAt) : null;
      if (ends && Number.isNaN(ends.getTime())) throw new Error("到期时间格式不对");
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .insert(schema.games)
        .values({
          source: "manual",
          externalId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title: args.title,
          platform: args.platform,
          platforms: args.platform,
          worthCents: args.worthUsd == null ? null : Math.round(args.worthUsd * 100),
          claimUrl: args.claimUrl,
          endsAt: ends,
          state: "active",
          seenInLatest: 1,
        })
        .returning({ id: schema.games.id });
      if (!row) throw new Error("添加失败，请重试");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteGame: defineAction({
    description: "删除一条手动添加的追踪记录。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.games).where(eq(schema.games.id, args.id));
      if (!row) return { ok: true };
      if (row.source !== "manual") throw new Error("平台同步的游戏不能删除，可以点「忽略」");
      await db.delete(schema.games).where(eq(schema.games.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;

// ---------- feed fetching & merging ----------

interface Normalized {
  source: "gamerpower" | "epic";
  externalId: string;
  title: string;
  platform: string;
  platforms: string;
  worthCents: number | null;
  description: string;
  instructions: string;
  claimUrl: string;
  imageUrl: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  endsApprox: boolean;
  state: "active" | "upcoming";
}

interface Feeds {
  gp: Normalized[] | null;
  epic: Normalized[] | null;
}

async function fetchFeeds(signal: AbortSignal): Promise<Feeds> {
  const [gpRes, epicRes] = await Promise.allSettled([
    fetchJson(GP_URL, signal).then(parseGamerPower),
    fetchJson(EPIC_URL, signal).then(parseEpic),
  ]);
  const gp = gpRes.status === "fulfilled" ? gpRes.value : null;
  const epic = epicRes.status === "fulfilled" ? epicRes.value : null;
  if (!gp && !epic) throw new Error("两个数据源都暂时连不上");
  if (gp && gp.length === 0 && !epic) throw new Error("数据源返回了空列表");
  return { gp, epic };
}

async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal, headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/\s*\([^)]*\)\s*Giveaway\s*$/i, "")
    .replace(/\s+Giveaway\s*$/i, "")
    .trim();
}

function primaryPlatform(platforms: string, rawTitle: string): string {
  const p = platforms.toLowerCase();
  if (p.includes("epic")) return "Epic";
  if (p.includes("steam")) return "Steam";
  if (p.includes("gog")) return "GOG";
  if (p.includes("itch")) return "itch.io";
  if (/indiegala/i.test(rawTitle)) return "IndieGala";
  if (p.includes("android") || p.includes("ios")) return "手游";
  if (p.includes("drm-free")) return "免DRM";
  if (p.includes("vr")) return "VR";
  return "其他";
}

function parseGamerPower(data: unknown): Normalized[] {
  const out: Normalized[] = [];
  for (const item of asArray(data)) {
    const r = asRecord(item);
    const id = r.id;
    const rawTitle = asString(r.title);
    if ((typeof id !== "number" && typeof id !== "string") || !rawTitle) continue;
    if (asString(r.status) && asString(r.status) !== "Active") continue;
    const platforms = asString(r.platforms);
    const worth = Number.parseFloat(asString(r.worth).replace(/[^0-9.]/g, ""));
    const endRaw = asString(r.end_date);
    const endsAt =
      endRaw && endRaw !== "N/A" ? new Date(`${endRaw.replace(" ", "T")}Z`) : null;
    out.push({
      source: "gamerpower",
      externalId: String(id),
      title: cleanTitle(rawTitle),
      platform: primaryPlatform(platforms, rawTitle),
      platforms,
      worthCents: Number.isFinite(worth) && worth > 0 ? Math.round(worth * 100) : null,
      description: asString(r.description).trim(),
      instructions: asString(r.instructions).trim(),
      claimUrl: asString(r.open_giveaway_url) || asString(r.gamerpower_url),
      imageUrl: asString(r.image) || asString(r.thumbnail) || null,
      startsAt: null,
      endsAt: endsAt && !Number.isNaN(endsAt.getTime()) ? endsAt : null,
      endsApprox: true,
      state: "active",
    });
  }
  return out;
}

function parseEpic(data: unknown): Normalized[] {
  const elements = asArray(
    asRecord(asRecord(asRecord(data).data).Catalog).searchStore &&
      asRecord(asRecord(asRecord(asRecord(data).data).Catalog).searchStore).elements,
  );
  const out: Normalized[] = [];
  for (const item of elements) {
    const r = asRecord(item);
    const title = asString(r.title);
    if (!title) continue;
    const promo = asRecord(r.promotions);
    const slug = asString(r.productSlug);
    const claimUrl =
      slug && slug !== "[]" && !slug.includes("[")
        ? `https://store.epicgames.com/zh-CN/p/${slug}`
        : "https://store.epicgames.com/zh-CN/free-games";
    const images = asArray(r.keyImages).map(asRecord);
    const image =
      images.find((i) => asString(i.type) === "OfferImageWide") ??
      images.find((i) => asString(i.type) === "DieselStoreFrontWide") ??
      images[0];
    const imageUrl = image ? asString(image.url) || null : null;

    const collect = (groups: unknown) =>
      asArray(groups).flatMap((g) =>
        asArray(asRecord(g).promotionalOffers).map(asRecord),
      );
    const isFree = (o: Record<string, unknown>) =>
      asRecord(o.discountSetting).discountPercentage === 0;

    for (const offer of collect(promo.promotionalOffers).filter(isFree)) {
      out.push({
        source: "epic",
        externalId: `epic-${asString(r.id) || title}`,
        title,
        platform: "Epic",
        platforms: "Epic Games Store",
        worthCents: null,
        description: asString(r.description).trim() === title ? "" : asString(r.description).trim(),
        instructions: "",
        claimUrl,
        imageUrl,
        startsAt: parseDate(offer.startDate),
        endsAt: parseDate(offer.endDate),
        endsApprox: false,
        state: "active",
      });
    }
    for (const offer of collect(promo.upcomingPromotionalOffers).filter(isFree)) {
      const mystery = /mystery/i.test(title);
      out.push({
        source: "epic",
        externalId: `epic-upcoming-${asString(r.urlSlug) || asString(r.id) || title}`,
        title: mystery ? "Epic 神秘游戏（待揭晓）" : title,
        platform: "Epic",
        platforms: "Epic Games Store",
        worthCents: null,
        description: mystery
          ? "Epic 下一款限免，开启时揭晓是哪一款。"
          : asString(r.description).trim() === title
            ? ""
            : asString(r.description).trim(),
        instructions: "",
        claimUrl: "https://store.epicgames.com/zh-CN/free-games",
        imageUrl,
        startsAt: parseDate(offer.startDate),
        endsAt: parseDate(offer.endDate),
        endsApprox: false,
        state: "upcoming",
      });
    }
  }
  return out;
}

function parseDate(v: unknown): Date | null {
  const s = asString(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function normTitle(t: string): string {
  return t.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, "");
}

async function saveFeeds(ctx: Ctx, feeds: Feeds): Promise<number> {
  const db = ctx.db<typeof schema>();
  const now = new Date();

  // Merge: Epic exact times/links enrich matching GamerPower rows.
  const merged: Normalized[] = [...(feeds.gp ?? [])];
  for (const e of feeds.epic ?? []) {
    if (e.state === "active") {
      const match = merged.find(
        (g) => g.platform === "Epic" && normTitle(g.title) === normTitle(e.title),
      );
      if (match) {
        match.endsAt = e.endsAt ?? match.endsAt;
        match.endsApprox = e.endsAt ? false : match.endsApprox;
        match.startsAt = e.startsAt;
        if (e.claimUrl.includes("/p/")) match.claimUrl = e.claimUrl;
        if (!match.imageUrl) match.imageUrl = e.imageUrl;
        continue;
      }
    }
    merged.push(e);
  }

  // Reset seen flags per source that actually responded.
  if (feeds.gp) {
    await db
      .update(schema.games)
      .set({ seenInLatest: 0 })
      .where(eq(schema.games.source, "gamerpower"));
  }
  if (feeds.epic) {
    await db.update(schema.games).set({ seenInLatest: 0 }).where(eq(schema.games.source, "epic"));
  }

  const existing = await db.select().from(schema.games).where(ne(schema.games.source, "manual"));
  const byKey = new Map(existing.map((r) => [`${r.source}:${r.externalId}`, r]));

  for (const item of merged) {
    const prev = byKey.get(`${item.source}:${item.externalId}`);
    let imageBlobKey = prev?.imageBlobKey ?? null;
    let imageSourceUrl = prev?.imageSourceUrl ?? null;
    if (item.imageUrl && item.imageUrl !== imageSourceUrl) {
      const key = `cover/${item.source}-${item.externalId.replace(/[^a-zA-Z0-9_-]/g, "_")}.jpg`;
      const ok = await downloadCover(ctx, item.imageUrl, key);
      if (ok) {
        imageBlobKey = key;
        imageSourceUrl = item.imageUrl;
      }
    }
    const values = {
      source: item.source,
      externalId: item.externalId,
      title: item.title,
      platform: item.platform,
      platforms: item.platforms,
      worthCents: item.worthCents ?? prev?.worthCents ?? null,
      description: item.description || prev?.description || "",
      instructions: item.instructions || prev?.instructions || "",
      claimUrl: item.claimUrl,
      imageBlobKey,
      imageSourceUrl,
      startsAt: item.startsAt,
      endsAt: item.endsAt,
      endsApprox: item.endsApprox ? 1 : 0,
      state: item.state,
      seenInLatest: 1,
      lastSeenAt: now,
    };
    if (prev) {
      await db.update(schema.games).set(values).where(eq(schema.games.id, prev.id));
    } else {
      await db.insert(schema.games).values({ ...values, firstSeenAt: now });
    }
  }
  return merged.length;
}

async function downloadCover(ctx: Ctx, url: string, key: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return false;
    const type = res.headers.get("content-type") ?? "";
    if (!type.startsWith("image/")) return false;
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > 4_000_000) return false;
    await ctx.blobs.put(key, bytes, { contentType: type.split(";")[0] ?? "image/jpeg" });
    return true;
  } catch {
    return false;
  }
}
