'use client';

import { useState, useEffect, useCallback } from 'react';
import { Device, GizwitsDevice, HeatzyMode, PiloteProAttrs, DerogationMode } from '@/types';
import { api } from '@/lib/api/client';
import { getDeviceNameOverride } from '@/lib/auth';

function mapDevice(
  raw: GizwitsDevice,
  currentMode: HeatzyMode | null = null,
  proAttrs?: PiloteProAttrs,
  timerSwitch?: 0 | 1,
): Device {
  const localName = getDeviceNameOverride(raw.did);
  return {
    did: raw.did,
    // dev_alias is "" (not null) for unnamed devices, so ?? never fell back to the MAC
    name: localName || raw.dev_alias || raw.mac.toUpperCase(),
    mac: raw.mac,
    isOnline: raw.is_online,
    currentMode,
    productName: raw.product_name,
    productKey: raw.product_key,
    timerSwitch,
    proAttrs,
  };
}

/** WebSocket frames send switches as true/false, REST as 1/0. Normalise to 1/0. */
function normalise(attr: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attr)) out[k] = typeof v === 'boolean' ? (v ? 1 : 0) : v;
  return out;
}

function extractAttrs(attr: Record<string, unknown>): {
  mode: HeatzyMode | null;
  proAttrs: PiloteProAttrs | undefined;
  timerSwitch: 0 | 1 | undefined;
} {
  const mode = (attr.mode as HeatzyMode | undefined) ?? null;
  const timerSwitch = attr.timer_switch as 0 | 1 | undefined;
  const hasPro =
    attr.cur_temp      !== undefined ||
    attr.cft_temp      !== undefined ||
    attr.eco_temp      !== undefined ||
    attr.window_switch !== undefined ||
    attr.derog_mode    !== undefined ||
    attr.lock_switch   !== undefined;
  const proAttrs: PiloteProAttrs | undefined = hasPro
    ? {
        cur_temp:      attr.cur_temp      as number | undefined,
        cur_humi:      attr.cur_humi      as number | undefined,
        cft_temp:      attr.cft_temp      as number | undefined,
        eco_temp:      attr.eco_temp      as number | undefined,
        window_switch: attr.window_switch as 0 | 1 | undefined,
        derog_mode:    attr.derog_mode    as DerogationMode | undefined,
        derog_time:    attr.derog_time    as number | undefined,
        lock_switch:   attr.lock_switch   as 0 | 1 | undefined,
        timer_switch:  attr.timer_switch  as 0 | 1 | undefined,
        temp_offset:      attr.temp_offset      as number | undefined,
        temp_step:        attr.temp_step        as number | undefined,
        eco_responsible:  attr.eco_responsible  as 0 | 1 | undefined,
      }
    : undefined;
  return { mode, proAttrs, timerSwitch };
}

export function useDevices() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchDevices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getDevices();
      // Sandbox devices (e.g. Boiler_ble prototypes on eustage) are not shown by the
      // mobile app and never report to the production cloud — hide them here too.
      const raw = (data.devices ?? []).filter((d) => !d.is_sandbox);

      // Fetch all device statuses in parallel
      const statuses = await Promise.allSettled(
        raw.map((d) => api.getDeviceStatus(d.did))
      );

      setDevices((prev) => {
        const prevMap = new Map(prev.map((d) => [d.did, d]));
        return raw.map((rawDevice, i) => {
          const existing = prevMap.get(rawDevice.did);
          const result = statuses[i];
          let currentMode: HeatzyMode | null = existing?.currentMode ?? null;
          let proAttrs = existing?.proAttrs;

          let timerSwitch = existing?.timerSwitch;
          if (result.status === 'fulfilled') {
            const attr = (result.value.attr ?? {}) as Record<string, unknown>;
            const extracted = extractAttrs(normalise(attr));
            if (extracted.mode) currentMode = extracted.mode;
            if (extracted.proAttrs) proAttrs = extracted.proAttrs;
            if (extracted.timerSwitch !== undefined) timerSwitch = extracted.timerSwitch;
          }

          return mapDevice(rawDevice, currentMode, proAttrs, timerSwitch);
        });
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load devices');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDevices();
  }, [fetchDevices]);

  /** Re-read is_online from /app/bindings without the loading spinner (which
   *  would unmount every card). Backstop for missed WebSocket online events. */
  const refreshOnline = useCallback(async () => {
    try {
      const data = await api.getDevices();
      const online = new Map((data.devices ?? []).map((d) => [d.did, d.is_online]));
      setDevices((prev) => {
        let changed = false;
        const next = prev.map((d) => {
          const o = online.get(d.did);
          if (o === undefined || o === d.isOnline) return d;
          changed = true;
          return { ...d, isOnline: o };
        });
        return changed ? next : prev;
      });
    } catch {
      // ignore — next tick will retry
    }
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const id = setInterval(() => {
      if (document.visibilityState !== 'hidden') refreshOnline();
    }, 60_000);
    const onVis = () => { if (document.visibilityState === 'visible') refreshOnline(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [refreshOnline]);

  const updateDeviceOnline = useCallback((did: string, isOnline: boolean) => {
    setDevices((prev) => prev.map((d) => (d.did === did && d.isOnline !== isOnline ? { ...d, isOnline } : d)));
  }, []);

  const updateDeviceMode = useCallback((did: string, mode: HeatzyMode) => {
    setDevices((prev) =>
      prev.map((d) => (d.did === did ? { ...d, currentMode: mode } : d))
    );
  }, []);

  const updateDeviceName = useCallback((did: string, name: string) => {
    setDevices((prev) =>
      prev.map((d) => (d.did === did ? { ...d, name } : d))
    );
  }, []);

  const updateDeviceStatus = useCallback(
    (did: string, mode: HeatzyMode, isOnline: boolean, proAttrs?: PiloteProAttrs) => {
      setDevices((prev) =>
        prev.map((d) =>
          d.did === did ? { ...d, currentMode: mode, isOnline, proAttrs: proAttrs ?? d.proAttrs } : d
        )
      );
    },
    []
  );

  const updateDeviceTimerSwitch = useCallback((did: string, value: 0 | 1) => {
    setDevices((prev) =>
      prev.map((d) => (d.did === did ? { ...d, timerSwitch: value } : d))
    );
  }, []);

  return { devices, loading, error, fetchDevices, refreshOnline, updateDeviceOnline, updateDeviceMode, updateDeviceName, updateDeviceStatus, updateDeviceTimerSwitch };
}
