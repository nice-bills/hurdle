"use client";

import { useState } from "react";
import { NAME_MAX, cleanName, nameOverride, useNameOverrides, useSaveVaultName } from "@/lib/vault-names";
import { btn, inputCls } from "./ui";

/** The curator names their vault: one field, one Save (a wallet signature, no gas). */
export function VaultNameField({ vault, current, initial }: { vault: string; current: string | null; initial?: string }) {
  const [name, setName] = useState(initial ?? current ?? "");
  const { save, st } = useSaveVaultName();
  const busy = st.s === "signing" || st.s === "saving";
  const clean = cleanName(name);
  useNameOverrides();
  const o = nameOverride(vault);
  const same = clean === ((o !== undefined ? o : current) ?? "");
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <label htmlFor={`name-${vault}`} className="sr-only">Vault name</label>
        <input
          id={`name-${vault}`}
          className={inputCls + " min-w-0 flex-1"}
          placeholder="Name your vault"
          maxLength={NAME_MAX}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="button" className={btn.ghost + " shrink-0"} disabled={busy || same} onClick={() => save(vault, clean)}>
          {st.s === "signing" ? "Sign…" : st.s === "saving" ? "Saving…" : "Save"}
        </button>
      </div>
      {st.s === "saved" && same && <p className="px-1 text-[12.5px] text-good">Saved.</p>}
      {st.s === "failed" && <p className="px-1 text-[12.5px] text-bad">{st.msg}</p>}
      {st.s === "signing" && <p className="px-1 text-[12.5px] text-ink-2">Sign the message in your wallet. It costs no gas.</p>}
    </div>
  );
}
