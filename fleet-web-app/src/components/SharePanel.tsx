"use client";

import { useCallback, useEffect, useState } from "react";
import { getReadableErrorMessage, SHARE_DURATIONS, sharing, type GuestCommand, type ShareInvite, type SharedAccessList, type SharedGrant, type SharedStatus, type Vehicle } from "@/lib/api";

const card = "rounded-[22px] border border-desat-2 bg-white p-5 sm:p-6";
const field = "w-full rounded-xl border border-desat-3 bg-white px-3 py-2.5 text-sm text-accent-dark";
const primary = "rounded-xl bg-accent-dark px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40";
const secondary = "rounded-xl border border-desat-3 px-4 py-2.5 text-sm font-semibold text-accent-dark disabled:opacity-40";
const formatExpiry = (iso: string) => new Date(iso).toLocaleString();
const nameFor = (row: { friendlyName: string | null }) => row.friendlyName || "Tesla";

function GuestVehicle({ grant, userId, reload }: { grant: SharedGrant; userId: string; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [status, setStatus] = useState<SharedStatus | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const expired = clock >= new Date(grant.expiresAt).getTime();

  async function action(command: GuestCommand | "status" | "end") {
    if (busy || (expired && command !== "end")) return;
    if (command === "enable-drive" && !window.confirm("Enable keyless driving on this shared Tesla? Only do this when you are the authorized driver and ready to drive.")) return;
    if (command === "end" && !window.confirm("End your access? This will not stop or automatically lock the vehicle.")) return;
    setBusy(true); setMessage(""); setError(false);
    try {
      if (command === "end") {
        await sharing.revoke(userId, grant.id);
        await reload();
      } else if (command === "status") {
        setStatus(await sharing.status(userId, grant.id));
      } else {
        await sharing.command(userId, grant.id, command);
        setMessage(command === "enable-drive" ? "Tesla accepted the drive authorization." : "Tesla accepted the command.");
        setStatus(null);
      }
    } catch (err) {
      setError(true); setMessage(getReadableErrorMessage(err));
    } finally { setBusy(false); }
  }

  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-accent-dark">{nameFor(grant)}</h3>
          <p className="mt-1 text-sm text-desat-7">{expired ? "Access expired" : `Access until ${formatExpiry(grant.expiresAt)}`}</p>
          <p className="mt-1 text-sm font-medium text-accent-dark">{grant.permissions.enableDrive ? "Driving permitted" : "Lock, unlock and wake only"}</p>
        </div>
        <button className={secondary} disabled={busy} onClick={() => void action("end")}>End access</button>
      </div>
      {status && !expired && <p className="mt-4 text-sm text-desat-7">{status.state}{status.batteryLevel !== null ? ` · ${status.batteryLevel}% battery` : ""}{status.isLocked !== null ? (status.isLocked ? " · Locked" : " · Unlocked") : ""}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className={secondary} disabled={busy || expired} onClick={() => void action("status")}>Refresh status</button>
        {([["wake", "Wake"], ["lock", "Lock"], ["unlock", "Unlock"]] as const).map(([command, label]) => (
          <button key={command} className={secondary} disabled={busy || expired} onClick={() => void action(command)}>{label}</button>
        ))}
        {grant.permissions.enableDrive && <button className={primary} disabled={busy || expired} onClick={() => void action("enable-drive")}>Enable drive</button>}
      </div>
      {busy && <p role="status" className="mt-3 text-sm text-desat-7">Contacting Tesla…</p>}
      {message && <p role="status" className={`mt-3 text-sm ${error ? "text-red-600" : "text-accent-dark"}`}>{message}</p>}
    </section>
  );
}

export function SharePanel({ userId, vehicles }: { userId: string; vehicles: Vehicle[] }) {
  const [data, setData] = useState<SharedAccessList | null>(null);
  const [vehicleId, setVehicleId] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [minutes, setMinutes] = useState(60);
  const [allowDrive, setAllowDrive] = useState(false);
  const [code, setCode] = useState("");
  const [created, setCreated] = useState<(ShareInvite & { code: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [listError, setListError] = useState("");
  const selected = vehicles.some(v => v.id === vehicleId) ? vehicleId : vehicles[0]?.id ?? "";

  const reload = useCallback(async () => {
    try { setData(await sharing.list(userId)); setListError(""); }
    catch (err) { setListError(getReadableErrorMessage(err)); }
  }, [userId]);

  useEffect(() => {
    const first = window.setTimeout(() => void reload(), 0);
    const timer = window.setInterval(() => void reload(), 15000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [reload]);

  async function perform(action: () => Promise<void>, success: string) {
    if (busy) return;
    setBusy(true); setMessage(""); setError(false);
    try { await action(); setMessage(success); await reload(); }
    catch (err) { setMessage(getReadableErrorMessage(err)); setError(true); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-5">
      <section className={card}>
        <div className="grid gap-5 lg:grid-cols-[1fr_1fr] lg:items-center">
          <div>
            <h2 className="text-lg font-bold text-accent-dark">Have a ride-share code?</h2>
            <p className="mt-2 text-sm text-desat-7">Redeem the code the owner sent you. You don’t need to connect a Tesla account.</p>
          </div>
          <form className="space-y-3" onSubmit={e => {
            e.preventDefault();
            void perform(async () => { await sharing.redeem(userId, code); setCode(""); }, "Vehicle access granted.");
          }}>
            <label className="block text-sm font-semibold text-accent-dark" htmlFor="share-code">Enter ride-share code</label>
            <input id="share-code" className={`${field} font-mono uppercase`} maxLength={100} autoComplete="off" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" value={code} onChange={e => setCode(e.target.value)} required />
            <button className={`${primary} w-full`} disabled={busy || !code.trim()}>Redeem</button>
          </form>
        </div>
      </section>

      {data?.asGuest.map(grant => <GuestVehicle key={grant.id} grant={grant} userId={userId} reload={reload} />)}

      <section className={card}>
        <h2 className="text-lg font-bold text-accent-dark">Share a vehicle</h2>
        <p className="mt-2 text-sm text-desat-7">Give a guest temporary access to a Tesla you own. The code works once and expires in 15 minutes.</p>
        {!vehicles.length ? <p className="mt-4 text-sm text-desat-7">Connect your Tesla and load your vehicles from Fleet to create a code.</p> : (
          <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={e => {
            e.preventDefault();
            if (allowDrive && !window.confirm("Allow this guest to unlock and drive your Tesla until their access expires? Only share with a person you authorize to drive.")) return;
            void perform(async () => {
              setCreated(await sharing.create(userId, { vehicleId: selected, guestEmail, minutes, allowDrive }));
              setAllowDrive(false);
            }, "Code created. Send it privately to your guest.");
          }}>
            <label className="space-y-2 text-sm font-semibold text-accent-dark">Vehicle
              <select className={field} value={selected} onChange={e => setVehicleId(e.target.value)}>{vehicles.map(v => <option key={v.id} value={v.id}>{v.name} · {v.vin.slice(-6)}</option>)}</select>
            </label>
            <label className="space-y-2 text-sm font-semibold text-accent-dark">Guest’s Parle account email
              <input type="email" className={field} value={guestEmail} onChange={e => setGuestEmail(e.target.value)} required maxLength={254} placeholder="guest@example.com" />
            </label>
            <label className="space-y-2 text-sm font-semibold text-accent-dark">Access duration (starts at redemption)
              <select className={field} value={minutes} onChange={e => setMinutes(Number(e.target.value))}>{SHARE_DURATIONS.map(d => <option key={d.minutes} value={d.minutes}>{d.label}</option>)}</select>
            </label>
            <label className="flex items-center gap-3 rounded-xl border border-desat-3 px-3 py-3 text-sm font-semibold text-accent-dark">
              <input type="checkbox" checked={allowDrive} onChange={e => setAllowDrive(e.target.checked)} />
              Allow driving (in addition to lock, unlock and wake)
            </label>
            <button className={primary} disabled={busy || !selected || !guestEmail.trim()}>Generate ride-share code</button>
          </form>
        )}
        {created && (
          <div className="mt-4 rounded-xl border border-desat-3 p-4">
            <p className="text-sm font-semibold text-accent-dark">Send this code to {created.guestEmail}</p>
            <p className="mt-2 break-all select-all font-mono text-lg font-bold text-accent-dark">{created.code}</p>
            <p className="mt-1 text-xs text-desat-7">Expires {formatExpiry(created.expiresAt)} · {created.allowDrive ? "Driving permitted" : "Driving not permitted"}. Copy it now; it cannot be retrieved later.</p>
            <div className="mt-3 flex gap-2">
              <button className={secondary} onClick={async () => {
                try { await navigator.clipboard.writeText(created.code); setError(false); setMessage("Code copied."); }
                catch { setError(true); setMessage("Select and copy the code manually."); }
              }}>Copy code</button>
              <button className={secondary} onClick={() => setCreated(null)}>Hide</button>
            </div>
          </div>
        )}
      </section>

      <section className={card}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-accent-dark">Manage sharing</h2>
          <button className={secondary} disabled={busy} onClick={() => void reload()}>Refresh</button>
        </div>
        {listError ? <p role="alert" className="mt-3 text-sm text-red-600">{listError}</p> : !data ? <p className="mt-3 text-sm text-desat-7">Loading access…</p> : !data.invites.length && !data.asOwner.length ? <p className="mt-3 text-sm text-desat-7">No active invitations or guests.</p> : null}
        {data?.invites.map(invite => (
          <div key={invite.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-desat-2 pt-3">
            <div><p className="font-semibold text-accent-dark">{nameFor(invite)} · {invite.guestEmail}</p><p className="text-sm text-desat-7">Awaiting redemption · {invite.allowDrive ? "Driving allowed" : "No driving"} · Expires {formatExpiry(invite.expiresAt)}</p></div>
            <button className={secondary} disabled={busy} onClick={() => void perform(async () => { await sharing.cancel(userId, invite.id); if (created?.id === invite.id) setCreated(null); }, "Code cancelled.")}>Cancel code</button>
          </div>
        ))}
        {data?.asOwner.map(grant => (
          <div key={grant.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-desat-2 pt-3">
            <div><p className="font-semibold text-accent-dark">{nameFor(grant)} · {grant.guestEmail}</p><p className="text-sm text-desat-7">{grant.permissions.enableDrive ? "Driving allowed" : "No driving"} · Access until {formatExpiry(grant.expiresAt)}</p></div>
            <button className={secondary} disabled={busy} onClick={() => {
              if (window.confirm("Revoke the guest’s future commands? This does not stop a vehicle or undo an already accepted command.")) void perform(async () => { await sharing.revoke(userId, grant.id); }, "Access revoked.");
            }}>Revoke access</button>
          </div>
        ))}
        <p className="mt-4 text-xs text-desat-7">Ending or expiring access blocks new Parle commands; it does not stop a moving Tesla or undo a command already accepted by Tesla.</p>
      </section>
      {busy && <p role="status" className="text-sm text-desat-7">Working…</p>}
      {message && <p role="status" className={`text-sm ${error ? "text-red-600" : "text-accent-dark"}`}>{message}</p>}
    </div>
  );
}
