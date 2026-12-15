"use client";

/**
 * Management card for a single vehicle (owned or temporarily shared):
 *  - vehicle name / VIN / live state badges
 *  - basic live status (battery, range, charging, lock)
 *  - command buttons (wake, lock, unlock, enable-drive, ready) — permission-aware
 *  - owner: share-access controls (code + active guests) and local scheduling
 *  - guest: temporary-access badge + only the commands they're allowed to run
 *
 * No "recent activity" log section (removed by product request).
 */

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  enableDriveVehicle,
  getReadableErrorMessage,
  getVehicleStatus,
  lockVehicle,
  readyVehicle,
  unlockVehicle,
  wakeVehicle,
  type Vehicle,
  type VehiclePermissions,
  type VehicleStatus,
} from "@/lib/api";
import { StatusBadge } from "./StatusBadge";
import { Badge } from "./Badge";
import { formatExpiry, useNow } from "@/lib/format";

/** Background status refresh cadence for selected vehicles. */
const AUTO_REFRESH_MS = 30_000;

type CommandKey = "wake" | "lock" | "unlock" | "enable-drive" | "ready";

type CommandFeedback = { kind: "success" | "error"; text: string } | null;

const PERMISSION_BY_COMMAND: Record<CommandKey, keyof VehiclePermissions> = {
  wake: "wake",
  lock: "lock",
  unlock: "unlock",
  "enable-drive": "enableDrive",
  ready: "ready",
};

