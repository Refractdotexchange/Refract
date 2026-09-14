"use client";

import { useWatch } from "./watch-provider";
import { useToast } from "./toast";

/**
 * Watch or unwatch one address. Safe to drop inside a link card: it stops the
 * click before the card navigates.
 */
export function WatchButton({
  address,
  role = "wallet",
  token,
  small,
}: {
  address: string;
  role?: "dev" | "wallet";
  /** The token this dev launched, when watched from its pool. */
  token?: string;
  small?: boolean;
}) {
  const { ready, isWatched, add, remove, permission } = useWatch();
  const { push } = useToast();
  const on = ready && isWatched(address);
  const noun = role === "dev" ? "dev" : "wallet";

  const toggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (on) {
      remove(address);
      push({ tone: "info", title: `Stopped watching this ${noun}` });
      return;
    }
    const err = add(address, { role, token });
    if (err) {
      push({ tone: "error", title: "Could not watch", body: err });
      return;
    }
    push({
      tone: "success",
      title: `Watching this ${noun}`,
      body:
        permission === "granted"
          ? "You will be alerted when it launches, buys, sells or moves tokens."
          : "Alerts show here while a REFRACT tab is open. Turn on browser notifications on the Alerts page.",
    });
  };

  return (
    <button
      type="button"
      className="chip"
      data-on={on}
      onClick={toggle}
      disabled={!ready}
      aria-pressed={on}
      title={on ? `Stop watching this ${noun}` : `Get alerts when this ${noun} launches, buys, sells or moves tokens`}
      style={small ? { fontSize: 10.5, padding: "3px 9px" } : undefined}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
        <circle cx="12" cy="12" r="3" fill={on ? "currentColor" : "none"} />
      </svg>
      {on ? `Watching ${noun}` : `Watch ${noun}`}
    </button>
  );
}

/** Nav link to the Alerts page with an unread count. */
export function AlertsCount() {
  const { unread } = useWatch();
  if (unread === 0) return null;
  return (
    <span
      className="mono"
      aria-label={`${unread} unread`}
      style={{
        marginLeft: 6,
        fontSize: 10,
        fontWeight: 700,
        padding: "1px 6px",
        borderRadius: 999,
        background: "var(--gold)",
        color: "var(--accent-ink)",
        verticalAlign: "1px",
      }}
    >
      {unread > 99 ? "99+" : unread}
    </span>
  );
}
