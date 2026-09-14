"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { WagmiProvider } from "wagmi";
import { wagmiConfig } from "@/lib/wagmi";
import { ToastProvider } from "./toast";
import { SafeModeProvider } from "./safe-text";
import { WatchProvider } from "./watch-provider";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 20_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <SafeModeProvider>
          <ToastProvider>
            <WatchProvider>{children}</WatchProvider>
          </ToastProvider>
        </SafeModeProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
