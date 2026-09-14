import { getAddress, pad, parseAbi, type Address, type Hex } from "viem";
import { CONTRACTS, serverClient } from "./chain";
import { LAUNCH_EVENT_TOPIC, TRANSFER_TOPIC, erc20Abi } from "./abi";
import { launchTokenCurveAbi } from "./curve";
import { BLOCK_TIME_SECONDS } from "./pools";
import { cached, getRawLogs, latestBlock, pool, withRetry, type RawLog } from "./rpc";
import type { TokenAmount, TokenMeta, WatchEvent, WatchKind } from "./watch-format";

/**
 * Activity for a set of watched wallets, read from chain 4663.
 *
 * The scan is cursor based: a caller passes the last block it has seen and gets
 * back everything after it, plus the block to resume from. Nothing is stored on
 * the server, so the watchlist itself never leaves the browser that holds it.
 *
 * Classification is done per transaction from its receipt rather than per
 * Transfer log. A single log cannot tell a sale from a gift: on this chain a
 * dev selling on the launchpad sends tokens to the launchpad router, which then
 * forwards them to the curve, so the wallet's own Transfer points at a router
 * and only the rest of the receipt shows the tokens reaching a venue.
 */

/** Addresses per API request. */
export const MAX_WATCH = 20;

/** Blocks one scan will cover. At ten blocks a second this is fifty minutes. */
export const MAX_SPAN = 30_000;

/** Transactions classified per scan. A busier window is paged, not truncated. */
const TX_CAP = 40;

const CHUNK = 25_000;
/** Topic OR-lists above this size get slow or rejected, so split the set. */
const TOPIC_GROUP = 20;

const factoryAbi = parseAbi(["function factory() view returns (address)"]);

export type WatchScan = {
  head: number;
  /** First block scanned, or null when this call only set the cursor. */
  from: number | null;
  /** Last block scanned. Resume from `to + 1`. */
  to: number;
  /** True when `to` is the head, false when the transaction cap stopped early. */
  caughtUp: boolean;
  /**
   * Blocks that were NOT scanned because the cursor was older than MAX_SPAN.
   * Reported rather than silently skipped, so a gap reads as a gap.
   */
  skipped: { from: number; to: number } | null;
  events: WatchEvent[];
  updatedAt: number;
};

const topicOf = (a: Address) => pad(a.toLowerCase() as Hex, { size: 32 });
const addrOf = (topic: string) => getAddress(("0x" + topic.slice(26)) as Address);
const isTransfer = (l: { topics: readonly string[] }) =>
  l.topics[0] === TRANSFER_TOPIC && l.topics.length === 3;

function ranges(from: bigint, to: bigint) {
  const out: { from: bigint; to: bigint }[] = [];
  for (let s = from; s <= to; s += BigInt(CHUNK)) {
    const e = s + BigInt(CHUNK) - 1n;
    out.push({ from: s, to: e > to ? to : e });
  }
  return out;
}

function groups<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

/** Token metadata changes never, so it is cached for as long as the process lives. */
async function tokenMeta(tokens: Address[]): Promise<Map<string, TokenMeta>> {
  const out = new Map<string, TokenMeta>();
  const missing: Address[] = [];
  for (const t of tokens) {
    const hit = metaCache.get(t.toLowerCase());
    if (hit) out.set(t.toLowerCase(), hit);
    else missing.push(t);
  }
  if (missing.length) {
    const res = await withRetry(() =>
      serverClient.multicall({
        allowFailure: true,
        batchSize: 96_000,
        contracts: missing.flatMap((address) => [
          { address, abi: erc20Abi, functionName: "symbol" } as const,
          { address, abi: erc20Abi, functionName: "name" } as const,
          { address, abi: erc20Abi, functionName: "decimals" } as const,
        ]),
      }),
    );
    missing.forEach((token, i) => {
      const [s, n, d] = [res[i * 3], res[i * 3 + 1], res[i * 3 + 2]];
      const meta: TokenMeta = {
        token,
        symbol: s?.status === "success" ? String(s.result) : "",
        name: n?.status === "success" ? String(n.result) : "",
        decimals: d?.status === "success" ? Number(d.result) : 18,
      };
      // Only remember a read that worked, so a throttled call is retried later.
      if (s?.status === "success" || d?.status === "success") metaCache.set(token.toLowerCase(), meta);
      out.set(token.toLowerCase(), meta);
    });
  }
  return out;
}
const metaCache = new Map<string, TokenMeta>();

