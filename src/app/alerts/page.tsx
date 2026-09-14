import type { Metadata } from "next";
import { AlertsView } from "@/components/alerts-view";

export const metadata: Metadata = {
  title: "Alerts",
  description:
    "Watch a wallet or a dev on Robinhood Chain and get alerted when it launches, buys, sells or moves tokens. Read live from chain 4663.",
};

export default function AlertsPage() {
  return (
    <div className="page-pad" style={{ maxWidth: 1000, margin: "0 auto", padding: "40px 22px 0" }}>
      <div style={{ marginBottom: 24 }}>
        <div className="kicker" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className="live-dot" />
          Scanned every block
        </div>
        <h1
          className="font-display h-display"
          style={{ fontSize: "clamp(30px,4vw,44px)", fontWeight: 700, margin: "12px 0 0" }}
        >
          Wallet <span className="spectrum-text">alerts</span>
        </h1>
        <p className="lede" style={{ color: "var(--muted)", fontSize: 15.5, lineHeight: 1.6, maxWidth: 640, marginTop: 12 }}>
          Watch a wallet or a dev. When it launches a token, buys, sells or moves one, you hear about it
          within seconds. Your watchlist is kept in this browser and nowhere else: the server is asked
          what those addresses did and keeps no record of the question.
        </p>
      </div>

      <AlertsView />
    </div>
  );
}
