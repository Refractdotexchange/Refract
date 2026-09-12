import React from "react";
import { AbsoluteFill, Audio, staticFile, interpolate, Easing, random, useCurrentFrame } from "remotion";
import { Facet } from "../Mascot";
import { Stage, EndCard, RefractMark, useBob, useBlink } from "../ui";
import { C, FONT } from "../theme";
import { LIMIT as T } from "./timing";

/**
 * LIMIT ORDERS — 27s. An upcoming feature, and the film says so.
 *
 * The order is built on a real reading taken the day this was made: 0.05 ETH
 * into USDG paid 126.242791 through Uniswap V4, so the 130 target is a price
 * that has not arrived rather than a number picked to look good. The closing
 * card says coming, not live, because it is not built yet and a teaser that
 * implies otherwise is just a lie with a deadline.
 *
 * The argument the picture has to carry is that nobody has to be trusted to
 * watch the order. The contract checks the fill, so anyone can trigger it and
 * a bad trigger simply reverts. That is why the price line and the order sit
 * on screen together: the line moves, the order does not, and the fill happens
 * when they meet rather than when someone decides.
 */

const MARKET = 126.242791;
const TARGET = 130;

/** A deterministic walk that drifts, then arrives. Seeded, so it never varies. */
const priceAt = (i: number) => {
  const drift = i < 52 ? Math.sin(i / 7) * 1.05 + Math.sin(i / 3.1) * 0.45 : 0;
  const climb = i < 52 ? 0 : ((i - 52) / 28) ** 1.5 * 5.2;
  return MARKET + drift + climb + (random(`p${i}`) - 0.5) * 0.5;
};

const POINTS = 80;
const X0 = 96, X1 = 1500, Y0 = 250, Y1 = 620;
const LO = 122, HI = 133;
const px = (i: number) => X0 + (i / (POINTS - 1)) * (X1 - X0);
const py = (v: number) => Y1 - ((v - LO) / (HI - LO)) * (Y1 - Y0);

const ease = (f: number, a: number, b: number) =>
  interpolate(f, [a, b], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });

const Row: React.FC<{ label: string; value: string; unit?: string; lift: number; tone?: string; big?: boolean }> = ({
  label, value, unit, lift, tone = C.faint, big,
}) => (
  <div style={{ opacity: lift, transform: `translateY(${(1 - lift) * 12}px)`, marginBottom: 18 }}>
    <div style={{ fontFamily: FONT.mono, fontSize: 14.5, letterSpacing: ".17em", textTransform: "uppercase", color: tone, marginBottom: 6 }}>
      {label}
    </div>
    <div style={{ fontFamily: FONT.mono, fontSize: big ? 40 : 30, fontWeight: big ? 600 : 400, color: C.text }}>
      {value}
      {unit && <span style={{ fontSize: big ? 22 : 18, color: C.muted, marginLeft: 7 }}>{unit}</span>}
    </div>
  </div>
);