/**
 * Is `at` a place a token trades against? A launch token's own curve, the V4
 * PoolManager, or a V2 pair or V3 pool deployed by the canonical factories.
 * Answers are cached by address: none of these facts can change.
 */
async function venues(pairs: { token: Address; at: Address }[]): Promise<Set<string>> {
  const key = (p: { token: Address; at: Address }) => `${p.token.toLowerCase()}:${p.at.toLowerCase()}`;
  const hits = new Set<string>();
  const poolManager = CONTRACTS.uniswapV4PoolManager.toLowerCase();
  const factories = new Set([
    CONTRACTS.uniswapV2Factory.toLowerCase(),
    CONTRACTS.uniswapV3Factory.toLowerCase(),
  ]);

  const tokens = [...new Set(pairs.map((p) => p.token))].filter((t) => !curveCache.has(t.toLowerCase()));
  const addrs = [...new Set(pairs.map((p) => p.at))].filter((a) => !factoryCache.has(a.toLowerCase()));

  if (tokens.length || addrs.length) {
    const res = await withRetry(() =>
      serverClient.multicall({
        allowFailure: true,
        batchSize: 96_000,
        contracts: [
          ...tokens.map((address) => ({ address, abi: launchTokenCurveAbi, functionName: "curve" }) as const),
          ...addrs.map((address) => ({ address, abi: factoryAbi, functionName: "factory" }) as const),
        ],
      }),
    );
    tokens.forEach((t, i) => {
      const r = res[i];
      curveCache.set(t.toLowerCase(), r?.status === "success" ? String(r.result).toLowerCase() : null);
    });
    addrs.forEach((a, i) => {
      const r = res[tokens.length + i];
      factoryCache.set(a.toLowerCase(), r?.status === "success" ? String(r.result).toLowerCase() : null);
    });
  }

  for (const p of pairs) {
    const at = p.at.toLowerCase();
    const curve = curveCache.get(p.token.toLowerCase());
    const factory = factoryCache.get(at);
    if (at === poolManager || (curve && curve === at) || (factory && factories.has(factory))) {
      hits.add(key(p));
    }
  }
  return hits;
}
const curveCache = new Map<string, string | null>();
const factoryCache = new Map<string, string | null>();

type Receipt = { from: Address; logs: RawLog[] };

/** Receipts are final once mined, so many watchers of one dev share one read. */
function receipt(hash: Hex): Promise<Receipt> {
  return cached(`receipt:${hash}`, 10 * 60_000, async () => {
    const r = await withRetry(() => serverClient.getTransactionReceipt({ hash }));
    return {
      from: getAddress(r.from),
      logs: r.logs.map((l) => ({
        address: l.address,
        topics: l.topics as Hex[],
        data: l.data,
        blockNumber: `0x${l.blockNumber.toString(16)}` as Hex,
        transactionHash: l.transactionHash,
        logIndex: `0x${l.logIndex.toString(16)}` as Hex,
      })),
    };
  });
}

function txValue(hash: Hex): Promise<bigint> {
  return cached(`txvalue:${hash}`, 10 * 60_000, () =>
    withRetry(() => serverClient.getTransaction({ hash })).then((t) => t.value),
  );
}

/**
 * Scan `addresses` from `fromBlock` to the head.
 *
 * Pass `fromBlock: null` on a first call: it returns no events and a cursor at
 * the head, because an alert for something that happened before you started
 * watching is not an alert.
 *
 * Throws when a log query fails. A failed range must not advance the cursor,
 * or the activity in it would be skipped without anyone knowing.
 */
