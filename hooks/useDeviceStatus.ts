'use client';

import { useEffect, useCallback, useRef } from 'react';
import { HeatzyMode, PiloteProAttrs, DerogationMode } from '@/types';
import { api } from '@/lib/api/client';
import { wsManager } from '@/lib/wsManager';

export interface DeviceStatusUpdate {
  mode: HeatzyMode;
  isOnline?: boolean; // undefined when the devdata endpoint doesn't return this field
  proAttrs?: PiloteProAttrs;
  timerSwitch?: 0 | 1;
  /** 'ws' when the update comes from a real-time WebSocket push (always current).
   *  Absent/undefined when it comes from polling (may be stale). */
  _source?: 'ws';
}

/** WebSocket frames send switches as true/false, REST as 1/0. Normalise to 1/0. */
function normalise(attr: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attr)) out[k] = typeof v === 'boolean' ? (v ? 1 : 0) : v;
  return out;
}

function extractProAttrs(attr: Record<string, unknown>): PiloteProAttrs | undefined {
  // Return proAttrs for any device that exposes advanced attributes
  const hasPro =
    attr.cur_temp      !== undefined ||
    attr.cft_temp      !== undefined ||
    attr.eco_temp      !== undefined ||
    attr.window_switch !== undefined ||
    attr.derog_mode    !== undefined ||
    attr.lock_switch   !== undefined;
  if (!hasPro) return undefined;

  return {
    cur_temp:      attr.cur_temp      as number | undefined,
    cur_humi:      attr.cur_humi      as number | undefined,
    cft_temp:      attr.cft_temp      as number | undefined,
    eco_temp:      attr.eco_temp      as number | undefined,
    window_switch: attr.window_switch as 0 | 1 | undefined,
    derog_mode:    attr.derog_mode    as DerogationMode | undefined,
    derog_time:    attr.derog_time    as number | undefined,
    lock_switch:   attr.lock_switch   as 0 | 1 | undefined,
    timer_switch:  attr.timer_switch  as 0 | 1 | undefined,
    temp_offset:     attr.temp_offset     as number | undefined,
    temp_step:       attr.temp_step       as number | undefined,
    eco_responsible: attr.eco_responsible as 0 | 1 | undefined,
  };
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

  const fetchStatus = useCallback(async () => {
    try {
      const data = await api.getDeviceStatus(did);
      const attr = normalise((data.attr ?? {}) as Record<string, unknown>);
      const mode = attr.mode as HeatzyMode | undefined;
      const timerSwitch = attr.timer_switch as 0 | 1 | undefined;
      // is_online is not returned by /app/devdata — only include it if present
      const isOnlineRaw = (data as unknown as { is_online?: boolean }).is_online;
      if (mode) {
        callbackRef.current({
          mode,
          ...(isOnlineRaw !== undefined && { isOnline: isOnlineRaw }),
          proAttrs: extractProAttrs(attr),
          ...(timerSwitch !== undefined && { timerSwitch }),
        });
      }
    } catch {
      // silently fail on polling — don't disrupt the UI
    }
  }, [did]);

  useEffect(() => {
    // Don't poll when the tab is hidden — resume + immediate fetch on visibility
    if (typeof document === 'undefined') return;

    let id: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      fetchStatus();
      id = setInterval(fetchStatus, intervalMs);
    };

    const stop = () => {
      if (id !== null) { clearInterval(id); id = null; }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stop();
      } else {
        start();
      }
    };

    if (document.visibilityState !== 'hidden') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchStatus, intervalMs]);

  // WebSocket: real-time push updates — tagged as 'ws' so DeviceCard can trust them unconditionally
  useEffect(() => {
    const unsubscribe = wsManager?.subscribe(did, (rawAttr) => {
      const attr = normalise(rawAttr);
      const mode = attr.mode as HeatzyMode | undefined;
      const timerSwitch = attr.timer_switch as 0 | 1 | undefined;
      if (mode) {
        callbackRef.current({
          mode,
          proAttrs: extractProAttrs(attr),
          ...(timerSwitch !== undefined && { timerSwitch }),
          _source: 'ws',
        });
      }
    }, (online) => {
      // s2c_online_status: the cloud tells us the device connected/disconnected.
      // Without this, the badge stayed frozen at whatever /app/bindings said at page load.
      onlineRef.current?.(online);
    });
    return unsubscribe;
  }, [did]);

  return { refetch: fetchStatus };
}
