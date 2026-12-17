import { useState, useEffect, useRef } from "react";
import { Fan } from "lucide-react";
import { useTelemetryStore } from "../../store/telemetryStore";
import { sendCommand } from "../../lib/tauriCommands";
import styles from "./SolenoidValveCard.module.css";

export default function FcFanCard() {
  const [isOn, setIsOn] = useState(false);

  const connectionStatus = useTelemetryStore((s) => s.connectionStatus);
  const prevConnectionStatus = useRef(connectionStatus);

  // Board boots with the fan OFF, so re-sync the UI on (re)connect
  useEffect(() => {
    if (prevConnectionStatus.current !== "connected" && connectionStatus === "connected") {
      setIsOn(false);
      sendCommand(4, 0);
    }
    prevConnectionStatus.current = connectionStatus;
  }, [connectionStatus]);

  const handleToggle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.checked;
    setIsOn(next);
    sendCommand(4, next ? 1 : 0); // command_type 4: 1 = ON, 0 = OFF
  };

  return (
    <div className={`${styles.valveCard} ${isOn ? styles.valveCardActive : ""}`}>
      <div className={styles.label}>
        <Fan size={14} strokeWidth={1.8} aria-hidden="true" />
        <span>FC COOLING FAN</span>
      </div>

      <div className={styles.controlRow}>
        <span className={`${styles.statusText} ${isOn ? styles.open : ""}`}>
          {isOn ? "ON" : "OFF"}
        </span>

        <label className={styles.switch} aria-label="Toggle FC Cooling Fan">
          <input type="checkbox" checked={isOn} onChange={handleToggle} />
          <span className={styles.slider} />
        </label>
      </div>

      <div className={styles.subText}>
        <span>FAN STATE: {isOn ? "RUNNING" : "STANDBY"}</span>
      </div>
    </div>
  );
}
