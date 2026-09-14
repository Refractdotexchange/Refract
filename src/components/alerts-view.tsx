"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { isAddress } from "viem";
import { addressUrl, txUrl } from "@/lib/chain";
import { compact, shortAddress, timeAgo } from "@/lib/format";
import type { WatchEvent, WatchKind } from "@/lib/watch-format";
import { MAX_ENTRIES, useWatch, type FeedItem } from "./watch-provider";

const KIND: Record<WatchKind, { label: string; tone: string }> = {
  launch: { label: "Launch", tone: "var(--honey)" },
  buy: { label: "Buy", tone: "var(--olive)" },
  sell: { label: "Sell", tone: "var(--ember)" },
  swap: { label: "Swap", tone: "var(--gold)" },
  sent: { label: "Sent", tone: "var(--brass)" },
  received: { label: "Received", tone: "var(--faint)" },
  moved: { label: "Moved out", tone: "var(--ember)" },
};

const FILTERS: { key: string; label: string; kinds: WatchKind[] | null }[] = [
  { key: "all", label: "All", kinds: null },
  { key: "trades", label: "Trades", kinds: ["buy", "sell", "swap"] },
  { key: "launches", label: "Launches", kinds: ["launch"] },
  { key: "transfers", label: "Transfers", kinds: ["sent", "received", "moved"] },
];

export function AlertsView() {
  const { feed, markSeen } = useWatch();

  // Being on this page is reading the feed.
  useEffect(() => {
    markSeen();
  }, [feed.length, markSeen]);

  return (
    <>
      <AddAddress />
      <Delivery />
      <Watchlist />
      <Feed />
    </>
  );
}

