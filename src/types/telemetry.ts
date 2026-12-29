/** Flight dynamics. */
export interface FlightData {
  altitude: number;   // metres
  speed: number;      // m/s
  roll: number;       // degrees
  pitch: number;      // degrees
  yaw: number;        // degrees (heading)
}


/** LiPo battery pack. */
export interface BatteryData {
  voltage: number;         // V
  current: number;         // A
  batteryPercent: number;      // 0–100
  temperature: number;     // °C
  batteryRemainingTime?: number;  // hours remaining (from ESP32 estimation; undefined = unknown)
}


/** Hydrogen fuel cell. */
export interface FuelCellData {
  voltage: number;         // V
  current: number;         // A
  temperature: number;     // °C
  tankPercentage: number;  // 0–100 % (H2 fuel level)
  pressure: number;        // bar
  H2remainingTime?: number; // hours remaining (from ESP32 estimation; undefined = unknown)
}


/** DC bus. */
export interface DcBusData {
  voltage: number;  // V
  current: number;  // A
}


/** Motor power output (aggregate / backward-compatible). */
export interface MotorData {
  power: number;  // Watts (W)
}


/** GPS positioning. */
export interface GpsData {
  latitude: number;   // degrees
  longitude: number;  // degrees
  satellites: number; // count
}


/** Radio signal. */
export interface SignalData {
  rssi: number;  // dBm
}


/** Component fault status for digital twin visualization. */
export type ComponentFaultStatus = "normal" | "warning" | "fault" | "disconnected" | "nodata";


/** System values from the 102-byte ESP32 packet. */
export interface SystemData {
  h2Grams: number;          // g of H2 remaining
  pressureBar: number;     // bar
  throttlePercent: number;  // rear throttle, 0–100
  solenoidOpen: boolean;
  fcFanOn: boolean;
  expectedPower: number;    // W
  actualPower: number;      // W
  temperature: number;    // °C
}


/** One complete telemetry snapshot matching received ESP32 packet. */
export interface Telemetry {
  timestamp: number;  // epoch ms

  flight: FlightData;
  gps: GpsData;
  battery: BatteryData;
  fuelCell: FuelCellData;
  dcBus: DcBusData;
  signal: SignalData;
  motor: MotorData;
  /** Undefined until the board sends the 102-byte packet */
  system?: SystemData;

  /* ── Extended fields from ESP32 binary protocol ────────── */
  /** Fuel cell power output (Watts), from binary packet bytes 0-1 */
  fcPower?: number;
  /** Battery power output (Watts), from binary packet bytes 2-3 */
  batteryPower?: number;
  /** DC bus total power (Watts), from binary packet bytes 4-5 */
  dcBusPower?: number;
  /** FC contribution percentage, from binary packet bytes 8-9 */
  fcContribution?: number;
  /** Battery contribution percentage, from binary packet bytes 10-11 */
  batteryContribution?: number;
  /** Fuel cell warning flag (0 = OK), from binary packet byte 12 */
  fcWarning?: number;
  /** Battery warning flag (0 = OK), from binary packet byte 13 */
  batteryWarning?: number;
  /** Motor warning flag (0 = OK), from binary packet byte 14 */
  motorWarning?: number;
  /** Bus warning flag (0 = OK), from binary packet byte 15 */
  busWarning?: number;
}


/* ── History (for charts) ──────────────────────────────── */

/** A single data point with a timestamp for charting. */
export interface TelemetryPoint {
  time: number;      // seconds relative to mission start
  value: number;
}

/** Rolling time-series windows for each chartable metric. */
export interface TelemetryHistory {
  altitude: TelemetryPoint[];
  speed: TelemetryPoint[];

  batteryVoltage: TelemetryPoint[];
  batteryCurrent: TelemetryPoint[];
  batteryPower: TelemetryPoint[];

  fuelCellVoltage: TelemetryPoint[];
  fuelCellCurrent: TelemetryPoint[];
  fuelCellPower: TelemetryPoint[];

  dcBusVoltage: TelemetryPoint[];
  dcBusCurrent: TelemetryPoint[];
  dcBusPower: TelemetryPoint[];

  motorPower: TelemetryPoint[];

  rssi: TelemetryPoint[];
}


/* ── Connection ────────────────────────────────────────── */

export type ConnectionStatus = "connected" | "disconnected" | "connecting";


/* ── Alert ─────────────────────────────────────────────── */

export type AlertSeverity = "nominal" | "caution" | "critical";

export interface Alert {
  id: string;
  severity: AlertSeverity;
  message: string;
  source: string;       // e.g. "Battery", "Fuel Cell", "Radio"
  timestamp: number;
}
