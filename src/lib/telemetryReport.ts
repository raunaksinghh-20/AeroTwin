/* ────────────────────────────────────────────────────────
   AEROTWIN — TELEMETRY ANALYSIS PDF REPORT
   Summarises a set of telemetry frames and saves it as a PDF.
   ──────────────────────────────────────────────────────── */

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

import { evaluateTelemetryAlerts } from "./thresholds";
import type { Telemetry } from "../types/telemetry";

/** Returns undefined when the board did not send the value. */
type Metric = [name: string, unit: string, read: (f: Telemetry) => number | undefined];

const METRICS: Metric[] = [
  ["Battery voltage", "V", (f) => f.battery.voltage],
  ["Battery current", "A", (f) => f.battery.current],
  ["Battery power", "W", (f) => f.batteryPower ?? f.battery.voltage * f.battery.current],
  ["Fuel cell voltage", "V", (f) => f.fuelCell.voltage],
  ["Fuel cell current", "A", (f) => f.fuelCell.current],
  ["Fuel cell power", "W", (f) => f.fcPower ?? f.fuelCell.voltage * f.fuelCell.current],
  ["DC bus voltage", "V", (f) => f.dcBus.voltage],
  ["DC bus current", "A", (f) => f.dcBus.current],
  ["DC bus power", "W", (f) => f.dcBusPower ?? f.dcBus.voltage * f.dcBus.current],
  ["Motor power", "W", (f) => f.motor?.power ?? 0],
  ["Altitude", "m", (f) => f.flight.altitude],
  ["Airspeed", "m/s", (f) => f.flight.speed],
  ["Signal (RSSI)", "dBm", (f) => f.signal.rssi],
  ["Battery remaining", "%", (f) => f.battery.percentage],
  ["Battery time left", "h", (f) => f.battery.batteryRemainingTime],
  ["Rear throttle", "%", (f) => f.system?.throttlePercent],
  ["Expected power", "W", (f) => f.system?.expectedPower],
  ["Actual power", "W", (f) => f.system?.actualPower],
  ["H2 remaining", "%", (f) => f.fuelCell.tankPercentage],
  ["H2 mass", "g", (f) => f.system?.h2Grams],
  ["H2 time left", "h", (f) => f.fuelCell.H2remainingTime],
  ["Tank pressure", "bar", (f) => f.system?.pressureBar],
  ["Temperature", "°C", (f) => f.system?.temperature],
  ["Roll", "deg", (f) => f.flight.roll],
  ["Pitch", "deg", (f) => f.flight.pitch],
  ["Yaw", "deg", (f) => f.flight.yaw],
  ["GPS satellites", "", (f) => f.gps.satellites],
];

/** On/off outputs reported by the board. */
const STATES: [name: string, read: (f: Telemetry) => boolean | undefined][] = [
  ["Solenoid valve", (f) => f.system?.solenoidOpen],
  ["FC fan", (f) => f.system?.fcFanOn],
];

/** Integrates power over time (Wh), ignoring gaps longer than 5 s. */
function energyWh(frames: Telemetry[], read: (f: Telemetry) => number): number {
  let joules = 0;
  for (let i = 1; i < frames.length; i++) {
    const dt = (frames[i].timestamp - frames[i - 1].timestamp) / 1000;
    if (dt > 0 && dt <= 5) joules += ((read(frames[i]) + read(frames[i - 1])) / 2) * dt;
  }
  return joules / 3600;
}

/** Start and stop times of a recording, epoch ms. */
export interface RecordingSession {
  start: number;
  end: number;
}

/**
 * Builds and downloads the report.
 * `fullFrames` is true for a timed recording, false for the recent history.
 */