function AddAddress() {
  const { add, entries } = useWatch();
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const err = add(address, { label });
    setError(err);
    if (!err) {
      setAddress("");
      setLabel("");
    }
  };

  const invalid = address.trim().length > 0 && !isAddress(address.trim(), { strict: false });

  return (
    <div className="panel panel-lit" style={{ padding: 18 }}>
      <div className="kicker" style={{ marginBottom: 10 }}>
        Watch a wallet or a dev
      </div>
      <div className="stack-sm" style={{ display: "flex", gap: 9 }}>
        <input
          className="input mono"
          placeholder="0x…"
          value={address}
          onChange={(e) => {
            setAddress(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          style={{ flex: 2, fontSize: 13, minWidth: 0 }}
          aria-label="Address to watch"
        />
        <input
          className="input"
          placeholder="Label (optional)"
          value={label}
          maxLength={40}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          style={{ flex: 1, fontSize: 13, minWidth: 0 }}
          aria-label="Label"
        />
        <button
          className="btn btn-primary"
          disabled={!isAddress(address.trim(), { strict: false }) || entries.length >= MAX_ENTRIES}
          onClick={submit}
          style={{ flexShrink: 0 }}
        >
          Watch
        </button>
      </div>
      {(invalid || error) && (
        <div className="mono" style={{ color: "var(--ember)", fontSize: 11.5, marginTop: 8 }}>
          {error ?? "Enter a valid 0x address"}
        </div>
      )}
      <div style={{ color: "var(--muted)", fontSize: 12.5, marginTop: 9, lineHeight: 1.55 }}>
        Or use <span style={{ color: "var(--text)" }}>Watch dev</span> on any card on the{" "}
        <Link href="/pools" style={{ color: "var(--gold)" }}>
          pools page
        </Link>
        , which also records which token is theirs, so selling it is called out as the dev selling.
      </div>
    </div>
  );
}

function Delivery() {
  const { permission, requestPermission, status, entries } = useWatch();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 5_000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="panel" style={{ padding: 18, marginTop: 12 }}>
      <div className="kicker">In this browser</div>
      <div style={{ fontSize: 14.5, fontWeight: 650, marginTop: 9 }}>
        {permission === "granted"
          ? "Notifications on"
          : permission === "denied"
            ? "Notifications blocked"
            : permission === "unsupported"
              ? "Notifications not supported here"
              : "Notifications off"}
      </div>
      <p style={{ color: "var(--muted)", fontSize: 12.5, lineHeight: 1.6, margin: "6px 0 0" }}>
        {permission === "denied"
          ? "This browser has refused notifications for this site. Allow them in the site settings and reload. Alerts still appear on this page."
          : "Alerts arrive while a REFRACT tab is open, including in the background. Close every tab and they stop; reopen within about 50 minutes and nothing in between is missed."}
      </p>
      {permission === "default" && (
        <button className="btn" onClick={requestPermission} style={{ marginTop: 12 }}>
          Turn on notifications
        </button>
      )}
      <div className="mono" style={{ fontSize: 11, marginTop: 12, lineHeight: 1.5 }}>
        {status.state === "ok" && (
          <span style={{ color: "var(--faint)", display: "inline-flex", alignItems: "center", gap: 7 }}>
            <span className="live-dot" />
            Scanned to block {status.scannedTo.toLocaleString()} · {timeAgo(Math.floor(status.at / 1000))}
          </span>
        )}
        {status.state === "error" && (
          <span style={{ color: "var(--ember)" }}>
            Last scan failed: {status.message} Retrying from the same block.
          </span>
        )}
        {status.state === "idle" && (
          <span style={{ color: "var(--faint)" }}>
            {entries.length === 0 ? "Not scanning. Add an address to start." : "Starting…"}
          </span>
        )}
      </div>
    </div>
  );
}

function Watchlist() {
  const { entries, remove, rename, ready } = useWatch();
  if (!ready || entries.length === 0) return null;

  return (
    <div style={{ marginTop: 22 }}>
      <div className="kicker" style={{ marginBottom: 10 }}>
        Watching {entries.length} of {MAX_ENTRIES}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {entries.map((e) => (
          <div
            key={e.address}
            className="panel-flat stack-sm"
            style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 14px" }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  className="input"
                  defaultValue={e.label}
                  placeholder={shortAddress(e.address, 4)}
                  maxLength={40}
                  onBlur={(ev) => ev.target.value !== e.label && rename(e.address, ev.target.value)}
                  onKeyDown={(ev) => ev.key === "Enter" && (ev.target as HTMLInputElement).blur()}
                  aria-label={`Label for ${e.address}`}
                  style={{ padding: "5px 9px", fontSize: 14, fontWeight: 600, maxWidth: 220, background: "transparent" }}
                />
                {e.role === "dev" && (
                  <span
                    className="chip"
                    title={
                      e.launched.length
                        ? `Launched ${e.launched.length} token${e.launched.length === 1 ? "" : "s"} that we have seen`
                        : "Watched as a dev"
                    }
                    style={{ pointerEvents: "none", fontSize: 9.5, color: "var(--honey)" }}
                  >
                    DEV{e.launched.length ? ` · ${e.launched.length}` : ""}
                  </span>
                )}
              </div>
              <a
                href={addressUrl(e.address)}
                target="_blank"
                rel="noreferrer"
                className="mono wrap-anywhere"
                style={{ display: "block", fontSize: 11.5, color: "var(--faint)", marginTop: 4, paddingLeft: 10 }}
              >
                {e.address} ↗
              </a>
            </div>
            <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
              <button className="btn btn-ghost" onClick={() => remove(e.address)} style={{ padding: "7px 12px", fontSize: 12.5 }}>
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Feed() {
  const { feed, clearFeed, ready, entries } = useWatch();
  const [filter, setFilter] = useState("all");

  const shown = useMemo(() => {
    const kinds = FILTERS.find((f) => f.key === filter)?.kinds;
    return kinds ? feed.filter((f) => f.kind === "gap" || kinds.includes(f.kind)) : feed;
  }, [feed, filter]);

  if (!ready) return null;

  return (
    <div style={{ marginTop: 22 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <div className="kicker" style={{ marginRight: "auto" }}>
          Alerts
        </div>
        {FILTERS.map((f) => (
          <button key={f.key} className="chip" data-on={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
        {feed.length > 0 && (
          <button className="chip" onClick={clearFeed}>
            Clear
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="panel" style={{ padding: 30, textAlign: "center" }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>
            {entries.length === 0 ? "Nothing watched yet" : "No alerts yet"}
          </div>
          <div style={{ color: "var(--muted)", fontSize: 13.5, marginTop: 7, lineHeight: 1.6, maxWidth: 520, marginInline: "auto" }}>
            {entries.length === 0
              ? "Add a wallet or a dev above. Alerts start from the moment you watch, not from its history."
              : "Scanning every block. Anything a watched address launches, buys, sells or moves from now on appears here."}
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {shown.map((item) => (
            <FeedRow key={item.id} item={item} />
          ))}
        </div>
      )}

      <p className="mono" style={{ color: "var(--faint)", fontSize: 10.5, marginTop: 16, lineHeight: 1.7 }}>
        Read from chain 4663 transaction receipts. A sell means the token reached a curve or a Uniswap
        pool in a transaction the wallet sent. Received transfers are listed but never notify, because
        anyone can send any wallet a token. &ldquo;Holds&rdquo; is the balance when the alert was
        scanned, not at that block.
      </p>
    </div>
  );
}

function FeedRow({ item }: { item: FeedItem }) {
  const { describeItem } = useWatch();

  if (item.kind === "gap") {
    return (
      <div className="panel-flat" style={{ padding: "11px 14px", borderStyle: "dashed" }}>
        <div className="mono" style={{ fontSize: 11.5, color: "var(--honey)" }}>
          NOT SCANNED · blocks {item.from.toLocaleString()} to {item.to.toLocaleString()}
        </div>
        <div style={{ color: "var(--muted)", fontSize: 12.5, marginTop: 4, lineHeight: 1.55 }}>
          Every tab was closed or asleep for longer than one scan covers ({compact((item.to - item.from + 1) / 36_000, 1)}{" "}
          hours of blocks). Activity in that stretch was not checked, so its absence here means nothing.
        </div>
      </div>
    );
  }

  const e: WatchEvent = item;
  const d = describeItem(e);
  const k = KIND[e.kind];
  const token = e.launched[0]?.token ?? e.out[0]?.token ?? e.in[0]?.token;

  return (
    <div className="panel-flat" style={{ display: "flex", gap: 12, padding: "11px 14px", borderLeft: `3px solid ${k.tone}` }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 9, flexWrap: "wrap" }}>
          <span className="mono" style={{ fontSize: 10, letterSpacing: "0.16em", color: k.tone, textTransform: "uppercase" }}>
            {k.label}
          </span>
          <span className="wrap-anywhere" style={{ fontSize: 14, fontWeight: 600 }}>
            {d.title}
          </span>
        </div>
        {d.body && (
          <div className="wrap-anywhere" style={{ color: "var(--muted)", fontSize: 12.5, marginTop: 3 }}>
            {d.body}
          </div>
        )}
        <div className="mono" style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 10.5, color: "var(--faint)", marginTop: 6 }}>
          <span>{timeAgo(e.at)}</span>
          <span>block {e.block.toLocaleString()}</span>
          <a href={txUrl(e.txHash)} target="_blank" rel="noreferrer" style={{ color: "var(--faint)" }}>
            tx ↗
          </a>
          {token && (
            <Link href={`/token/${token}`} style={{ color: "var(--gold)" }}>
              token →
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
