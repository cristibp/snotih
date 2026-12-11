import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

export interface BatteryStatus {
  level: number; // 0 - 100
  charging: boolean;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function formatHourMinute(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Returns the current local HH:MM string (updated every 10s) and,
 * when `includeBattery` is true on Web/browser environments that expose
 * the Battery Status API, the current battery percentage & charging state.
 */
export function useClockAndBattery(includeBattery: boolean = false): {
  timeStr: string;
  battery: BatteryStatus | null;
} {
  const [timeStr, setTimeStr] = useState<string>(() => formatHourMinute(new Date()));
  const [battery, setBattery] = useState<BatteryStatus | null>(null);

  useEffect(() => {
    const updateClock = () => {
      const next = formatHourMinute(new Date());
      setTimeStr((prev) => (prev === next ? prev : next));
    };
    updateClock();
    const id = setInterval(updateClock, 10000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!includeBattery || Platform.OS !== 'web' || typeof navigator === 'undefined') {
      setBattery(null);
      return;
    }

    let cancelled = false;
    let batteryManager: any = null;

    const readBattery = (b: any) => {
      if (cancelled || !b || typeof b.level !== 'number' || Number.isNaN(b.level)) return;
      const pct = Math.max(0, Math.min(100, Math.round(b.level * 100)));
      const charging = Boolean(b.charging);
      setBattery((prev) =>
        prev && prev.level === pct && prev.charging === charging
          ? prev
          : { level: pct, charging }
      );
    };

    const handleChange = () => {
      if (batteryManager) {
        readBattery(batteryManager);
      }
    };

    const nav: any = navigator;
    if (typeof nav.getBattery === 'function') {
      try {
        Promise.resolve(nav.getBattery())
          .then((b: any) => {
            if (cancelled || !b) return;
            batteryManager = b;
            readBattery(b);
            if (typeof b.addEventListener === 'function') {
              b.addEventListener('levelchange', handleChange);
              b.addEventListener('chargingchange', handleChange);
            }
          })
          .catch(() => {
            // Battery API blocked or unavailable
          });
      } catch {
        // Ignore synchronous errors
      }
    } else if (nav.battery) {
      batteryManager = nav.battery;
      readBattery(nav.battery);
      if (typeof nav.battery.addEventListener === 'function') {
        nav.battery.addEventListener('levelchange', handleChange);
        nav.battery.addEventListener('chargingchange', handleChange);
      }
    }

    return () => {
      cancelled = true;
      if (batteryManager && typeof batteryManager.removeEventListener === 'function') {
        batteryManager.removeEventListener('levelchange', handleChange);
        batteryManager.removeEventListener('chargingchange', handleChange);
      }
    };
  }, [includeBattery]);

  return { timeStr, battery };
}
