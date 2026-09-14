import { NextResponse } from "next/server";
import { getAddress, isAddress, type Address } from "viem";
import { MAX_WATCH, scanWatched } from "@/lib/watch";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/watch?a=0x…,0x…&from=<block>
 *
 * Activity for up to MAX_WATCH wallets since `from`. Omit `from` to get a
 * cursor at the head and no events. The response's `to` is the last block
 * covered; ask again from `to + 1`.
 *
 * Stateless on purpose. The server keeps no list of who watches what, so the
 * addresses exist here only for the length of the request.
 */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const raw = (params.get("a") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (raw.length === 0) {
    return NextResponse.json({ error: "Pass at least one address as ?a=0x…" }, { status: 400 });
  }
  if (raw.length > MAX_WATCH) {
    return NextResponse.json({ error: `At most ${MAX_WATCH} addresses per request` }, { status: 400 });
  }
  const bad = raw.find((a) => !isAddress(a, { strict: false }));
  if (bad) {
    return NextResponse.json({ error: `Not a valid address: ${bad.slice(0, 50)}` }, { status: 400 });
  }

  const fromParam = params.get("from");
  const from = fromParam == null || fromParam === "" ? null : Number(fromParam);
  if (from != null && (!Number.isSafeInteger(from) || from < 0)) {
    return NextResponse.json({ error: "`from` must be a block number" }, { status: 400 });
  }

  try {
    const scan = await scanWatched(raw.map((a) => getAddress(a) as Address), from);
    return NextResponse.json(scan, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    // 503 rather than an empty 200: an empty list would read as "nothing
    // happened" and the caller would move its cursor past the failed range.
    return NextResponse.json(
      { error: "The chain did not answer in full. Nothing was skipped; ask again from the same block.", detail: String(err).slice(0, 200) },
      { status: 503 },
    );
  }
}
