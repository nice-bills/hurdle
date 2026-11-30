"use client";

import { useEffect, useState } from "react";
import { useAccount } from "wagmi";

/**
 * True while a previously connected wallet is being restored (page reload, iOS tab restore, return from the wallet app),
 * so the header shows a quiet placeholder instead of flashing "Connect".
 */
export function useWalletRestoring() {
  const { status } = useAccount();
  const [hint, setHint] = useState(false);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem("wagmi.recentConnectorId")) {
        setHint(true);
        const t = setTimeout(() => setHint(false), 4000);
        return () => clearTimeout(t);
      }
    } catch {}
  }, []);
  useEffect(() => {
    if (status === "reconnecting") setSeen(true);
  }, [status]);
  return status === "reconnecting" || (hint && !seen && status === "disconnected");
}
