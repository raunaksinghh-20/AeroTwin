import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";

import { useTelemetryStore } from "../store/telemetryStore";
import { useSettingsStore } from "../store/settingsStore";
import { updateBackendUdpPort } from "../lib/tauriCommands";
import type { SystemData, Telemetry } from "../types/telemetry";


/* ── Shape of the JSON emitted by Rust after binary parse ── */

interface EspStructTelemetry {
  batteryVoltage: number;
  batteryCurrent: number;
  fcVoltage: number;
  fcCurrent: number;
  dcBusVoltage: number;
  dcBusCurrent: number;
  motorPower: number;
  batteryPercent: number;
  h2Percent: number;
  batteryContribution: number;
  fcContribution: number;
  batteryPower: number;
  fcPower: number;
  dcBusPower: number;
  /** Estimated battery hours remaining, 0 = not yet available from ESP32 */
  batteryRemainingTime: number;
  /** Estimated H2 fuel hours remaining, 0 = not yet available from ESP32 */
  H2remainingTime: number;
  /** Attitude in degrees */
  roll: number;
  pitch: number;
  yaw: number;
  system: SystemData | null;
}


/**
 * Map the ESP32 TelemetryData struct payload into the full
 * `Telemetry` interface consumed by the rest of the dashboard.
 */
function mapEspToTelemetry(esp: EspStructTelemetry): Telemetry {
  const batPct = esp.batteryPercent > 0 ? esp.batteryPercent : esp.batteryContribution;
  const h2Pct  = esp.h2Percent > 0 ? esp.h2Percent : esp.fcContribution;

  return {
    timestamp: Date.now(),

    flight:   {
      altitude: 0,
      speed: 0,
      roll:  esp.roll  ?? 0,
      pitch: esp.pitch ?? 0,
      yaw:   esp.yaw   ?? 0,
    },
    gps:      { latitude: 0, longitude: 0, satellites: 0 },
    signal:   { rssi: -45 },

    battery: {
      voltage:       esp.batteryVoltage,
      current:       esp.batteryCurrent,
      percentage:    batPct,
      temperature:   25,
      batteryRemainingTime: esp.batteryRemainingTime > 0 ? esp.batteryRemainingTime : undefined,
    },

    fuelCell: {
      voltage:         esp.fcVoltage,
      current:         esp.fcCurrent,
      temperature:     esp.system?.temperature ?? 35,
      tankPercentage:  h2Pct,
      pressure:        esp.system?.pressureBar ?? 1.5,
      H2remainingTime: esp.H2remainingTime > 0 ? esp.H2remainingTime : undefined,
    },

    dcBus: {
      voltage: esp.dcBusVoltage,
      current: esp.dcBusCurrent,
    },

    motor: {
      power: esp.motorPower > 0 ? esp.motorPower : (esp.dcBusPower > 0 ? esp.dcBusPower : (esp.batteryPower + esp.fcPower)),
    },

    system: esp.system ?? undefined,

    /* ── Extended fields from binary protocol ────────────── */
    fcPower:              esp.fcPower,
    batteryPower:         esp.batteryPower,
    dcBusPower:           esp.dcBusPower,
    fcContribution:       esp.fcContribution,
    batteryContribution:  esp.batteryContribution,
  } as Telemetry;
}


/**
 * Mount this hook ONCE at the top level (App.tsx).
 * Syncs saved UDP port with Rust backend and listens to telemetry packets.
 */
export function useTauriTelemetry(): void {
  useEffect(() => {
    const store = useTelemetryStore.getState();
    store.resetMission();
    store.setConnectionStatus("disconnected");

    const savedPort = useSettingsStore.getState().udpPort;
    if (savedPort && savedPort !== 8888) {
      updateBackendUdpPort(savedPort).catch(() => {});
    }

    let watchdogTimer: ReturnType<typeof setTimeout> | null = null;

    // Listen to parsed struct telemetry from Rust backend
    const unlistenTelemetry = listen<string>("udp-telemetry", (event) => {
      try {
        const esp: EspStructTelemetry = JSON.parse(event.payload);
        const snapshot = mapEspToTelemetry(esp);

        store.setConnectionStatus("connected");
        store.updateTelemetry(snapshot);

        // Reset watchdog: if no packets arrive for configured timeout → disconnected
        const timeoutMs = useSettingsStore.getState().watchdogTimeoutMs || 3500;
        if (watchdogTimer) clearTimeout(watchdogTimer);
        watchdogTimer = setTimeout(() => {
          store.setConnectionStatus("disconnected");
        }, timeoutMs);
      } catch (err) {
        console.warn("[UDP Telemetry] Failed to parse binary telemetry JSON:", err, event.payload);
      }
    });

    // Also listen for raw non-binary messages (debugging / future extensibility)
    const unlistenRaw = listen<string>("udp-message", (event) => {
      console.debug("[UDP Raw]", event.payload);
    });

    return () => {
      if (watchdogTimer) clearTimeout(watchdogTimer);
      unlistenTelemetry.then((unlisten) => unlisten());
      unlistenRaw.then((unlisten) => unlisten());
    };
  }, []);
}