export const LimitOrders: React.FC = () => {
  const f = useCurrentFrame();
  const bob = useBob(6, 92);
  const blink = useBlink(33);
  const outro = interpolate(f, [T.end - 14, T.end + 6], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  // How much of the walk has been drawn. It reaches the target at `fills`.
  const drawn = Math.floor(
    interpolate(f, [T.chart, T.fills + 20], [2, POINTS], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  const path = Array.from({ length: drawn }, (_, i) => `${i === 0 ? "M" : "L"}${px(i)} ${py(priceAt(i))}`).join(" ");
  const last = priceAt(Math.max(0, drawn - 1));
  const crossed = last >= TARGET;

  const showOrder = f > T.setPrice - 20;
  const showClose = f > T.close - 16;

  return (
    <Stage>
      <Audio src={staticFile("music/refract-limit-orders.wav")} />
      <AbsoluteFill style={{ opacity: outro }}>
        <div style={{ position: "absolute", left: 92, top: 68, display: "flex", alignItems: "center", gap: 15, opacity: ease(f, 6, 30) }}>
          <RefractMark size={36} uid="lo" />
          <span style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 27, color: C.text, letterSpacing: "-.02em" }}>REFRACT</span>
          <span style={{ fontFamily: FONT.mono, fontSize: 14, letterSpacing: ".22em", color: C.gold, border: `1px solid ${C.line}`, borderRadius: 8, padding: "5px 12px" }}>
            NEXT
          </span>
        </div>

        {!showClose ? (
          <>
            <div style={{ position: "absolute", left: 92, top: 140, width: 1180, opacity: ease(f, T.problem, T.problem + 26) }}>
              <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 64, letterSpacing: "-.04em", color: C.text }}>
                {f < T.away ? "You cannot watch a chart all day." : "So do not."}
              </div>
            </div>

            {/* the walk */}
            <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
              <line
                x1={X0} y1={py(TARGET)} x2={X1} y2={py(TARGET)}
                stroke={C.gold} strokeWidth={2} strokeDasharray="10 9"
                opacity={ease(f, T.target, T.target + 24) * 0.85}
              />
              <text
                x={X1 - 4} y={py(TARGET) - 14} textAnchor="end"
                fontFamily={FONT.mono} fontSize={19} fill={C.gold}
                opacity={ease(f, T.target, T.target + 24)}
              >
                your price &middot; {TARGET.toFixed(2)}
              </text>
              <path d={path} fill="none" stroke={crossed ? C.honey : C.muted} strokeWidth={3.5}
                    strokeLinejoin="round" strokeLinecap="round" opacity={0.95} />
              {drawn > 1 && (
                <circle
                  cx={px(drawn - 1)} cy={py(last)} r={crossed ? 11 : 7}
                  fill={crossed ? C.gold : C.muted}
                  opacity={crossed ? 1 : 0.8}
                  style={{ filter: crossed ? `drop-shadow(0 0 16px ${C.gold})` : "none" }}
                />
              )}
            </svg>

            {/* the order, written once and then left alone */}
            {showOrder && (
              <div style={{
                position: "absolute", left: 92, top: 690, width: 760,
                opacity: ease(f, T.setPrice, T.setPrice + 26),
                background: "rgba(16,16,16,0.9)", border: `1px solid ${C.line}`,
                borderRadius: 22, padding: "26px 30px",
              }}>
                <div style={{ fontFamily: FONT.mono, fontSize: 14, letterSpacing: ".2em", textTransform: "uppercase", color: C.gold, marginBottom: 20 }}>
                  Your order
                </div>
                <div style={{ display: "flex", gap: 46 }}>
                  <Row label="Sell" value="0.05" unit="ETH" lift={ease(f, T.setPrice + 10, T.setPrice + 34)} big />
                  <Row label="Market pays now" value={MARKET.toFixed(6)} unit="USDG" lift={ease(f, T.setPrice + 22, T.setPrice + 46)} />
                  <Row label="You want" value={TARGET.toFixed(2)} unit="USDG" lift={ease(f, T.target, T.target + 26)} tone={C.gold} big />
                </div>
              </div>
            )}

            {/* who fills it */}
            {f > T.anyone - 14 && f < T.fills + 40 && (
              <div style={{
                position: "absolute", left: 900, top: 700, width: 620,
                opacity: ease(f, T.anyone, T.anyone + 26) * (1 - ease(f, T.fills + 20, T.fills + 44)),
                fontFamily: FONT.body, fontSize: 25, color: C.muted, lineHeight: 1.45,
              }}>
                Anyone can fill it, so nobody has to be trusted to watch it. The
                contract checks the price itself, and a fill that does not reach
                yours simply fails.
              </div>
            )}

            {/* it arrives */}
            {f > T.filled && (
              <div style={{
                position: "absolute", left: 900, top: 706,
                opacity: ease(f, T.filled, T.filled + 24),
              }}>
                <div style={{ fontFamily: FONT.mono, fontSize: 14.5, letterSpacing: ".2em", textTransform: "uppercase", color: C.gold, marginBottom: 9 }}>
                  Filled at your price
                </div>
                <div style={{ fontFamily: FONT.mono, fontSize: 46, fontWeight: 600, color: C.honey }}>
                  {TARGET.toFixed(2)} <span style={{ fontSize: 24, color: C.muted }}>USDG</span>
                </div>
              </div>
            )}
          </>
        ) : (
          <div style={{ position: "absolute", left: 92, top: 300, width: 1500, opacity: ease(f, T.close, T.close + 26) }}>
            <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 96, letterSpacing: "-.05em", color: C.text, lineHeight: 1 }}>
              Set your price.
            </div>
            <div style={{
              fontFamily: FONT.display, fontWeight: 700, fontSize: 96, letterSpacing: "-.05em", lineHeight: 1,
              background: "linear-gradient(96deg,#f8fff0,#e6ffb3 24%,#c9f56e 54%,#a3e635)",
              WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent",
              opacity: ease(f, T.close + 16, T.close + 40),
            }}>
              Walk away.
            </div>
            <div style={{
              marginTop: 34, opacity: ease(f, T.line, T.line + 26),
              fontFamily: FONT.body, fontSize: 28, color: C.muted, lineHeight: 1.45, maxWidth: 1120,
            }}>
              No operator, no keeper you have to trust, and you can cancel and take
              your funds back at any time.{" "}
              <span style={{ color: C.text }}>Limit orders, coming to 4663.</span>
            </div>
          </div>
        )}

        <div style={{ position: "absolute", left: 1746, top: 900 + bob, opacity: ease(f, T.chart, T.chart + 30) }}>
          <Facet
            size={128}
            expression={crossed ? "cheer" : f > T.away ? "happy" : "focus"}
            blink={blink}
            lookX={-3}
            tilt={Math.sin(f / 72) * 2}
            glow={0.45}
            charge={0.4 + Math.sin(f / 25) * 0.2}
            uid="lom"
          />
        </div>
      </AbsoluteFill>

      <EndCard tagline="Set your price. Walk away." delay={T.end} />
    </Stage>
  );
};