function stateTone(state: string): "online" | "asleep" | "offline" | "neutral" {
  const s = state.toLowerCase();
  if (s === "online") return "online";
  if (s === "asleep") return "asleep";
  if (s === "offline") return "offline";
  return "neutral";
}

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function VehicleControlCard({
  userId,
  vehicle,
  shared = false,
  permissions,
  expiresAt,
}: {
  userId: string;
  vehicle: Vehicle;
  /** True when this card represents a vehicle shared *with* the current user. */
  shared?: boolean;
  /** Allowed commands for a guest (ignored for owned vehicles). */
  permissions?: VehiclePermissions;
  /** ISO expiry of the guest's temporary access. */
  expiresAt?: string;
}) {
  const vehicleId = vehicle.id;
  const now = useNow();

  const statusAllowed = !shared || permissions?.status !== false;

  const canRun = useCallback(
    (key: CommandKey): boolean => {
      if (!shared) return true;
      return permissions?.[PERMISSION_BY_COMMAND[key]] === true;
    },
    [shared, permissions],
  );

  // ── Status ──
  const [status, setStatus] = useState<VehicleStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusLoading, setStatusLoading] = useState(statusAllowed);
  const [statusVersion, setStatusVersion] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  // ── Commands ──
  const [activeCommand, setActiveCommand] = useState<CommandKey | null>(null);
  const [feedback, setFeedback] = useState<CommandFeedback>(null);

  const mountedRef = useRef(true);
  const activeCommandRef = useRef<CommandKey | null>(activeCommand);
  useEffect(() => {
    activeCommandRef.current = activeCommand;
  }, [activeCommand]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadStatus = useCallback(
    async (opts: { background: boolean }) => {
      try {
        const s = await getVehicleStatus(userId, vehicleId);
        if (!mountedRef.current) return;
        setStatus(s);
        setStatusError(null);
        setLastUpdated(new Date().toISOString());
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = getReadableErrorMessage(err);
        setStatusError(msg);
        if (!opts.background) setStatus(null);
      } finally {
        if (mountedRef.current) setStatusLoading(false);
      }
    },
    [userId, vehicleId],
  );

  // Foreground load (mount + manual refresh) — deferred a tick so no state
  // update happens synchronously in the effect.
  useEffect(() => {
    if (!statusAllowed) return;
    const timer = window.setTimeout(
      () => void loadStatus({ background: false }),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [loadStatus, statusVersion, statusAllowed]);

  // Auto-refresh while visible and idle.
  useEffect(() => {
    if (!statusAllowed) return;
    const canRefresh = () =>
      document.visibilityState === "visible" &&
      activeCommandRef.current === null;
    const interval = window.setInterval(() => {
      if (canRefresh()) void loadStatus({ background: true });
    }, AUTO_REFRESH_MS);
    const onVisibility = () => {
      if (canRefresh()) void loadStatus({ background: true });
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadStatus, statusAllowed]);

  function refreshStatus() {
    setStatusError(null);
    setStatusLoading(true);
    setStatusVersion((v) => v + 1);
  }

  async function runCommand(key: CommandKey) {
    if (activeCommandRef.current || !canRun(key)) return;

    if (["wake", "lock", "unlock"].includes(key) && !window.confirm(`${commandLabel(key)} ${vehicle.name} (real vehicle)? Confirm only when safe.`)) return;
    if (
      (key === "ready" || key === "enable-drive") &&
      !window.confirm(
        `${key === "ready" ? "Ready" : "Enable drive on"} ${vehicle.name}? This unlocks the car and makes it drivable.`,
      )
    ) {
      return;
    }

    activeCommandRef.current = key;
    setActiveCommand(key);
    setFeedback(null);
    try {
      switch (key) {
        case "wake":
          await wakeVehicle(userId, vehicleId);
          break;
        case "lock":
          await lockVehicle(userId, vehicleId);
          break;
        case "unlock":
          await unlockVehicle(userId, vehicleId);
          break;
        case "enable-drive":
          await enableDriveVehicle(userId, vehicleId);
          break;
        case "ready":
          await readyVehicle(userId, vehicleId);
          break;
      }
      setFeedback({ kind: "success", text: `${commandLabel(key)} sent.` });
      if (statusAllowed) setStatusVersion((v) => v + 1);
    } catch (err) {
      setFeedback({
        kind: "error",
        text: getReadableErrorMessage(err),
      });
    } finally {
      activeCommandRef.current = null;
      setActiveCommand(null);
    }
  }

  const batteryText =
    status?.batteryLevel != null ? `${status.batteryLevel}%` : "—";
  const rangeText =
    status?.rangeKm != null ? `${Math.round(status.rangeKm)} km` : "—";
  const expiry = shared && expiresAt ? formatExpiry(expiresAt, now) : null;

  return (
    <article className="flex flex-col gap-5 rounded-[22px] border border-desat-2 bg-white p-6 shadow-[0_14px_38px_rgba(29,6,51,0.05)]">
      {/* ── Header ── */}
      <header className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="relative h-12 w-20 shrink-0">
            <Image
              src={vehicle.image}
              alt={vehicle.name}
              fill
              sizes="80px"
              className="object-contain"
            />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-base font-bold text-accent-dark">
              {vehicle.name}
            </h3>
            {vehicle.vin && (
              <p className="truncate font-mono text-xs text-desat-7">
                {vehicle.vin}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          {shared && (
            <Badge
              tone={expiry ? (expiry.tone === "ok" ? "temporary" : expiry.tone) : "temporary"}
            >
              {expiry?.tone === "expired"
                ? "Expired"
                : expiry?.label ?? "Shared"}
            </Badge>
          )}
          {status && (
            <StatusBadge
              label={status.state || "unknown"}
              tone={stateTone(status.state)}
            />
          )}
          {status?.isLocked != null && (
            <StatusBadge
              label={status.isLocked ? "Locked" : "Unlocked"}
              tone={status.isLocked ? "locked" : "unlocked"}
            />
          )}
        </div>
      </header>

      {/* ── Live status ── */}
      <section>
        {!statusAllowed ? (
          <p className="text-sm text-desat-7">
            Live status isn&apos;t shared for this temporary access.
          </p>
        ) : statusLoading && status === null ? (
          <p className="text-sm text-desat-7">Loading status…</p>
        ) : status === null && statusError ? (
          <div className="flex items-center justify-between rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            <span>{statusError}</span>
            <button
              type="button"
              onClick={refreshStatus}
              className="ml-3 font-medium underline-offset-2 hover:underline"
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            {statusError && (
              <div className="mb-3 flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <span>Couldn&apos;t refresh: {statusError}</span>
                <button
                  type="button"
                  onClick={refreshStatus}
                  className="ml-3 font-medium underline-offset-2 hover:underline"
                >
                  Retry
                </button>
              </div>
            )}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
              <Stat label="Battery" value={batteryText} />
              <Stat label="Range" value={rangeText} />
              <Stat label="Charging" value={status?.chargingState ?? "—"} />
              <Stat
                label="Lock"
                value={
                  status?.isLocked == null
                    ? "—"
                    : status.isLocked
                    ? "Locked"
                    : "Unlocked"
                }
              />
            </dl>
          </>
        )}
        {statusAllowed && (
          <p className="mt-3 text-xs text-desat-7">
            Last refreshed: {formatTime(lastUpdated)}
            <span className="ml-1">· auto-refreshes every 30s</span>
          </p>
        )}
      </section>

      {/* ── Command feedback ── */}
      {feedback && (
        <p
          role="status"
          className={`rounded-lg px-3 py-2 text-sm ${
            feedback.kind === "success"
              ? "bg-emerald-50 text-emerald-800"
              : "bg-red-50 text-red-700"
          }`}
        >
          {feedback.text}
        </p>
      )}

      {/* ── Commands ── */}
      <section className="flex flex-wrap gap-2">
        <CommandButton
          label="Wake"
          busy={activeCommand === "wake"}
          disabled={activeCommand !== null || !canRun("wake")}
          hidden={!canRun("wake")}
          onClick={() => runCommand("wake")}
        />
        <CommandButton
          label="Lock"
          busy={activeCommand === "lock"}
          disabled={activeCommand !== null || !canRun("lock")}
          hidden={!canRun("lock")}
          onClick={() => runCommand("lock")}
        />
        <CommandButton
          label="Unlock"
          busy={activeCommand === "unlock"}
          disabled={activeCommand !== null || !canRun("unlock")}
          hidden={!canRun("unlock")}
          onClick={() => runCommand("unlock")}
        />
        <CommandButton
          label="Enable drive"
          busy={activeCommand === "enable-drive"}
          disabled={activeCommand !== null || !canRun("enable-drive")}
          hidden={!canRun("enable-drive")}
          onClick={() => runCommand("enable-drive")}
        />
        <CommandButton
          label="Ready"
          busy={activeCommand === "ready"}
          disabled={activeCommand !== null || !canRun("ready")}
          hidden={!canRun("ready")}
          onClick={() => runCommand("ready")}
          primary
        />
        {statusAllowed && (
          <CommandButton
            label="Refresh status"
            busy={statusLoading}
            disabled={activeCommand !== null}
            onClick={refreshStatus}
            variant="ghost"
          />
        )}
      </section>

    </article>
  );
}

function commandLabel(key: CommandKey): string {
  switch (key) {
    case "wake":
      return "Wake";
    case "lock":
      return "Lock";
    case "unlock":
      return "Unlock";
    case "enable-drive":
      return "Enable drive";
    case "ready":
      return "Ready";
  }
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-desat-7">{label}</dt>
      <dd className="text-sm font-medium capitalize text-accent-dark">{value}</dd>
    </div>
  );
}

function CommandButton({
  label,
  busy,
  disabled,
  hidden,
  onClick,
  primary,
  variant,
}: {
  label: string;
  busy: boolean;
  disabled: boolean;
  hidden?: boolean;
  onClick: () => void;
  primary?: boolean;
  variant?: "ghost";
}) {
  if (hidden) return null;
  const base =
    "rounded-xl px-3.5 py-2 text-sm font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50";
  const style = primary
    ? "bg-accent-primary text-white hover:opacity-90"
    : variant === "ghost"
    ? "text-accent-dark hover:bg-desat-1"
    : "border border-desat-3 text-accent-dark hover:bg-desat-1";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`${base} ${style}`}
    >
      {busy ? "…" : label}
    </button>
  );
}