export async function scanWatched(
  addresses: Address[],
  fromBlock: number | null,
): Promise<WatchScan> {
  const head = Number(await latestBlock());
  const wallets = [...new Set(addresses.map((a) => getAddress(a)))];
  const empty = (from: number | null, to: number, skipped: WatchScan["skipped"] = null): WatchScan => ({
    head,
    from,
    to,
    caughtUp: to >= head,
    skipped,
    events: [],
    updatedAt: Date.now(),
  });

  if (fromBlock == null || wallets.length === 0) return empty(null, head);
  if (fromBlock > head) return empty(null, fromBlock - 1);

  let from = fromBlock;
  let skipped: WatchScan["skipped"] = null;
  if (head - from + 1 > MAX_SPAN) {
    skipped = { from, to: head - MAX_SPAN };
    from = head - MAX_SPAN + 1;
  }

  // 1. Every Transfer in or out of a watched wallet, and every launch by one.
  const queries = ranges(BigInt(from), BigInt(head)).flatMap((r) =>
    groups(wallets, TOPIC_GROUP).flatMap((g) => {
      const t = g.map(topicOf);
      return [
        () => getRawLogs({ fromBlock: r.from, toBlock: r.to, topics: [TRANSFER_TOPIC, t, null] }),
        () => getRawLogs({ fromBlock: r.from, toBlock: r.to, topics: [TRANSFER_TOPIC, null, t] }),
        () =>
          getRawLogs({
            address: CONTRACTS.axiomLaunchFactory,
            fromBlock: r.from,
            toBlock: r.to,
            topics: [LAUNCH_EVENT_TOPIC, null, t],
          }),
      ];
    }),
  );
  const logs = (await pool(queries.map((q) => () => withRetry(q)), 3)).flat();

  // 2. One entry per transaction, oldest first.
  const txs = new Map<Hex, number>();
  for (const l of logs) {
    if (l.topics[0] === TRANSFER_TOPIC && !isTransfer(l)) continue; // ERC-721 shares the topic
    txs.set(l.transactionHash, Number(BigInt(l.blockNumber)));
  }
  let ordered = [...txs.entries()].sort((a, b) => a[1] - b[1]);

  // A busy wallet can have thousands of transfers in a window. Take the oldest
  // TX_CAP whole blocks and hand back a cursor that resumes after them, so a
  // flood is paged through rather than truncated.
  let to = head;
  if (ordered.length > TX_CAP) {
    const cutoff = ordered[TX_CAP - 1][1];
    ordered = ordered.filter(([, b]) => b <= cutoff);
    to = cutoff;
  }

  // 3. Receipts. On the first failure stop there, so the cursor stays before it.
  const receipts: { hash: Hex; block: number; r: Receipt }[] = [];
  const fetched = await pool(
    ordered.map(([hash, block]) => () =>
      receipt(hash).then(
        (r) => ({ hash, block, r }),
        () => null,
      ),
    ),
    4,
  );
  for (let i = 0; i < fetched.length; i++) {
    const f = fetched[i];
    if (!f) {
      to = ordered[i][1] - 1;
      if (to < from) throw new Error("Could not read transaction receipts from the RPC.");
      break;
    }
    receipts.push(f);
  }
  const done = receipts.filter((x) => x.block <= to);

  // 4. Net token movement per watched wallet per transaction.
  const watched = new Set(wallets.map((w) => w.toLowerCase()));
  type Draft = {
    hash: Hex;
    block: number;
    wallet: Address;
    initiator: Address;
    deltas: Map<string, bigint>;
    launched: Address[];
    firstCounterparty: Map<string, Address>;
    transfers: { token: Address; from: Address; to: Address }[];
  };
  const drafts: Draft[] = [];

  for (const { hash, block, r } of done) {
    const byWallet = new Map<string, Draft>();
    const draftFor = (w: Address) => {
      let d = byWallet.get(w.toLowerCase());
      if (!d) {
        d = {
          hash,
          block,
          wallet: w,
          initiator: r.from,
          deltas: new Map(),
          launched: [],
          firstCounterparty: new Map(),
          transfers: [],
        };
        byWallet.set(w.toLowerCase(), d);
      }
      return d;
    };
    const allTransfers = r.logs
      .filter(isTransfer)
      .map((l) => ({
        token: getAddress(l.address),
        from: addrOf(l.topics[1]),
        to: addrOf(l.topics[2]),
        value: BigInt(l.data === "0x" ? "0x0" : l.data),
      }));

    for (const t of allTransfers) {
      const key = t.token.toLowerCase();
      if (watched.has(t.from.toLowerCase())) {
        const d = draftFor(t.from);
        d.deltas.set(key, (d.deltas.get(key) ?? 0n) - t.value);
        if (!d.firstCounterparty.has(key)) d.firstCounterparty.set(key, t.to);
      }
      if (watched.has(t.to.toLowerCase())) {
        const d = draftFor(t.to);
        d.deltas.set(key, (d.deltas.get(key) ?? 0n) + t.value);
        if (!d.firstCounterparty.has(key)) d.firstCounterparty.set(key, t.from);
      }
    }
    for (const l of r.logs) {
      if (
        l.address.toLowerCase() === CONTRACTS.axiomLaunchFactory.toLowerCase() &&
        l.topics[0] === LAUNCH_EVENT_TOPIC &&
        l.topics[1] &&
        l.topics[2] &&
        watched.has(addrOf(l.topics[2]).toLowerCase())
      ) {
        draftFor(addrOf(l.topics[2])).launched.push(addrOf(l.topics[1]));
      }
    }
    for (const d of byWallet.values()) {
      d.transfers = allTransfers.map((t) => ({ token: t.token, from: t.from, to: t.to }));
      drafts.push(d);
    }
  }

  // 5. Everything the descriptions need, in as few round trips as possible.
  const tokenSet = new Set<Address>();
  for (const d of drafts) {
    for (const k of d.deltas.keys()) tokenSet.add(getAddress(k));
    d.launched.forEach((t) => tokenSet.add(t));
  }
  // Outgoing tokens are asked where they went, incoming ones where they came from.
  const venueQuestions = drafts.flatMap((d) =>
    [...d.deltas.entries()].flatMap(([k, v]) =>
      d.transfers
        .filter((t) => t.token.toLowerCase() === k)
        .map((t) => ({ token: t.token, at: v < 0n ? t.to : t.from })),
    ),
  );
  const [meta, venueHits] = await Promise.all([
    tokenMeta([...tokenSet]),
    venueQuestions.length ? venues(venueQuestions) : Promise.resolve(new Set<string>()),
  ]);

  const headTs = await cached(`blockts:${head}`, 60_000, () =>
    withRetry(() => serverClient.getBlock({ blockNumber: BigInt(head) })).then((b) => Number(b.timestamp)),
  );

  const amount = (token: string, v: bigint): TokenAmount => ({
    ...(meta.get(token) ?? { token: getAddress(token), symbol: "", name: "", decimals: 18 }),
    amount: (v < 0n ? -v : v).toString(),
  });

  const events: WatchEvent[] = [];
  for (const d of drafts) {
    const ins = [...d.deltas.entries()].filter(([, v]) => v > 0n).map(([k, v]) => amount(k, v));
    const outs = [...d.deltas.entries()].filter(([, v]) => v < 0n).map(([k, v]) => amount(k, v));
    if (!ins.length && !outs.length && !d.launched.length) continue;

    const selfSent = d.initiator.toLowerCase() === d.wallet.toLowerCase();
    const touchesVenue = (list: TokenAmount[], side: "from" | "to") =>
      list.some((x) =>
        d.transfers.some(
          (t) =>
            t.token.toLowerCase() === x.token.toLowerCase() &&
            venueHits.has(`${x.token.toLowerCase()}:${t[side].toLowerCase()}`),
        ),
      );
    const soldIntoVenue = touchesVenue(outs, "to");
    const boughtFromVenue = touchesVenue(ins, "from");

    let kind: WatchKind;
    let ethSpent: string | null = null;
    if (d.launched.length) kind = "launch";
    else if (ins.length && outs.length) kind = "swap";
    else if (outs.length) kind = soldIntoVenue ? "sell" : selfSent ? "sent" : "moved";
    else if (selfSent) {
      // A bot paying from its own contract attaches no ETH, but the token still
      // came out of a curve or a pool in a transaction this wallet sent.
      const value = await txValue(d.hash).catch(() => 0n);
      kind = value > 0n || boughtFromVenue ? "buy" : "received";
      if (value > 0n) ethSpent = value.toString();
    } else kind = "received";

    const primary = (outs[0] ?? ins[0])?.token.toLowerCase();
    events.push({
      id: `${d.hash}:${d.wallet}`.toLowerCase(),
      wallet: d.wallet,
      kind,
      txHash: d.hash,
      block: d.block,
      at: Math.round(headTs - (head - d.block) * BLOCK_TIME_SECONDS),
      initiator: d.initiator,
      out: outs,
      in: ins,
      launched: d.launched.map(
        (t) => meta.get(t.toLowerCase()) ?? { token: t, symbol: "", name: "", decimals: 18 },
      ),
      ethSpent,
      counterparty:
        kind === "sent" || kind === "received" ? (primary ? d.firstCounterparty.get(primary) ?? null : null) : null,
      holdsNow: {},
    });
  }

  // 6. What is left after anything went out. Read now, and labelled as now.
  const balanceReads = events.flatMap((e) => e.out.map((o) => ({ e, token: o.token })));
  if (balanceReads.length) {
    const res = await withRetry(() =>
      serverClient.multicall({
        allowFailure: true,
        batchSize: 96_000,
        contracts: balanceReads.map(
          ({ e, token }) => ({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [e.wallet] }) as const,
        ),
      }),
    ).catch(() => []);
    balanceReads.forEach(({ e, token }, i) => {
      const r = res[i];
      if (r?.status === "success") e.holdsNow[token.toLowerCase()] = (r.result as bigint).toString();
    });
  }

  events.sort((a, b) => a.block - b.block);
  return { head, from, to, caughtUp: to >= head, skipped, events, updatedAt: Date.now() };
}
