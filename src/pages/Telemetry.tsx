/* ────────────────────────────────────────────────────────
   AEROTWIN — TELEMETRY DEEP DIVE PAGE
   Comprehensive time-series, metric breakdown, telemetry data
   exporting, and timed telemetry frame recording.
   ──────────────────────────────────────────────────────── */

import { useEffect, useRef, useState } from "react";
import { Circle, Download, FileSpreadsheet, FileText, Square, Terminal, Timer, Trash2, Waypoints, X } from "lucide-react";
import * as XLSX from "xlsx";

import InstrumentCard from "../components/common/InstrumentCard";
import TelemetryLineChart from "../charts/TelemetryLineChart";
import { downloadTelemetryReport, type RecordingSession } from "../lib/telemetryReport";
import { useTelemetryStore } from "../store/telemetryStore";
import type { Telemetry, TelemetryPoint } from "../types/telemetry";

import styles from "./Telemetry.module.css";


type CategoryTab = "ALL" | "GPS" | "BATTERY" | "FUEL_CELL" | "DC_BUS" | "COMMS";

const fmt = (v: number | undefined, digits: number) => (v === undefined ? "--" : v.toFixed(digits));
const fmtOnOff = (v: boolean | undefined) => (v === undefined ? "--" : v ? "ON" : "OFF");
const fmtHours = (h: number | undefined) => {
  if (h === undefined) return "--";
  const mins = Math.round(h * 60);
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
};

function ValueRow({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
      <span style={{ color: "var(--text-instrument)" }}>{label}</span>
      <span style={{ fontFamily: "var(--font-mono)", color: "var(--accent-cyan)", fontWeight: 600 }}>
        {value}{unit && value !== "--" ? ` ${unit}` : ""}
      </span>
    </div>
  );
}

const valueList = { padding: 12, background: "var(--surface-sunken)", borderRadius: 6, font: "var(--type-caption)", display: "flex", flexDirection: "column", gap: 6 } as const;

function calcStats(history: TelemetryPoint[], currentVal: number) {
  if (history.length === 0) return { min: currentVal, max: currentVal, avg: currentVal };
  const vals = history.map((p) => p.value);
  const min = Math.min(...vals, currentVal);
  const max = Math.max(...vals, currentVal);
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  return { min, max, avg };
}


/** One spreadsheet row, shared by the Excel and CSV exports. Blank = not sent by the board. */
function toExportRow(f: Telemetry) {
  return {
    "Timestamp (Local)": new Date(f.timestamp).toLocaleTimeString(),
    "Altitude (m)": f.flight.altitude,
    "Airspeed (m/s)": f.flight.speed,
    "Roll (deg)": f.flight.roll,
    "Pitch (deg)": f.flight.pitch,
    "Yaw (deg)": f.flight.yaw,
    "GPS Latitude": f.gps.latitude,
    "GPS Longitude": f.gps.longitude,
    "GPS Satellites": f.gps.satellites,
    "Battery Voltage (V)": f.battery.voltage,
    "Battery Current (A)": f.battery.current,
    "Battery Power (W)": f.batteryPower ?? f.battery.voltage * f.battery.current,
    "Battery Remaining (%)": f.battery.percentage,
    "Battery Time Left (h)": f.battery.batteryRemainingTime ?? "",
    "Rear Throttle (%)": f.system?.throttlePercent ?? "",
    "Fuel Cell Voltage (V)": f.fuelCell.voltage,
    "Fuel Cell Current (A)": f.fuelCell.current,
    "Fuel Cell Power (W)": f.fcPower ?? f.fuelCell.voltage * f.fuelCell.current,
    "Actual Power (W)": f.system?.actualPower ?? "",
    "Expected Power (W)": f.system?.expectedPower ?? "",
    "H2 Remaining (%)": f.fuelCell.tankPercentage,
    "H2 Mass (g)": f.system?.h2Grams ?? "",
    "H2 Time Left (h)": f.fuelCell.H2remainingTime ?? "",
    "Tank Pressure (bar)": f.system?.pressureBar ?? "",
    "Temperature (°C)": f.system?.temperature ?? "",
    "Solenoid Valve": f.system ? fmtOnOff(f.system.solenoidOpen) : "",
    "FC Fan": f.system ? fmtOnOff(f.system.fcFanOn) : "",
    "DC Bus Voltage (V)": f.dcBus.voltage,
    "DC Bus Current (A)": f.dcBus.current,
    "DC Bus Power (W)": f.dcBusPower ?? f.dcBus.voltage * f.dcBus.current,
    "Motor Power (W)": f.motor?.power ?? 0,
    "Radio RSSI (dBm)": f.signal.rssi,
  };
}

