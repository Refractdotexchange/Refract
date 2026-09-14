"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getAddress, isAddress } from "viem";
import { describe, shouldNotify, type WatchEvent } from "@/lib/watch-format";
import { useSafeMode } from "./safe-text";
import { useToast } from "./toast";

/**
 * The watchlist and the alert feed.
 *
 * Everything lives in this browser's localStorage. The server is asked "what
 * did these addresses do since block N" and forgets the question as soon as it
 * has answered, so there is no account and no stored list of who watches whom.
 * The cost is that alerts arrive only while a REFRACT tab is open, which the
 * Alerts page says.
 */

export const MAX_ENTRIES = 20;
const POLL_MS = 12_000;
const FEED_CAP = 200;

const K_ENTRIES = "refract.watch.entries.v1";
const K_FEED = "refract.watch.feed.v1";
const K_CURSOR = "refract.watch.cursor.v1";
const K_LEADER = "refract.watch.leader.v1";
const K_SEEN = "refract.watch.seen.v1";

export type WatchEntry = {
  address: `0x${string}`;
  label: string;
  role: "dev" | "wallet";
  addedAt: number;
  /** Tokens this address is known to have launched, lower case. */
  launched: string[];
};

/** A stretch of blocks that was not scanned, shown in the feed as exactly that. */
export type GapNote = { id: string; kind: "gap"; from: number; to: number; at: number };
export type FeedItem = WatchEvent | GapNote;

export type ScanStatus =
  | { state: "idle" }
  | { state: "ok"; scannedTo: number; head: number; at: number }
  | { state: "error"; message: string; at: number };

type Permission = NotificationPermission | "unsupported";

type Ctx = {
  ready: boolean;
  entries: WatchEntry[];
  feed: FeedItem[];
  status: ScanStatus;
  unread: number;
  permission: Permission;
  isWatched: (address: string) => boolean;
  add: (address: string, opts?: { label?: string; role?: WatchEntry["role"]; token?: string }) => string | null;
  remove: (address: string) => void;
  rename: (address: string, label: string) => void;
  requestPermission: () => Promise<void>;
  markSeen: () => void;
  clearFeed: () => void;
  describeItem: (e: WatchEvent) => { title: string; body: string };
};

const WatchCtx = createContext<Ctx | null>(null);

export function useWatch(): Ctx {
  const ctx = useContext(WatchCtx);
  if (!ctx) throw new Error("useWatch must be used inside WatchProvider");
  return ctx;
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked: the watchlist lasts for this page view only */
  }
}