export function downloadTelemetryReport(frames: Telemetry[], fullFrames: boolean, filename: string, session?: RecordingSession) {
  const first = frames[0];
  const last = frames[frames.length - 1];

  const doc = new jsPDF();
  let y = 18;

  const section = (title: string, head: string[], body: string[][]) => {
    if (y > 260) {
      doc.addPage();
      y = 18;
    }
    doc.setFontSize(12);
    doc.text(title, 14, y);
    autoTable(doc, {
      startY: y + 3,
      head: [head],
      body,
      styles: { fontSize: 9 },
      headStyles: { fillColor: [30, 41, 59] },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
  };

  doc.setFontSize(18);
  doc.text("AeroTwin Telemetry Analysis Report", 14, y);
  y += 12;

  section("Overview", ["Item", "Value"], [
    ["Generated", new Date().toLocaleString()],
    ["Data source", fullFrames ? "Recording" : "Recent history (up to the last 120 samples)"],
    ["First sample", new Date(first.timestamp).toLocaleString()],
    ["Last sample", new Date(last.timestamp).toLocaleString()],
    ...(session
      ? [
          ["Recording started", new Date(session.start).toLocaleString()],
          ["Recording stopped", new Date(session.end).toLocaleString()],
        ]
      : []),
    ["Duration", `${(((session?.end ?? last.timestamp) - (session?.start ?? first.timestamp)) / 1000).toFixed(1)} s`],
    ["Samples", String(frames.length)],
  ]);

  const batteryWh = energyWh(frames, (f) => f.batteryPower ?? f.battery.voltage * f.battery.current);
  const fuelCellWh = energyWh(frames, (f) => f.fcPower ?? f.fuelCell.voltage * f.fuelCell.current);
  const totalWh = batteryWh + fuelCellWh;
  const share = (wh: number) => (totalWh > 0 && wh >= 0 ? `${((wh / totalWh) * 100).toFixed(0)}%` : "-");

  section("Energy summary", ["Source", "Energy (Wh)", "Share"], [
    ["Battery", batteryWh.toFixed(3), batteryWh >= 0 && fuelCellWh >= 0 ? share(batteryWh) : "-"],
    ["Fuel cell", fuelCellWh.toFixed(3), batteryWh >= 0 && fuelCellWh >= 0 ? share(fuelCellWh) : "-"],
    ["Motor (consumed)", energyWh(frames, (f) => f.motor?.power ?? 0).toFixed(3), "-"],
  ]);

  section("Channel statistics", ["Channel", "Unit", "Min", "Max", "Average", "Last"],
    METRICS.map(([name, unit, read]) => {
      const vals = frames.map(read).filter((v): v is number => v !== undefined);
      if (vals.length === 0) return [name, unit, "-", "-", "-", "-"];
      const min = vals.reduce((a, b) => Math.min(a, b));
      const max = vals.reduce((a, b) => Math.max(a, b));
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      return [name, unit, min.toFixed(2), max.toFixed(2), avg.toFixed(2), vals[vals.length - 1].toFixed(2)];
    }),
  );

  section("Valve and fan", ["Output", "Time on (% of samples)", "Last state"],
    STATES.map(([name, read]) => {
      const vals = frames.map(read).filter((v): v is boolean => v !== undefined);
      if (vals.length === 0) return [name, "-", "-"];
      const onShare = (vals.filter(Boolean).length / vals.length) * 100;
      return [name, `${onShare.toFixed(0)}%`, vals[vals.length - 1] ? "ON" : "OFF"];
    }),
  );

  // Group alerts by source and severity, keeping the latest message of each
  const alerts = new Map<string, { severity: string; source: string; message: string; count: number }>();
  for (const frame of frames) {
    for (const a of evaluateTelemetryAlerts(frame)) {
      const key = `${a.source}|${a.severity}|${a.id.replace(/-\d+$/, "")}`;
      alerts.set(key, {
        severity: a.severity.toUpperCase(),
        source: a.source,
        message: a.message,
        count: (alerts.get(key)?.count ?? 0) + 1,
      });
    }
  }

  section(fullFrames ? "Alerts during recording" : "Alerts in recent history",
    ["Severity", "Source", "Message", "Samples"],
    alerts.size > 0
      ? [...alerts.values()].map((a) => [a.severity, a.source, a.message, String(a.count)])
      : [["-", "-", "No threshold alerts", "-"]],
  );

  doc.save(filename);
}
