"use client";
import { useState } from "react";
import type { FormEvent } from "react";
import { apiUrl, authFetch } from "../lib/auth";
import { getApiErrorMessage } from "../lib/ui";
import type { Locker } from "./LockersList";

export default function MapLocationEditor({ locker, changed }: { locker: Locker; changed: () => void }) {
  const [lat, setLat] = useState(String(locker.latitude ?? ""));
  const [lon, setLon] = useState(String(locker.longitude ?? ""));
  const [published, setPublished] = useState(locker.mapPublished === true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const latitude = lat.trim() === "" ? null : Number(lat);
    const longitude = lon.trim() === "" ? null : Number(lon);
    if (!((latitude === null && longitude === null && !published) ||
      (latitude !== null && longitude !== null && Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180))) {
      setMessage("Enter both valid coordinates, or clear both and unpublish."); return;
    }
    setBusy(true); setMessage("");
    try {
      const response = await authFetch(apiUrl("/lockers/" + encodeURIComponent(locker.id) + "/map-location"), {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ latitude, longitude, mapPublished: published }),
      });
      if (!response.ok) throw Error(getApiErrorMessage(await response.json().catch(() => null), "Could not save location"));
      setMessage("Saved"); changed();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not save location"); }
    finally { setBusy(false); }
  }
  return <details>
    <summary style={{ cursor: "pointer" }}>Map location</summary>
    <form onSubmit={save} className="form-grid" style={{ minWidth: 180 }}>
      <label className="field">Latitude<input type="number" step="any" min={-90} max={90} value={lat} onChange={e => setLat(e.target.value)} /></label>
      <label className="field">Longitude<input type="number" step="any" min={-180} max={180} value={lon} onChange={e => setLon(e.target.value)} /></label>
      <label><input type="checkbox" checked={published} onChange={e => setPublished(e.target.checked)} /> Publish to customer map</label>
      <p className="metric-note">Published coordinates are visible to customers with API access. Do not publish private addresses in production.</p>
      <button type="submit" className="button" disabled={busy}>{busy ? "Saving…" : "Save location"}</button>
      {message && <p role="status">{message}</p>}
    </form>
  </details>;
}