function formatDuration(ms: number) {
  const total = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}

export default function Telemetry() {
  const [activeTab, setActiveTab] = useState<CategoryTab>("ALL");
  const [showRawJson, setShowRawJson] = useState(false);
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);

  // Auto-dismiss notification toast after 5 seconds
  useEffect(() => {
    if (downloadMsg) {
      const timer = setTimeout(() => setDownloadMsg(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [downloadMsg]);

  // Recorder State (start / stop times in epoch ms)
  const [recordStart, setRecordStart] = useState<number | null>(null);
  const [recordEnd, setRecordEnd] = useState<number | null>(null);
  const [now, setNow] = useState<number>(0);
  const [recordedFrames, setRecordedFrames] = useState<Telemetry[]>([]);
  const isRecording = recordStart !== null && recordEnd === null;
  const durationMs = recordStart === null ? 0 : Math.max(0, (recordEnd ?? now) - recordStart);

  const current = useTelemetryStore((s) => s.current);
  const history = useTelemetryStore((s) => s.history);
  const recentFrames = useTelemetryStore((s) => s.frames);
  const connected = useTelemetryStore((s) => s.connectionStatus === "connected");

  // Buffer incoming frames during recording
  const recordedFramesRef = useRef<Telemetry[]>([]);

  // Capture incoming telemetry snapshots when recording is active
  useEffect(() => {
    // Skip the snapshot that was already on screen when recording started
    if (isRecording && current.timestamp >= recordStart!) {
      recordedFramesRef.current.push(current);
    }
  }, [current, isRecording, recordStart]);

  // Live duration while recording
  useEffect(() => {
    if (!isRecording) return;
    const interval = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(interval);
  }, [isRecording]);

  const startRecording = () => {
    const t = Date.now();
    recordedFramesRef.current = [];
    setRecordedFrames([]);
    setRecordStart(t);
    setRecordEnd(null);
    setNow(t);
    setDownloadMsg("Recording started.");
  };

  const stopRecording = () => {
    const t = Date.now();
    setRecordEnd(t);
    setRecordedFrames([...recordedFramesRef.current]);
    setDownloadMsg(`Recording stopped after ${formatDuration(t - recordStart!)}. Captured ${recordedFramesRef.current.length} telemetry frames.`);
  };

  // Clear / Discard Recorded Frames
  const clearRecording = () => {
    recordedFramesRef.current = [];
    setRecordedFrames([]);
    setRecordStart(null);
    setRecordEnd(null);
    setDownloadMsg("Recorded frames cleared. Ready to start new recording.");
  };

  // Helper: Export Telemetry Snapshots to Excel (.xlsx)
  const exportSnapshotsToExcel = (frames: Telemetry[], filename: string, session?: RecordingSession) => {
    const wb = XLSX.utils.book_new();

    const data = frames.map((f) =>
      session ? { ...toExportRow(f), "Elapsed (s)": Number(((f.timestamp - session.start) / 1000).toFixed(1)) } : toExportRow(f),
    );
    const ws = XLSX.utils.json_to_sheet(data);
    XLSX.utils.book_append_sheet(wb, ws, "Telemetry Frames");
    if (session) {
      const summary = XLSX.utils.json_to_sheet([{
        "Start": new Date(session.start).toLocaleString(),
        "Stop": new Date(session.end).toLocaleString(),
        "Duration (hh:mm:ss)": formatDuration(session.end - session.start),
        "Duration (s)": Number(((session.end - session.start) / 1000).toFixed(1)),
        "Frames": frames.length,
      }]);
      XLSX.utils.book_append_sheet(wb, summary, "Recording Summary");
    }
    XLSX.writeFile(wb, filename);

    setDownloadMsg(`Exported ${frames.length} frames to ${filename}`);
  };

  // Helper: Export Telemetry Snapshots to CSV
  const exportSnapshotsToCSV = (frames: Telemetry[], filename: string) => {
    const csv = XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(frames.map(toExportRow)));

    const encodedUri = "data:text/csv;charset=utf-8," + encodeURIComponent("\uFEFF" + csv);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    link.remove();

    setDownloadMsg(`Exported CSV file: ${filename}`);
  };

  // Export ALL received telemetry from history
  const handleExportAllExcel = () => {
    exportSnapshotsToExcel(recentFrames.length > 0 ? recentFrames : [current], `AeroTwin_All_Telemetry_${Date.now()}.xlsx`);
  };

  const handleExportAllCSV = () => {
    exportSnapshotsToCSV(recentFrames.length > 0 ? recentFrames : [current], `AeroTwin_All_Telemetry_${Date.now()}.csv`);
  };

  // Download the PDF analysis report
  const downloadReport = (frames: Telemetry[], fullFrames: boolean, session?: RecordingSession) => {
    if (frames.length === 0) {
      setDownloadMsg("No telemetry received yet, so there is nothing to report.");
      return;
    }
    const filename = `AeroTwin_Telemetry_Report_${Date.now()}.pdf`;
    downloadTelemetryReport(frames, fullFrames, filename, session);
    setDownloadMsg(`Downloaded PDF report: ${filename}`);
  };

  const session: RecordingSession | undefined =
    recordStart !== null && recordEnd !== null ? { start: recordStart, end: recordEnd } : undefined;

  const isTabVisible = (tab: CategoryTab) => activeTab === "ALL" || activeTab === tab;

  return (
    <div className={styles.container}>
      {/* ── Page Header ────────────────────────────────────── */}
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <Waypoints size={22} color="var(--accent-cyan)" />
          <div>
            <h1 className="text-page-title">TELEMETRY ANALYSIS</h1>
            <span className={styles.subtitle}>Real-time multichannel telemetry streams & data recorder</span>
          </div>
        </div>

        {/* Subsystem Category Filter Tabs */}
        <div className={styles.tabs}>
          {(["ALL", "GPS", "BATTERY", "FUEL_CELL", "DC_BUS", "COMMS"] as CategoryTab[]).map((tab) => (
            <button
              key={tab}
              className={`${styles.tab} ${activeTab === tab ? styles.tabActive : ""}`}
              onClick={() => setActiveTab(tab)}
            >
              {tab.replace("_", " ")}
            </button>
          ))}

          <button
            className={`${styles.tab} ${showRawJson ? styles.tabActive : ""}`}
            onClick={() => setShowRawJson(!showRawJson)}
            style={{ display: "flex", alignItems: "center", gap: 4 }}
          >
            <Terminal size={12} />
            RAW UDP
          </button>
        </div>
      </div>

      {downloadMsg && (
        <div style={{ padding: "8px 14px", background: "rgba(62, 207, 142, 0.15)", color: "var(--status-nominal)", borderRadius: 4, font: "var(--type-caption)", fontWeight: 600, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span>{downloadMsg}</span>
          <button onClick={() => setDownloadMsg(null)} style={{ all: "unset", cursor: "pointer", display: "flex", alignItems: "center" }} title="Dismiss notification">
            <X size={14} color="var(--status-nominal)" />
          </button>
        </div>
      )}

      {/* ── Toolbar: Telemetry Exporter & Timed Frame Recorder ── */}
      <div className={styles.toolbar}>
        {/* Left: Export All Received Telemetry */}
        <div className={styles.toolbarTitle}>
          <Download size={16} color="var(--accent-cyan)" /> EXPORT ALL RECEIVED TELEMETRY:
          <button className={styles.btn} onClick={handleExportAllExcel} title="Export All Telemetry as Excel (.xlsx)">
            <FileSpreadsheet size={13} /> EXCEL (.XLSX)
          </button>
          <button className={styles.btn} onClick={handleExportAllCSV} title="Export All Telemetry as CSV">
            <Download size={13} /> CSV
          </button>
          <button className={styles.btn} onClick={() => downloadReport(recentFrames, false)} title="Download PDF analysis report of recent telemetry">
            <FileText size={13} /> PDF REPORT
          </button>
        </div>

        {/* Right: Start / Stop Recorder with live duration */}
        <div className={styles.recorderControls}>
          <div className={styles.toolbarTitle}>
            <Timer size={16} color="var(--accent-amber)" /> RECORDER:
          </div>

          <button className={`${styles.btn} ${styles.btnRecord}`} onClick={startRecording} disabled={isRecording} style={{ opacity: isRecording ? 0.4 : 1 }} title="Start Recording">
            <Circle size={10} fill="currentColor" /> START
          </button>
          <button className={`${styles.btn} ${isRecording ? styles.btnRecordActive : ""}`} onClick={stopRecording} disabled={!isRecording} style={{ opacity: isRecording ? 1 : 0.4 }} title="Stop Recording">
            <Square size={10} fill="currentColor" /> STOP
          </button>

          <span style={{ font: "var(--type-caption)", fontWeight: 600, color: isRecording ? "var(--status-critical)" : "var(--text-instrument)" }}>
            DURATION: <span style={{ fontFamily: "var(--font-mono)" }}>{formatDuration(durationMs)}</span>
          </span>

          {session && recordedFrames.length > 0 && (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span style={{ font: "var(--type-caption)", color: "var(--status-nominal)" }}>
                CAPTURED {recordedFrames.length} FRAMES:
              </span>
              <button
                className={styles.btn}
                onClick={() => exportSnapshotsToExcel(recordedFrames, `Recorded_Telemetry_${recordedFrames.length}frames_${Date.now()}.xlsx`, session)}
                title="Download Recorded Frames as Excel"
              >
                <FileSpreadsheet size={13} /> RECORDED EXCEL
              </button>
              <button
                className={styles.btn}
                onClick={() => exportSnapshotsToCSV(recordedFrames, `Recorded_Telemetry_${recordedFrames.length}frames_${Date.now()}.csv`)}
                title="Download Recorded Frames as CSV"
              >
                <Download size={13} /> RECORDED CSV
              </button>
              <button
                className={styles.btn}
                onClick={() => downloadReport(recordedFrames, true, session)}
                title="Download PDF analysis report of the recording"
              >
                <FileText size={13} /> RECORDED PDF REPORT
              </button>
              <button
                className={styles.btn}
                onClick={clearRecording}
                style={{ color: "var(--status-critical)", borderColor: "rgba(255, 90, 95, 0.3)" }}
                title="Discard Recorded Frames and Reset Recorder"
              >
                <Trash2 size={13} /> CLEAR RECORDING
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── Multi-metric Cards Grid ──────────────────────────── */}
      <div className={styles.grid}>

        {/* Hydrogen supply */}
        {isTabVisible("FUEL_CELL") && (
          <InstrumentCard label="HYDROGEN SUPPLY" live={connected ? "live" : "lost"}>
            <div className={styles.cardBody}>
              <div style={valueList}>
                <ValueRow label="TANK PRESSURE" value={fmt(current.system?.pressureBar, 1)} unit="bar" />
                <ValueRow label="H2 REMAINING" value={fmt(current.fuelCell.tankPercentage, 1)} unit="%" />
                <ValueRow label="H2 MASS" value={fmt(current.system?.h2Grams, 1)} unit="g" />
                <ValueRow label="H2 TIME LEFT" value={fmtHours(current.fuelCell.H2remainingTime)} />
              </div>
            </div>
          </InstrumentCard>
        )}

        {/* Throttle & battery */}
        {isTabVisible("BATTERY") && (
          <InstrumentCard label="THROTTLE & BATTERY" live={connected ? "live" : "lost"}>
            <div className={styles.cardBody}>
              <div style={valueList}>
                <ValueRow label="REAR THROTTLE" value={fmt(current.system?.throttlePercent, 0)} unit="%" />
                <ValueRow label="BATTERY REMAINING" value={fmt(current.battery.percentage, 1)} unit="%" />
                <ValueRow label="BATTERY TIME LEFT" value={fmtHours(current.battery.batteryRemainingTime)} />
              </div>
            </div>
          </InstrumentCard>
        )}

        {/* Fuel cell system status: one small card per value */}
        {isTabVisible("FUEL_CELL") && (
          <div style={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
            {[
              { label: "SOLENOID VALVE", value: fmtOnOff(current.system?.solenoidOpen) },
              { label: "FC FAN", value: fmtOnOff(current.system?.fcFanOn) },
              { label: "EXPECTED POWER", value: fmt(current.system?.expectedPower, 1), unit: "W" },
              { label: "ACTUAL POWER", value: fmt(current.system?.actualPower, 1), unit: "W" },
              { label: "TEMPERATURE", value: fmt(current.system?.temperature, 1), unit: "°C" },
            ].map(({ label, value, unit }) => (
              <InstrumentCard key={label} label={label} live={connected ? "live" : "lost"}>
                <div>
                  <span className={styles.statValue}>{value}</span>
                  {unit && <span className={styles.statUnit}>{unit}</span>}
                </div>
              </InstrumentCard>
            ))}
          </div>
        )}

        {/* GPS Fix & Satellites */}
        {isTabVisible("GPS") && (
          <InstrumentCard label="GPS NAVIGATION & FIX" live={connected ? "live" : "lost"}>
            <div className={styles.cardBody}>
              <div className={styles.statRow}>
                <div>
                  <span className={styles.statValue}>{current.gps.satellites}</span>
                  <span className={styles.statUnit}>Sats</span>
                </div>
                <div className={styles.subStats}>
                  <span>LAT: {current.gps.latitude.toFixed(6)}°</span>
                  <span>LON: {current.gps.longitude.toFixed(6)}°</span>
                </div>
              </div>
              <div style={{ padding: "12px", background: "var(--surface-sunken)", borderRadius: 6, font: "var(--type-caption)", display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--text-instrument)" }}>LATITUDE:</span>
                  <span style={{ fontFamily: "var(--font-mono)", color: "var(--accent-cyan)", fontWeight: 600 }}>{current.gps.latitude.toFixed(6)}°</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--text-instrument)" }}>LONGITUDE:</span>
                  <span style={{ fontFamily: "var(--font-mono)", color: "var(--accent-cyan)", fontWeight: 600 }}>{current.gps.longitude.toFixed(6)}°</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--text-instrument)" }}>SATELLITE LOCK:</span>
                  <span style={{ fontFamily: "var(--font-mono)", color: current.gps.satellites >= 6 ? "var(--status-nominal)" : "var(--status-caution)", fontWeight: 600 }}>{current.gps.satellites >= 6 ? "3D FIX OK" : "ACQUIRING"}</span>
                </div>
              </div>
            </div>
          </InstrumentCard>
        )}

        {/* Battery Voltage */}
        {isTabVisible("BATTERY") && (() => {
          const stats = calcStats(history.batteryVoltage, current.battery.voltage);
          return (
            <InstrumentCard label="BATTERY VOLTAGE" live={connected ? "live" : "lost"}>
              <div className={styles.cardBody}>
                <div className={styles.statRow}>
                  <div>
                    <span className={styles.statValue}>{current.battery.voltage.toFixed(2)}</span>
                    <span className={styles.statUnit}>V</span>
                  </div>
                  <div className={styles.subStats}>
                    <span>MIN: {stats.min.toFixed(2)}</span>
                    <span>MAX: {stats.max.toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.chartWrap}>
                  <TelemetryLineChart data={history.batteryVoltage} color="var(--accent-cyan)" unit="V" yDomain={[0, 15]} />
                </div>
              </div>
            </InstrumentCard>
          );
        })()}

        {/* Battery Current */}
        {isTabVisible("BATTERY") && (() => {
          const stats = calcStats(history.batteryCurrent, current.battery.current);
          return (
            <InstrumentCard label="BATTERY CURRENT" live={connected ? "live" : "lost"}>
              <div className={styles.cardBody}>
                <div className={styles.statRow}>
                  <div>
                    <span className={styles.statValue}>{current.battery.current.toFixed(2)}</span>
                    <span className={styles.statUnit}>A</span>
                  </div>
                  <div className={styles.subStats}>
                    <span>MAX: {stats.max.toFixed(2)}</span>
                    <span>AVG: {stats.avg.toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.chartWrap}>
                  <TelemetryLineChart data={history.batteryCurrent} color="var(--accent-cyan)" unit="A" />
                </div>
              </div>
            </InstrumentCard>
          );
        })()}

        {/* Battery Power */}
        {isTabVisible("BATTERY") && (() => {
          const power = current.batteryPower ?? current.battery.voltage * current.battery.current;
          const stats = calcStats(history.batteryPower, power);
          return (
            <InstrumentCard label="BATTERY POWER" live={connected ? "live" : "lost"}>
              <div className={styles.cardBody}>
                <div className={styles.statRow}>
                  <div>
                    <span className={styles.statValue}>{power.toFixed(1)}</span>
                    <span className={styles.statUnit}>W</span>
                  </div>
                  <div className={styles.subStats}>
                    <span>MAX: {stats.max.toFixed(1)}</span>
                    <span>AVG: {stats.avg.toFixed(1)}</span>
                  </div>
                </div>
                <div className={styles.chartWrap}>
                  <TelemetryLineChart data={history.batteryPower} color="var(--accent-cyan)" unit="W" />
                </div>
              </div>
            </InstrumentCard>
          );
        })()}

        {/* Fuel Cell Voltage */}
        {isTabVisible("FUEL_CELL") && (() => {
          const stats = calcStats(history.fuelCellVoltage, current.fuelCell.voltage);
          return (
            <InstrumentCard label="FUEL CELL VOLTAGE" live={connected ? "live" : "lost"}>
              <div className={styles.cardBody}>
                <div className={styles.statRow}>
                  <div>
                    <span className={styles.statValue}>{current.fuelCell.voltage.toFixed(2)}</span>
                    <span className={styles.statUnit}>V</span>
                  </div>
                  <div className={styles.subStats}>
                    <span>MIN: {stats.min.toFixed(2)}</span>
                    <span>MAX: {stats.max.toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.chartWrap}>
                  <TelemetryLineChart data={history.fuelCellVoltage} color="var(--status-nominal)" unit="V" yDomain={[0, 15]} />
                </div>
              </div>
            </InstrumentCard>
          );
        })()}

        {/* Fuel Cell Current */}
        {isTabVisible("FUEL_CELL") && (() => {
          const stats = calcStats(history.fuelCellCurrent, current.fuelCell.current);
          return (
            <InstrumentCard label="FUEL CELL CURRENT" live={connected ? "live" : "lost"}>
              <div className={styles.cardBody}>
                <div className={styles.statRow}>
                  <div>
                    <span className={styles.statValue}>{current.fuelCell.current.toFixed(2)}</span>
                    <span className={styles.statUnit}>A</span>
                  </div>
                  <div className={styles.subStats}>
                    <span>MAX: {stats.max.toFixed(2)}</span>
                    <span>AVG: {stats.avg.toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.chartWrap}>
                  <TelemetryLineChart data={history.fuelCellCurrent} color="var(--status-nominal)" unit="A" />
                </div>
              </div>
            </InstrumentCard>
          );
        })()}

        {/* Fuel Cell Power */}
        {isTabVisible("FUEL_CELL") && (() => {
          const power = current.fcPower ?? current.fuelCell.voltage * current.fuelCell.current;
          const stats = calcStats(history.fuelCellPower, power);
          return (
            <InstrumentCard label="FUEL CELL POWER" live={connected ? "live" : "lost"}>
              <div className={styles.cardBody}>
                <div className={styles.statRow}>
                  <div>
                    <span className={styles.statValue}>{power.toFixed(1)}</span>
                    <span className={styles.statUnit}>W</span>
                  </div>
                  <div className={styles.subStats}>
                    <span>MAX: {stats.max.toFixed(1)}</span>
                    <span>AVG: {stats.avg.toFixed(1)}</span>
                  </div>
                </div>
                <div className={styles.chartWrap}>
                  <TelemetryLineChart data={history.fuelCellPower} color="var(--status-nominal)" unit="W" />
                </div>
              </div>
            </InstrumentCard>
          );
        })()}

        {/* DC Bus Voltage */}
        {isTabVisible("DC_BUS") && (() => {
          const stats = calcStats(history.dcBusVoltage, current.dcBus.voltage);
          return (
            <InstrumentCard label="DC BUS VOLTAGE" live={connected ? "live" : "lost"}>
              <div className={styles.cardBody}>
                <div className={styles.statRow}>
                  <div>
                    <span className={styles.statValue}>{current.dcBus.voltage.toFixed(2)}</span>
                    <span className={styles.statUnit}>V</span>
                  </div>
                  <div className={styles.subStats}>
                    <span>MIN: {stats.min.toFixed(2)}</span>
                    <span>MAX: {stats.max.toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.chartWrap}>
                  <TelemetryLineChart data={history.dcBusVoltage} color="var(--accent-amber)" unit="V" yDomain={[0, 15]} />
                </div>
              </div>
            </InstrumentCard>
          );
        })()}

        {/* DC Bus Power */}
        {isTabVisible("DC_BUS") && (() => {
          const power = current.dcBusPower ?? current.dcBus.voltage * current.dcBus.current;
          const stats = calcStats(history.dcBusPower, power);
          return (
            <InstrumentCard label="DC BUS POWER" live={connected ? "live" : "lost"}>
              <div className={styles.cardBody}>
                <div className={styles.statRow}>
                  <div>
                    <span className={styles.statValue}>{power.toFixed(1)}</span>
                    <span className={styles.statUnit}>W</span>
                  </div>
                  <div className={styles.subStats}>
                    <span>MAX: {stats.max.toFixed(1)}</span>
                    <span>AVG: {stats.avg.toFixed(1)}</span>
                  </div>
                </div>
                <div className={styles.chartWrap}>
                  <TelemetryLineChart data={history.dcBusPower} color="var(--accent-amber)" unit="W" />
                </div>
              </div>
            </InstrumentCard>
          );
        })()}

        {/* Motor Power */}
        {isTabVisible("DC_BUS") && (() => {
          const stats = calcStats(history.motorPower, current.motor?.power ?? 0);
          return (
            <InstrumentCard label="MOTOR POWER OUTPUT" live={connected ? "live" : "lost"}>
              <div className={styles.cardBody}>
                <div className={styles.statRow}>
                  <div>
                    <span className={styles.statValue}>{(current.motor?.power ?? 0).toFixed(1)}</span>
                    <span className={styles.statUnit}>W</span>
                  </div>
                  <div className={styles.subStats}>
                    <span>MAX: {stats.max.toFixed(1)}</span>
                    <span>AVG: {stats.avg.toFixed(1)}</span>
                  </div>
                </div>
                <div className={styles.chartWrap}>
                  <TelemetryLineChart data={history.motorPower} color="var(--accent-cyan)" unit="W" />
                </div>
              </div>
            </InstrumentCard>
          );
        })()}

        {/* RSSI Signal */}
        {isTabVisible("COMMS") && (() => {
          const stats = calcStats(history.rssi, current.signal.rssi);
          return (
            <InstrumentCard label="RADIO RSSI SIGNAL" live={connected ? "live" : "lost"}>
              <div className={styles.cardBody}>
                <div className={styles.statRow}>
                  <div>
                    <span className={styles.statValue}>{current.signal.rssi}</span>
                    <span className={styles.statUnit}>dBm</span>
                  </div>
                  <div className={styles.subStats}>
                    <span>MIN: {stats.min.toFixed(0)}</span>
                    <span>MAX: {stats.max.toFixed(0)}</span>
                  </div>
                </div>
                <div className={styles.chartWrap}>
                  <TelemetryLineChart data={history.rssi} color="var(--accent-amber)" unit="dBm" />
                </div>
              </div>
            </InstrumentCard>
          );
        })()}

      </div>

      {/* ── Raw JSON Stream Drawer ───────────────────────────── */}
      {showRawJson && (
        <div className={styles.rawSection}>
          <div className={styles.rawHeader}>
            <span className={styles.rawTitle}>RAW UDP PAYLOAD STREAM (:8888)</span>
            <span style={{ font: "var(--type-caption)", color: "var(--text-instrument)" }}>
              {connected ? "PACKETS STREAMING LIVE" : "DISCONNECTED"}
            </span>
          </div>
          <pre className={styles.jsonBox}>
            {JSON.stringify(current, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

