"use client";

import { useState, type FormEvent } from "react";
import { apiUrl, authFetch } from "../lib/auth";
import { getApiErrorMessage } from "../lib/ui";
import type { Locker } from "./LockersList";

export default function LockerNameEditor({ locker, changed }: { locker: Locker; changed: () => void }) {
  const [name, setName] = useState(locker.displayName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await authFetch(apiUrl("/lockers/" + encodeURIComponent(locker.id)), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: name.trim() || null }),
      });
      if (!response.ok) throw Error(getApiErrorMessage(await response.json().catch(() => null), "Could not save locker name"));
      await changed();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save locker name");
    } finally { setBusy(false); }
  }
  return (
    <details>
      <summary>Edit display name</summary>
      <form className="form-grid" onSubmit={save}>
        <label className="field">Display name
          <input value={name} maxLength={50} placeholder={locker.code} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="button" disabled={busy}>{busy ? "Saving…" : "Save name"}</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  );
}
