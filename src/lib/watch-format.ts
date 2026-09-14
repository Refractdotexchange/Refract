/**
 * Watchlist event types and the words used to describe them.
 *
 * Pure and dependency-free so the API route and the browser describe the same
 * transaction in the same sentence. Nothing here reads the chain; `watch.ts`
 * does that on the server.
 */
import { compact, shortAddress } from "./format";
import { isCrude } from "./safe";

export type WatchKind =
  /** The wallet launched a token through the launchpad factory. */
  | "launch"
  /** Sent the transaction, attached ETH, and received a token. */
  | "buy"
  /** Sent the transaction, and the token it gave up landed in a curve or pool. */
  | "sell"
  /** Sent the transaction, gave up one token and received another. */
  | "swap"
  /** Sent the transaction, and the token went to an address that is not a venue. */
  | "sent"
  /** Received a token in someone else's transaction. */
  | "received"
  /** Tokens left the wallet in a transaction the wallet did not send. */
  | "moved";

export type TokenMeta = {
  token: `0x${string}`;
  symbol: string;
  name: string;
  decimals: number;
};

export type TokenAmount = TokenMeta & {
  /** Base units, as a decimal string so it survives JSON. */
  amount: string;
};

export type WatchEvent = {
  /** `${txHash}:${wallet}`, lower case. Stable, so repeat scans dedupe. */
  id: string;
  wallet: `0x${string}`;
  kind: WatchKind;
  txHash: `0x${string}`;
  block: number;
  /** Unix seconds, derived from the block number against the head block. */
  at: number;
  /** Whoever sent the transaction. Differs from `wallet` for received and moved. */
  initiator: `0x${string}`;
  /** Tokens whose balance fell in this transaction. */
  out: TokenAmount[];
  /** Tokens whose balance rose in this transaction. */
  in: TokenAmount[];
  /** Tokens this wallet launched in this transaction. */
  launched: TokenMeta[];
  /** ETH attached to the transaction, in wei. Only set on a buy. */
  ethSpent: string | null;
  /** Where a sent token went, or where a received one came from. */
  counterparty: `0x${string}` | null;
  /**
   * Balance of each outgoing token still held, in base units, read when the
   * scan ran rather than at this block. Absent when the read failed.
   */
  holdsNow: Record<string, string>;
};

/** The kinds worth interrupting someone for. */
export const NOTIFY_KINDS: ReadonlySet<WatchKind> = new Set([
  "launch",
  "buy",
  "sell",
  "swap",
  "sent",
  "moved",
]);

/**
 * `received` never notifies. Anyone can send any wallet a token, so alerting on
 * inbound transfers would let a stranger ping every watcher of a wallet with
 * dust, and spam tokens are exactly what gets airdropped to well-known devs.
 */
export function shouldNotify(e: WatchEvent): boolean {
  return NOTIFY_KINDS.has(e.kind);
}

function symbolOf(t: TokenMeta, mask: boolean): string {
  if (mask && (isCrude(t.symbol) || isCrude(t.name))) return "[hidden name]";
  return t.symbol || shortAddress(t.token);
}

function amountOf(t: TokenAmount): string {
  const n = Number(BigInt(t.amount)) / 10 ** t.decimals;
  return compact(n);
}

function list(ts: TokenAmount[], mask: boolean): string {
  return ts.map((t) => `${amountOf(t)} ${symbolOf(t, mask)}`).join(" + ");
}

export type Described = { title: string; body: string };

/**
 * One sentence for a title and one for context.
 *
 * `ownTokens` is the set of tokens this wallet is known to have launched, lower
 * case. It is what turns "sold" into "sold their own token", which is the alert
 * people actually want from watching a dev. Known means seen: from the pool the
 * dev was watched from, or from a launch alert since.
 */
export function describe(
  e: WatchEvent,
  opts: { label?: string | null; ownTokens?: ReadonlySet<string>; mask?: boolean } = {},
): Described {
  const who = opts.label?.trim() || shortAddress(e.wallet, 4);
  const mask = opts.mask ?? true;
  const own = (t: TokenMeta) => opts.ownTokens?.has(t.token.toLowerCase()) ?? false;
  const eth = e.ethSpent ? compact(Number(BigInt(e.ethSpent)) / 1e18, 4) : null;

  const holding = (t: TokenAmount) => {
    const left = e.holdsNow[t.token.toLowerCase()];
    if (left == null) return "";
    if (BigInt(left) === 0n) return "Holds none now.";
    return `Still holds ${compact(Number(BigInt(left)) / 10 ** t.decimals)}.`;
  };

  switch (e.kind) {
    case "launch": {
      const t = e.launched[0];
      const bought = e.in.filter((x) => x.token.toLowerCase() === t.token.toLowerCase());
      return {
        title: `${who} launched ${symbolOf(t, mask)}`,
        body: [
          `${mask && isCrude(t.name) ? "[hidden name]" : t.name} · ${shortAddress(t.token, 4)}`,
          bought.length ? `Bought ${amountOf(bought[0])} in the same transaction.` : "",
        ]
          .filter(Boolean)
          .join(". "),
      };
    }
    case "buy":
      return {
        title: `${who} bought ${list(e.in, mask)}`,
        body: eth ? `Paid ${eth} ETH.` : "",
      };
    case "sell": {
      const t = e.out[0];
      return {
        title: own(t)
          ? `${who} sold their own token: ${list(e.out, mask)}`
          : `${who} sold ${list(e.out, mask)}`,
        body: holding(t),
      };
    }
    case "swap":
      return {
        title: `${who} swapped ${list(e.out, mask)} for ${list(e.in, mask)}`,
        body: "",
      };
    case "sent": {
      const t = e.out[0];
      const to = e.counterparty ? shortAddress(e.counterparty, 4) : "another address";
      return {
        title: own(t)
          ? `${who} moved their own token: ${list(e.out, mask)}`
          : `${who} sent ${list(e.out, mask)}`,
        body: `To ${to}. ${holding(t)}`.trim(),
      };
    }
    case "received":
      return {
        title: `${who} received ${list(e.in, mask)}`,
        body: e.counterparty ? `From ${shortAddress(e.counterparty, 4)}.` : "",
      };
    case "moved":
      return {
        title: `${list(e.out, mask)} left ${who}`,
        body: `In a transaction sent by ${shortAddress(e.initiator, 4)}, not by this wallet.`,
      };
  }
}
