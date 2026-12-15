"use client";

import Image from "next/image";
import { Car, LayoutDashboard, LogOut, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import {
  completeTeslaOAuth, disconnectTesla, getReadableErrorMessage, getTeslaStatus,
  getVehicles, startTeslaOAuth, type TeslaStatus, type Vehicle,
} from "@/lib/api";
import { VehicleControlCard } from "./VehicleControlCard";

export function Dashboard() {
  const { userId, user, signOut } = useAuth();
  const [page, setPage] = useState<"overview" | "fleet">("overview");
  const [status, setStatus] = useState<TeslaStatus | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{kind:"success" | "error"; text:string} | null>(null);
  const oauthStarted = useRef(false);
  const loadGeneration = useRef(0);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const generation = ++loadGeneration.current;
    setBusy(true);
    try {
      const nextStatus = await getTeslaStatus(userId);
      const nextVehicles = nextStatus.linked ? await getVehicles(userId) : [];
      if (generation !== loadGeneration.current) return;
      setStatus(nextStatus);
      setVehicles(nextVehicles);
    } catch (error) {
      if (generation !== loadGeneration.current) return;
      setStatus(null);
      setVehicles([]);
      setBanner({kind:"error",text:getReadableErrorMessage(error)});
    } finally {
      if (generation === loadGeneration.current) setBusy(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId || oauthStarted.current) return;
    oauthStarted.current = true;
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const code = fragment.get("tesla_code"), state = fragment.get("tesla_state");
    const url = new URL(window.location.href);
    const failed = url.searchParams.get("linked") === "0";
    // OAuth parameters must never remain in page history or be passed to analytics.
    url.hash = "";
    url.searchParams.delete("linked");
    url.searchParams.delete("error");
    window.history.replaceState(null, "", url.pathname + url.search);
    void (async () => {
      if (code && state) {
        setBusy(true);
        try {
          await completeTeslaOAuth(userId, code, state);
          setBanner({kind:"success",text:"Tesla account connected."});
          setPage("fleet");
        } catch (error) {
          setBanner({kind:"error",text:getReadableErrorMessage(error)});
        }
      } else if (failed || code || state) {
        setBanner({kind:"error",text:"Tesla connection was not completed. Please reconnect."});
      }
      await refresh();
    })();
  }, [userId, refresh]);

  async function connect() {
    if (!userId || busy) return;
    setBusy(true);
    try { await startTeslaOAuth(userId); }
    catch (error) {
      setBanner({kind:"error",text:getReadableErrorMessage(error)});
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!userId || busy || !window.confirm("Disconnect this Tesla account from the test dashboard?")) return;
    ++loadGeneration.current;
    setBusy(true);
    setVehicles([]);
    try {
      await disconnectTesla(userId);
      setBanner({kind:"success",text:"Tesla account disconnected. Revoke the grant in Tesla account settings when finished."});
    } catch (error) {
      setBanner({kind:"error",text:getReadableErrorMessage(error)});
    }
    await refresh();
  }

  if (!userId) return null;

  return (
    <main className="min-h-screen bg-desat-0 text-accent-dark">
      <div className="mx-auto flex min-h-screen max-w-[1500px] flex-col lg:flex-row">
        <aside className="flex flex-col gap-5 border-b border-desat-2 bg-white p-6 lg:sticky lg:top-0 lg:h-screen lg:w-[248px] lg:shrink-0 lg:border-b-0 lg:border-r">
          <Image src="/assets/Parle_Logo.svg" alt="Parle" width={110} height={34} priority />
          <nav className="flex gap-2 lg:flex-col">
            {([{key:"overview",name:"Overview",Icon:LayoutDashboard},{key:"fleet",name:"Fleet",Icon:Car}] as const).map(({key,name,Icon})=>(
              <button key={key} type="button" onClick={()=>setPage(key)} className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold ${page===key?"bg-[#1d0633] text-white":"text-desat-7 hover:bg-desat-1"}`}>
                <Icon size={18}/>{name}
              </button>
            ))}
          </nav>
          <div className="mt-auto">
            <p className="mb-2 truncate text-xs text-desat-7">{user?.email}</p>
            <button type="button" onClick={()=>void signOut()} className="flex items-center gap-2 text-sm font-semibold"><LogOut size={16}/> Sign out</button>
          </div>
        </aside>
        <div className="min-w-0 flex-1 space-y-6 p-4 sm:p-8">
          <header className="flex items-center justify-between gap-3">
            <div><h1 className="text-3xl font-bold tracking-tight">{page==="overview"?"Overview":"Fleet"}</h1><p className="mt-1 text-sm text-desat-7">Your approved test vehicles and Tesla connection.</p></div>
            <button type="button" disabled={busy} onClick={()=>void refresh()} className="flex items-center gap-2 rounded-xl border border-desat-2 bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50"><RefreshCw size={16}/> Refresh</button>
          </header>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><strong>Live Tesla test environment.</strong> Commands operate real vehicles. Only use explicitly approved vehicles with the owner present and the vehicle safely parked. Sharing and rentals are disabled.</div>
          {banner && <p role="status" className={`rounded-xl p-4 text-sm ${banner.kind==="error"?"bg-red-50 text-red-800":"bg-emerald-50 text-emerald-800"}`}>{banner.text}</p>}
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-[20px] border border-desat-2 bg-white p-5">
            <div><h2 className="font-bold">Tesla connection</h2><p className="mt-1 text-sm text-desat-7">{status?.linked?"Connected":busy?"Checking account…":"Not connected"}</p></div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={()=>void connect()} className="rounded-xl bg-accent-dark px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">{status?.linked?"Reconnect Tesla":"Connect Tesla"}</button>
              {status?.linked&&<button type="button" disabled={busy} onClick={()=>void disconnect()} className="rounded-xl border border-desat-3 px-4 py-3 text-sm font-semibold disabled:opacity-50">Disconnect</button>}
            </div>
          </section>
          <section className="space-y-4">
            <div className="flex items-baseline justify-between"><h2 className="text-xl font-bold">Approved fleet</h2><span className="text-sm text-desat-7">{vehicles.length} vehicles</span></div>
            {vehicles.length===0 ? <div className="rounded-[20px] border border-desat-2 bg-white p-6 text-sm text-desat-7">{busy?"Loading…":status?.linked?"No approved vehicles were returned from this Tesla account. Contact the test administrator.":"Connect your Tesla account to view approved vehicles."}</div>:
              <div className="grid gap-5 xl:grid-cols-2">{vehicles.map(vehicle=><VehicleControlCard key={userId+":"+vehicle.id} userId={userId} vehicle={vehicle}/>)}</div>}
          </section>
        </div>
      </div>
    </main>
  );
}
