import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshStatusLine, SafeAreaTopScrim, setFailureNoticeText } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
  AlarmClock,
  CalendarClock,
  Check,
  ChevronDown,
  CircleDollarSign,
  ExternalLink,
  EyeOff,
  Gamepad2,
  Gift,
  History,
  Hourglass,
  LibraryBig,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();
type Game = ApiResponse<typeof api, "listGames">["games"][number];
type Tab = "pending" | "claimed" | "upcoming" | "ended";

setFailureNoticeText(() => "操作没成功，请稍后重试。");

const PLATFORM_FILTERS = ["全部", "Epic", "Steam", "GOG", "itch.io", "其他"] as const;

function isEnded(g: Game, now: number): boolean {
  if (g.state === "upcoming") return false;
  if (g.endsAt && new Date(g.endsAt).getTime() <= now) return true;
  return g.source !== "manual" && !g.seenInLatest;
}

function fmtCountdown(ms: number): string {
  if (ms <= 0) return "已到期";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `剩 ${d} 天 ${h} 小时`;
  if (h > 0) return `剩 ${h} 小时 ${m} 分`;
  return `剩 ${m} 分 ${s % 60} 秒`;
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function App() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("pending");
  const [platform, setPlatform] = useState<string>("全部");
  const [query, setQuery] = useState("");
  const [showIgnored, setShowIgnored] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const autoRefreshedFor = useRef<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const list = useQuery({ queryKey: ["games"], queryFn: () => api.listGames({}) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["games"] });

  const refresh = useMutation({
    mutationFn: () => api.refreshGames({}),
    onError: () => {},
    onSettled: invalidate,
  });

  const games = useMemo(() => list.data?.games ?? [], [list.data]);
  const status = list.data?.status;

  // Auto-refresh when cache is missing or older than 6 hours.
  useEffect(() => {
    if (!list.data || refresh.isPending) return;
    const asOf = status?.asOf ?? null;
    const stale = !asOf || Date.now() - new Date(asOf).getTime() > 6 * 3600_000;
    if (stale && autoRefreshedFor.current !== (asOf ?? "none")) {
      autoRefreshedFor.current = asOf ?? "none";
      refresh.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data]);

  const buckets = useMemo(() => {
    const pending: Game[] = [];
    const claimed: Game[] = [];
    const upcoming: Game[] = [];
    const ended: Game[] = [];
    for (const g of games) {
      if (g.claimed) claimed.push(g);
      else if (g.state === "upcoming" && g.seenInLatest) upcoming.push(g);
      else if (isEnded(g, now)) ended.push(g);
      else pending.push(g);
    }
    const byEnd = (a: Game, b: Game) =>
      (a.endsAt ? new Date(a.endsAt).getTime() : Infinity) -
      (b.endsAt ? new Date(b.endsAt).getTime() : Infinity);
    pending.sort(byEnd);
    upcoming.sort(
      (a, b) =>
        (a.startsAt ? new Date(a.startsAt).getTime() : Infinity) -
        (b.startsAt ? new Date(b.startsAt).getTime() : Infinity),
    );
    claimed.sort(
      (a, b) =>
        (b.claimedAt ? new Date(b.claimedAt).getTime() : 0) -
        (a.claimedAt ? new Date(a.claimedAt).getTime() : 0),
    );
    ended.sort(byEnd).reverse();
    return { pending, claimed, upcoming, ended };
  }, [games, now]);

  const pendingVisible = buckets.pending.filter((g) => !g.ignored);
  const urgent = pendingVisible.filter(
    (g) => g.endsAt && new Date(g.endsAt).getTime() - now < 24 * 3600_000,
  );
  const nearest = pendingVisible.find((g) => g.endsAt);
  const claimedValue = buckets.claimed.reduce((sum, g) => sum + (g.worthCents ?? 0), 0);
  const ignoredCount = buckets.pending.filter((g) => g.ignored).length;

  const shown = buckets[tab].filter((g) => {
    if (tab === "pending" && g.ignored && !showIgnored) return false;
    if (platform !== "全部") {
      const match =
        platform === "其他"
          ? !["Epic", "Steam", "GOG", "itch.io"].includes(g.platform)
          : g.platform === platform;
      if (!match) return false;
    }
    if (query.trim() && !g.title.toLowerCase().includes(query.trim().toLowerCase())) return false;
    return true;
  });

  const tabs: { key: Tab; label: string; icon: typeof Gift; count: number }[] = [
    { key: "pending", label: "待领取", icon: Gift, count: pendingVisible.length },
    { key: "upcoming", label: "即将开启", icon: Sparkles, count: buckets.upcoming.length },
    { key: "claimed", label: "已领取", icon: LibraryBig, count: buckets.claimed.length },
    { key: "ended", label: "已结束", icon: History, count: buckets.ended.length },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-10">
        {/* Hero: what's about to slip away */}
        <section className="mt-3 overflow-hidden rounded-3xl bg-[var(--hero-bg)] text-[var(--hero-text)]">
          <div className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="flex items-center gap-1.5 text-sm text-[var(--hero-dim)]">
                  <Gamepad2 size={16} aria-hidden /> Epic · Steam · GOG 等平台限免
                </p>
                <p className="mt-2 text-3xl font-bold leading-tight">
                  {list.isPending && games.length === 0 ? (
                    "正在拉取免费游戏…"
                  ) : pendingVisible.length > 0 ? (
                    <>
                      有 <span className="text-[#2ee6a8]">{pendingVisible.length} 款</span> 还没领
                    </>
                  ) : (
                    "当前限免都领完啦"
                  )}
                </p>
                {nearest?.endsAt ? (
                  <p className="mt-2 text-sm text-[var(--hero-dim)]">
                    最近到期：{nearest.title} ·{" "}
                    <span
                      className={`font-mono font-semibold ${
                        new Date(nearest.endsAt).getTime() - now < 24 * 3600_000
                          ? "text-[#ffb340]"
                          : "text-[var(--hero-text)]"
                      }`}
                    >
                      {fmtCountdown(new Date(nearest.endsAt).getTime() - now)}
                    </span>
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-[var(--hero-dim)]">
                    领到手的游戏会记进你的已领库，过期也不丢。
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="刷新免费游戏列表"
                onClick={() => refresh.mutate()}
                disabled={refresh.isPending}
                className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-2 text-sm font-medium disabled:opacity-50"
              >
                <RefreshCw size={15} className={refresh.isPending ? "animate-spin" : ""} aria-hidden />
                {refresh.isPending ? "刷新中" : "刷新"}
              </button>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-2xl bg-white/5 px-2 py-3">
                <p className="flex items-center justify-center gap-1 text-xs text-[var(--hero-dim)]">
                  <AlarmClock size={13} aria-hidden /> 24h 内到期
                </p>
                <p className={`mt-1 font-mono text-xl font-bold ${urgent.length ? "text-[#ffb340]" : ""}`}>
                  {urgent.length}
                </p>
              </div>
              <div className="rounded-2xl bg-white/5 px-2 py-3">
                <p className="flex items-center justify-center gap-1 text-xs text-[var(--hero-dim)]">
                  <LibraryBig size={13} aria-hidden /> 已领取
                </p>
                <p className="mt-1 font-mono text-xl font-bold">{buckets.claimed.length}</p>
              </div>
              <div className="rounded-2xl bg-white/5 px-2 py-3">
                <p className="flex items-center justify-center gap-1 text-xs text-[var(--hero-dim)]">
                  <CircleDollarSign size={13} aria-hidden /> 已省原价
                </p>
                <p className="mt-1 font-mono text-xl font-bold text-[#2ee6a8]">{money(claimedValue)}</p>
              </div>
            </div>
            <RefreshStatusLine
              status={status}
              mutation={refresh}
              locale="zh-CN"
              className="mt-3 text-xs text-[var(--hero-dim)]"
              text={{
                refreshing: "正在从各平台拉取最新限免…",
                updated: "数据更新于 {time}",
                lastUpdated: "上次更新 {time}",
                failed: "这次没拉到新数据，先看上次的列表。",
                slow: "拉取有点慢，可以稍后再刷新。",
              }}
            />
          </div>
        </section>

        {/* Tabs */}
        <nav aria-label="游戏状态" className="mt-4 grid grid-cols-4 gap-1 rounded-2xl bg-[var(--surface2)] p-1">
          {tabs.map(({ key, label, icon: Icon, count }) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
              className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-xl px-1 py-2 text-[13px] font-medium sm:text-sm ${
                tab === key
                  ? "bg-[var(--surface)] text-[var(--text)] shadow-sm"
                  : "text-[var(--dim)]"
              }`}
            >
              <Icon size={15} aria-hidden className="hidden shrink-0 sm:block" />
              {label}
              <span className="font-mono text-xs opacity-70">{count}</span>
            </button>
          ))}
        </nav>

        {/* Filters */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {PLATFORM_FILTERS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={platform === p}
              onClick={() => setPlatform(p)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
                platform === p
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--surface)] text-[var(--dim)] ring-1 ring-[var(--border)]"
              }`}
            >
              {p}
            </button>
          ))}
          <label className="relative ml-auto min-w-36 flex-1 sm:flex-none">
            <Search
              size={15}
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]"
            />
            <input
              aria-label="搜索游戏名"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜游戏名"
              className="w-full rounded-full bg-[var(--surface)] py-2 pl-9 pr-3 text-sm ring-1 ring-[var(--border)] outline-none placeholder:text-[var(--dim)] focus:ring-[var(--accent)]"
            />
          </label>
        </div>

        {tab === "pending" && ignoredCount > 0 && (
          <button
            type="button"
            onClick={() => setShowIgnored((v) => !v)}
            className="mt-3 text-sm text-[var(--dim)] underline underline-offset-4"
          >
            {showIgnored ? "隐藏已忽略的" : `显示已忽略的 ${ignoredCount} 款`}
          </button>
        )}

        {/* List */}
        {list.isPending && games.length === 0 ? (
          <p className="py-16 text-center text-sm text-[var(--dim)]">正在加载…</p>
        ) : list.isError && games.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-sm text-[var(--dim)]">列表没加载出来。</p>
            <button
              type="button"
              onClick={() => list.refetch()}
              className="mt-3 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)]"
            >
              重新加载
            </button>
          </div>
        ) : shown.length === 0 ? (
          <EmptyState tab={tab} hasGames={games.length > 0} refreshing={refresh.isPending} />
        ) : (
          <ul className="mt-4 grid gap-4 sm:grid-cols-2">
            {shown.map((g) => (
              <GameCard key={g.id} game={g} now={now} tab={tab} />
            ))}
          </ul>
        )}

        {/* Manual add */}
        <section className="mt-6 rounded-3xl bg-[var(--surface)] p-5 ring-1 ring-[var(--border)]">
          <button
            type="button"
            aria-expanded={showAdd}
            onClick={() => setShowAdd((v) => !v)}
            className="flex w-full items-center justify-between text-left"
          >
            <span className="flex items-center gap-2 font-semibold">
              <Plus size={18} aria-hidden /> 手动添加一款
            </span>
            <ChevronDown
              size={18}
              aria-hidden
              className={`text-[var(--dim)] transition-transform ${showAdd ? "rotate-180" : ""}`}
            />
          </button>
          <p className="mt-1 text-sm text-[var(--dim)]">
            在别处看到的限免（比如主机平台、兑换码活动）也可以加进来一起追踪到期。
          </p>
          {showAdd && <AddForm onDone={() => setShowAdd(false)} />}
        </section>

        <p className="mt-6 text-center text-xs leading-relaxed text-[var(--dim)]">
          数据来源：GamerPower 限免汇总 + Epic Games Store 官方免费促销。
          <br />
          到期时间以各平台领取页面为准；标「约」的是按日期估算的。
        </p>
      </main>
    </div>
  );
}