export function WatchProvider({ children }: { children: React.ReactNode }) {
  const { push } = useToast();
  const { safeMode } = useSafeMode();

  const [ready, setReady] = useState(false);
  const [entries, setEntries] = useState<WatchEntry[]>([]);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [seen, setSeen] = useState(0);
  const [status, setStatus] = useState<ScanStatus>({ state: "idle" });
  const [permission, setPermission] = useState<Permission>("unsupported");

  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const feedRef = useRef(feed);
  feedRef.current = feed;
  const safeRef = useRef(safeMode);
  safeRef.current = safeMode;
  const tabId = useRef(Math.random().toString(36).slice(2));

  useEffect(() => {
    setEntries(read<WatchEntry[]>(K_ENTRIES, []));
    setFeed(read<FeedItem[]>(K_FEED, []));
    setSeen(read<number>(K_SEEN, 0));
    setPermission(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
    setReady(true);
  }, []);

  // Another tab changed the list or received alerts: follow it.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === K_ENTRIES) setEntries(read<WatchEntry[]>(K_ENTRIES, []));
      if (e.key === K_FEED) setFeed(read<FeedItem[]>(K_FEED, []));
      if (e.key === K_SEEN) setSeen(read<number>(K_SEEN, 0));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const saveEntries = useCallback((next: WatchEntry[]) => {
    entriesRef.current = next;
    setEntries(next);
    write(K_ENTRIES, next);
  }, []);

  const describeFor = useCallback((e: WatchEvent) => {
    const entry = entriesRef.current.find((x) => x.address.toLowerCase() === e.wallet.toLowerCase());
    return describe(e, {
      label: entry?.label,
      ownTokens: new Set(entry?.launched ?? []),
      mask: safeRef.current,
    });
  }, []);

  const notify = useCallback(
    (fresh: WatchEvent[]) => {
      const loud = fresh.filter(shouldNotify);
      if (loud.length === 0) return;

      const system =
        typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden;

      const show = (title: string, body: string, tag: string) => {
        if (system) {
          const n = new Notification(title, { body, tag, icon: "/icon.svg" });
          n.onclick = () => {
            window.focus();
            window.location.href = "/alerts";
            n.close();
          };
        } else {
          push({ tone: "info", title, body: body || undefined });
        }
      };

      // A dev dumping into forty wallets is one alert, not forty.
      if (loud.length > 4) {
        const wallets = new Set(loud.map((e) => e.wallet.toLowerCase())).size;
        show(
          `${loud.length} new alerts`,
          `From ${wallets} watched address${wallets === 1 ? "" : "es"}. Open Alerts to see them.`,
          `batch:${loud[loud.length - 1].id}`,
        );
        return;
      }
      for (const e of loud) {
        const d = describeFor(e);
        show(d.title, d.body, e.id);
      }
    },
    [describeFor, push],
  );

  // Poll. One tab leads so that three open tabs do not scan three times and
  // fire every alert thrice; the others follow its writes to storage.
  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const lead = () => {
      try {
        const now = Date.now();
        const cur = read<{ id: string; ts: number } | null>(K_LEADER, null);
        if (!cur || cur.id === tabId.current || now - cur.ts > POLL_MS * 3) {
          write(K_LEADER, { id: tabId.current, ts: now });
          return true;
        }
        return false;
      } catch {
        return true;
      }
    };

    const schedule = (ms = POLL_MS) => {
      if (!stopped) timer = setTimeout(tick, ms);
    };

    const tick = async () => {
      const list = entriesRef.current;
      if (list.length === 0) {
        write(K_CURSOR, null);
        setStatus({ state: "idle" });
        return schedule();
      }
      if (!lead()) return schedule();

      const cursor = read<number | null>(K_CURSOR, null);
      const qs = new URLSearchParams({ a: list.map((e) => e.address).join(",") });
      if (cursor != null) qs.set("from", String(cursor + 1));

      try {
        const r = await fetch(`/api/watch?${qs}`, { cache: "no-store" });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? "The scan failed");
        if (stopped) return;

        const watched = new Map(entriesRef.current.map((e) => [e.address.toLowerCase(), e]));
        const known = new Set(feedRef.current.map((f) => f.id));
        const fresh = (d.events as WatchEvent[]).filter(
          (e) => watched.has(e.wallet.toLowerCase()) && !known.has(e.id),
        );

        // A launch teaches us which token is the dev's own, so a later sale of
        // it can say so. Record that before describing anything.
        const launches = fresh.filter((e) => e.kind === "launch");
        if (launches.length) {
          saveEntries(
            entriesRef.current.map((entry) => {
              const mine = launches
                .filter((e) => e.wallet.toLowerCase() === entry.address.toLowerCase())
                .flatMap((e) => e.launched.map((t) => t.token.toLowerCase()));
              if (!mine.length) return entry;
              return {
                ...entry,
                role: "dev",
                launched: [...new Set([...mine, ...entry.launched])].slice(0, 100),
              };
            }),
          );
        }

        const gap: GapNote[] = d.skipped
          ? [
              {
                id: `gap:${d.skipped.from}-${d.skipped.to}`,
                kind: "gap",
                from: d.skipped.from,
                to: d.skipped.to,
                at: Math.floor(Date.now() / 1000),
              },
            ]
          : [];

        if (fresh.length || gap.length) {
          const next = [...[...fresh].reverse(), ...gap, ...feedRef.current].slice(0, FEED_CAP);
          feedRef.current = next;
          setFeed(next);
          write(K_FEED, next);
          notify(fresh);
        }

        write(K_CURSOR, d.to);
        setStatus({ state: "ok", scannedTo: d.to, head: d.head, at: Date.now() });
        // Behind the head because a busy wallet hit the page size: keep going.
        return schedule(d.caughtUp ? POLL_MS : 1_500);
      } catch (err) {
        if (stopped) return;
        setStatus({ state: "error", message: (err as Error).message, at: Date.now() });
        return schedule(POLL_MS * 2);
      }
    };

    const release = () => {
      const cur = read<{ id: string } | null>(K_LEADER, null);
      if (cur?.id === tabId.current) write(K_LEADER, null);
    };
    window.addEventListener("pagehide", release);

    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      release();
      window.removeEventListener("pagehide", release);
    };
  }, [ready, notify, saveEntries]);

  const isWatched = useCallback(
    (address: string) => entries.some((e) => e.address.toLowerCase() === address.toLowerCase()),
    [entries],
  );

  const add = useCallback<Ctx["add"]>(
    (address, opts = {}) => {
      const a = address.trim();
      if (!isAddress(a, { strict: false })) return "Enter a valid 0x address";
      const list = entriesRef.current;
      const existing = list.find((e) => e.address.toLowerCase() === a.toLowerCase());
      const token = opts.token?.toLowerCase();
      if (existing) {
        // Watching a dev again from another of their pools still teaches us that token.
        if (token && !existing.launched.includes(token)) {
          saveEntries(
            list.map((e) =>
              e === existing ? { ...e, role: "dev", launched: [token, ...e.launched].slice(0, 100) } : e,
            ),
          );
        }
        return null;
      }
      if (list.length >= MAX_ENTRIES) return `You can watch up to ${MAX_ENTRIES} addresses`;
      // Starting from an empty list, the old cursor is meaningless: begin at the head.
      if (list.length === 0) write(K_CURSOR, null);
      saveEntries([
        {
          address: getAddress(a),
          label: (opts.label ?? "").trim().slice(0, 40),
          role: opts.role ?? (token ? "dev" : "wallet"),
          addedAt: Date.now(),
          launched: token ? [token] : [],
        },
        ...list,
      ]);
      return null;
    },
    [saveEntries],
  );

  const remove = useCallback(
    (address: string) =>
      saveEntries(entriesRef.current.filter((e) => e.address.toLowerCase() !== address.toLowerCase())),
    [saveEntries],
  );

  const rename = useCallback(
    (address: string, label: string) =>
      saveEntries(
        entriesRef.current.map((e) =>
          e.address.toLowerCase() === address.toLowerCase() ? { ...e, label: label.trim().slice(0, 40) } : e,
        ),
      ),
    [saveEntries],
  );

  const requestPermission = useCallback(async () => {
    if (typeof Notification === "undefined") return;
    const p = await Notification.requestPermission();
    setPermission(p);
  }, []);

  const markSeen = useCallback(() => {
    const now = Math.floor(Date.now() / 1000);
    setSeen(now);
    write(K_SEEN, now);
  }, []);

  const clearFeed = useCallback(() => {
    feedRef.current = [];
    setFeed([]);
    write(K_FEED, []);
  }, []);

  const unread = useMemo(
    () => feed.filter((f) => f.kind !== "gap" && shouldNotify(f) && f.at > seen).length,
    [feed, seen],
  );

  const value = useMemo<Ctx>(
    () => ({
      ready,
      entries,
      feed,
      status,
      unread,
      permission,
      isWatched,
      add,
      remove,
      rename,
      requestPermission,
      markSeen,
      clearFeed,
      describeItem: describeFor,
    }),
    [ready, entries, feed, status, unread, permission, isWatched, add, remove, rename, requestPermission, markSeen, clearFeed, describeFor],
  );

  return <WatchCtx.Provider value={value}>{children}</WatchCtx.Provider>;
}
