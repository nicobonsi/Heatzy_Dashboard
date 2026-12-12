'use client';

import { useEffect, useCallback, useRef } from 'react';
import { HeatzyMode, PiloteProAttrs } from '@/types';
import { api } from '@/lib/api/client';
import { wsManager } from '@/lib/wsManager';
import { parseAttrs } from '@/lib/attrs';

export interface DeviceStatusUpdate {
  mode: HeatzyMode;
  isOnline?: boolean;
  proAttrs?: PiloteProAttrs;
  timerSwitch?: 0 | 1;
  /** 'ws' when the update comes from a real-time WebSocket push (always current).
   *  Absent/undefined when it comes from polling (may be stale). */
  _source?: 'ws';
}

export function useDeviceStatus(
  did: string,
  onStatusUpdate: (update: DeviceStatusUpdate) => void,
  intervalMs = 30000,
  onOnlineChange?: (online: boolean) => void,
) {
  const callbackRef = useRef(onStatusUpdate);
  callbackRef.current = onStatusUpdate;
  const onlineRef = useRef(onOnlineChange);
  onlineRef.current = onOnlineChange;
  // Time (ms) of the last WebSocket push for this device. /app/devdata/<did>/latest
  // can lag by many minutes (seen: 11 min, with lock_switch=1 while the device
  // reported 0), so any poll result older than the last push is discarded.
  const lastWsAtRef = useRef(0);

  const fetchStatus = useCallback(async () => {
    try {
      const data = await api.getDeviceStatus(did);
      if (data.updated_at && data.updated_at * 1000 <= lastWsAtRef.current) return;
      const { mode, timerSwitch, proAttrs } = parseAttrs((data.attr ?? {}) as Record<string, unknown>);
      if (mode) {
        callbackRef.current({ mode, proAttrs, ...(timerSwitch !== undefined && { timerSwitch }) });
      }
    } catch {
      // silently fail on polling — don't disrupt the UI
    }
  }, [did]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    let id: ReturnType<typeof setInterval> | null = null;
    const start = () => { fetchStatus(); id = setInterval(fetchStatus, intervalMs); };
    const stop = () => { if (id !== null) { clearInterval(id); id = null; } };
    const onVisibility = () => { if (document.visibilityState === 'hidden') stop(); else start(); };
    if (document.visibilityState !== 'hidden') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { stop(); document.removeEventListener('visibilitychange', onVisibility); };
  }, [fetchStatus, intervalMs]);

  // WebSocket: real-time pushes — tagged 'ws' so DeviceCard can trust them unconditionally
  useEffect(() => {
    const unsubscribe = wsManager?.subscribe(did, (rawAttr) => {
      lastWsAtRef.current = Date.now();
      const { mode, timerSwitch, proAttrs } = parseAttrs(rawAttr);
      if (mode) {
        callbackRef.current({
          mode, proAttrs, ...(timerSwitch !== undefined && { timerSwitch }), _source: 'ws',
        });
      }
    }, (online) => onlineRef.current?.(online));
    return unsubscribe;
  }, [did]);

  return { refetch: fetchStatus };
}