function EmptyState({ tab, hasGames, refreshing }: { tab: Tab; hasGames: boolean; refreshing: boolean }) {
  const text = !hasGames
    ? refreshing
      ? "正在拉取各平台限免，稍等一下…"
      : "还没有数据，点上方「刷新」拉取最新限免。"
    : tab === "pending"
      ? "这个筛选下没有待领取的游戏。"
      : tab === "claimed"
        ? "还没标记过已领取。在「待领取」里领完一款，点「标记已领」就会记到这里。"
        : tab === "upcoming"
          ? "暂时没有已公布的下一款限免。"
          : "还没有结束的限免记录。";
  return (
    <div className="py-16 text-center">
      <Gift size={36} aria-hidden className="mx-auto text-[var(--dim)]" />
      <p className="mx-auto mt-3 max-w-xs text-sm leading-relaxed text-[var(--dim)]">{text}</p>
    </div>
  );
}

function GameCard({ game: g, now, tab }: { game: Game; now: number; tab: Tab }) {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["games"] });
  const [error, setError] = useState("");
  const claim = useMutation({
    mutationFn: (claimed: boolean) => api.setClaimed({ id: g.id, claimed }),
    onError: () => setError("标记没保存上，再试一次。"),
    onSettled: invalidate,
  });
  const ignore = useMutation({
    mutationFn: (ignored: boolean) => api.setIgnored({ id: g.id, ignored }),
    onError: () => setError("操作没保存上，再试一次。"),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: () => api.deleteGame({ id: g.id }),
    onError: () => setError("删除没成功，再试一次。"),
    onSettled: invalidate,
  });

  const endsMs = g.endsAt ? new Date(g.endsAt).getTime() : null;
  const startsMs = g.startsAt ? new Date(g.startsAt).getTime() : null;
  const ended = tab === "ended";
  const urgent = !ended && endsMs != null && endsMs - now < 24 * 3600_000 && endsMs > now;

  return (
    <li
      className={`flex flex-col overflow-hidden rounded-3xl bg-[var(--surface)] ring-1 ring-[var(--border)] ${
        g.ignored ? "opacity-60" : ""
      }`}
    >
      <div className="relative aspect-[16/9] bg-[var(--surface2)]">
        {g.imageUrl ? (
          <img src={g.imageUrl} alt={`${g.title} 封面`} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Gamepad2 size={44} aria-hidden className="text-[var(--dim)]" />
          </div>
        )}
        <span className="absolute left-3 top-3 rounded-full bg-black/65 px-2.5 py-1 text-xs font-semibold text-white">
          {g.platform}
        </span>
        {!ended && tab !== "claimed" && (
          <span className="absolute right-3 top-3 rounded-full bg-[#2ee6a8] px-2.5 py-1 text-xs font-bold text-[#04241a]">
            {tab === "upcoming" ? "即将免费" : "免费领"}
          </span>
        )}
        {g.claimed && (
          <span className="absolute right-3 top-3 flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-1 text-xs font-semibold text-[#2ee6a8]">
            <Check size={13} aria-hidden /> 已在库中
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4">
        <h3 className="text-base font-semibold leading-snug">{g.title}</h3>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--dim)]">
          {g.worthCents != null && (
            <span>
              原价 <s className="font-mono">{money(g.worthCents)}</s>
            </span>
          )}
          {g.platforms && g.platforms !== g.platform && <span>{g.platforms}</span>}
          {g.source === "manual" && <span>手动添加</span>}
        </p>
        {g.description && (
          <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-[var(--dim)]">{g.description}</p>
        )}

        <p
          className={`mt-3 flex items-center gap-1.5 text-sm font-medium ${
            urgent ? "text-[var(--danger)]" : ended ? "text-[var(--dim)]" : "text-[var(--warn)]"
          }`}
        >
          {tab === "upcoming" && startsMs ? (
            <>
              <CalendarClock size={15} aria-hidden />
              {fmtDateTime(g.startsAt!)} 开启 · {fmtCountdown(startsMs - now).replace("剩", "还有")}
            </>
          ) : ended ? (
            <>
              <Hourglass size={15} aria-hidden />
              {g.endsAt ? `${fmtDateTime(g.endsAt)} 已结束` : "活动已结束"}
            </>
          ) : endsMs ? (
            <>
              <AlarmClock size={15} aria-hidden />
              {fmtCountdown(endsMs - now)}
              <span className="font-normal text-[var(--dim)]">
                （{g.endsApprox ? "约 " : ""}
                {fmtDateTime(g.endsAt!)} 到期）
              </span>
            </>
          ) : (
            <>
              <Hourglass size={15} aria-hidden />
              <span className="text-[var(--dim)]">未注明到期时间，尽快领</span>
            </>
          )}
        </p>
        {g.claimed && g.claimedAt && (
          <p className="mt-1 text-xs text-[var(--dim)]">{fmtDateTime(g.claimedAt)} 标记领取</p>
        )}

        {g.instructions && (
          <details className="mt-2 text-sm text-[var(--dim)]">
            <summary className="cursor-pointer py-1 font-medium">领取步骤</summary>
            <p className="whitespace-pre-line pb-1 leading-relaxed">{g.instructions}</p>
          </details>
        )}

        {error && (
          <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
          {g.claimUrl && !ended && tab !== "claimed" && (
            <a
              href={g.claimUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={`去 ${g.platform} 领取 ${g.title}`}
              className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]"
            >
              去领取 <ExternalLink size={14} aria-hidden />
            </a>
          )}
          {tab !== "upcoming" && (
            <button
              type="button"
              disabled={claim.isPending}
              onClick={() => claim.mutate(!g.claimed)}
              className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-[var(--border)] disabled:opacity-50 ${
                g.claimed ? "text-[var(--dim)]" : "text-[var(--accent)]"
              }`}
            >
              {g.claimed ? (
                <>
                  <Undo2 size={14} aria-hidden /> 取消已领
                </>
              ) : (
                <>
                  <Check size={14} aria-hidden /> 标记已领
                </>
              )}
            </button>
          )}
          {tab === "pending" &&
            (g.source === "manual" ? (
              <button
                type="button"
                aria-label={`删除 ${g.title}`}
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
                className="ml-auto flex items-center gap-1 rounded-full px-3 py-2 text-sm text-[var(--dim)] disabled:opacity-50"
              >
                <Trash2 size={14} aria-hidden /> 删除
              </button>
            ) : (
              <button
                type="button"
                disabled={ignore.isPending}
                onClick={() => ignore.mutate(!g.ignored)}
                className="ml-auto flex items-center gap-1 rounded-full px-3 py-2 text-sm text-[var(--dim)] disabled:opacity-50"
              >
                <EyeOff size={14} aria-hidden /> {g.ignored ? "恢复" : "忽略"}
              </button>
            ))}
        </div>
      </div>
    </li>
  );
}

function AddForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [platform, setPlatform] = useState("Epic");
  const [claimUrl, setClaimUrl] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [worth, setWorth] = useState("");
  const [error, setError] = useState("");

  const add = useMutation({
    mutationFn: () =>
      api.addManual({
        title: title.trim(),
        platform,
        claimUrl: claimUrl.trim(),
        endsAt: endsAt ? new Date(endsAt).toISOString() : "",
        worthUsd: worth.trim() ? Number(worth) : null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["games"] });
      onDone();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "添加没成功，请检查后重试。"),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("先填游戏名。");
      return;
    }
    if (claimUrl.trim() && !/^https?:\/\//i.test(claimUrl.trim())) {
      setError("领取链接需以 http:// 或 https:// 开头。");
      return;
    }
    if (worth.trim() && (Number.isNaN(Number(worth)) || Number(worth) < 0)) {
      setError("原价填一个不小于 0 的数字，或留空。");
      return;
    }
    setError("");
    add.mutate();
  };

  const inputCls =
    "w-full rounded-xl bg-[var(--surface2)] px-3 py-2.5 text-sm outline-none ring-1 ring-transparent placeholder:text-[var(--dim)] focus:ring-[var(--accent)]";

  return (
    <form onSubmit={submit} className="mt-4 grid gap-3">
      <div>
        <label htmlFor="add-title" className="mb-1 block text-sm font-medium">
          游戏名 *
        </label>
        <input
          id="add-title"
          {...FIELDS.addManual.title}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="比如：某款限时免费的游戏"
          className={inputCls}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="add-platform" className="mb-1 block text-sm font-medium">
            平台
          </label>
          <select
            id="add-platform"
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
            className={inputCls}
          >
            {["Epic", "Steam", "GOG", "itch.io", "PS", "Xbox", "Switch", "手游", "其他"].map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="add-worth" className="mb-1 block text-sm font-medium">
            原价（美元，可空）
          </label>
          <input
            id="add-worth"
            {...FIELDS.addManual.worthUsd}
            type="number"
            step="0.01"
            inputMode="decimal"
            value={worth}
            onChange={(e) => setWorth(e.target.value)}
            placeholder="19.99"
            className={inputCls}
          />
        </div>
      </div>
      <div>
        <label htmlFor="add-url" className="mb-1 block text-sm font-medium">
          领取链接（可空）
        </label>
        <input
          id="add-url"
          {...FIELDS.addManual.claimUrl}
          type="url"
          value={claimUrl}
          onChange={(e) => setClaimUrl(e.target.value)}
          placeholder="https://…"
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor="add-ends" className="mb-1 block text-sm font-medium">
          到期时间（可空）
        </label>
        <input
          id="add-ends"
          type="datetime-local"
          value={endsAt}
          onChange={(e) => setEndsAt(e.target.value)}
          className={inputCls}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={add.isPending}
        className="rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
      >
        {add.isPending ? "添加中…" : "加入待领取"}
      </button>
    </form>
  );
}
