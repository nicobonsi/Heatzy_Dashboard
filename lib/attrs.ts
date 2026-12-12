// Parsing of Gizwits device attributes, shared by REST polling and WebSocket pushes.
// Attribute names/types follow the product datapoint schemas (GET /app/datapoint):
//   Pilote_Soc_C3 46409c7f…  : mode, lock_switch, derog_mode/time, timer_switch, boost_*, p*_data*
//   Pilote_Pro    a77a929f…  : + window_switch(bool), temp_set_step(enum off|on), com_temp(0-100),
//                              cft_temp/eco_temp(×10), Heating_state, cur_mode, cur_signal,
//                              cur_humi, cur_temp(×10)   [last five read-only]

import { PiloteProAttrs, DerogationMode, HeatzyMode } from '@/types';

/** WebSocket frames send booleans as true/false, REST as 1/0. Normalise to 1/0. */
export function normaliseAttrs(attr: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attr)) out[k] = typeof v === 'boolean' ? (v ? 1 : 0) : v;
  return out;
}

const PRO_KEYS = [
  'cur_temp', 'cur_humi', 'cft_temp', 'eco_temp', 'window_switch', 'derog_mode', 'derog_time',
  'lock_switch', 'timer_switch', 'com_temp', 'temp_set_step', 'cur_mode', 'cur_signal', 'Heating_state',
] as const;

export function parseAttrs(raw: Record<string, unknown>): {
  mode: HeatzyMode | null;
  timerSwitch: 0 | 1 | undefined;
  proAttrs: PiloteProAttrs | undefined;
} {
  const attr = normaliseAttrs(raw);
  const mode = (attr.mode as HeatzyMode | undefined) ?? null;
  const timerSwitch = attr.timer_switch as 0 | 1 | undefined;
  if (!PRO_KEYS.some((k) => attr[k] !== undefined)) return { mode, timerSwitch, proAttrs: undefined };
  const proAttrs: PiloteProAttrs = {
    cur_temp:      attr.cur_temp      as number | undefined,
    cur_humi:      attr.cur_humi      as number | undefined,
    cft_temp:      attr.cft_temp      as number | undefined,
    eco_temp:      attr.eco_temp      as number | undefined,
    window_switch: attr.window_switch as 0 | 1 | undefined,
    derog_mode:    attr.derog_mode    as DerogationMode | undefined,
    derog_time:    attr.derog_time    as number | undefined,
    lock_switch:   attr.lock_switch   as 0 | 1 | undefined,
    timer_switch:  attr.timer_switch  as 0 | 1 | undefined,
    com_temp:      attr.com_temp      as number | undefined,
    temp_set_step: attr.temp_set_step as 'off' | 'on' | undefined,
    cur_mode:      attr.cur_mode      as HeatzyMode | undefined,
    cur_signal:    attr.cur_signal    as HeatzyMode | undefined,
    heating_state: attr.Heating_state as 0 | 1 | undefined,
    // Pilote Pro operating way, stored in boost_time (doc says "obsolète"; verified on device
    // 2026-12-12): 1 = Fil Pilote, 0 = Température. Only Pros report Heating_state.
    regulation: attr.Heating_state === undefined || attr.boost_time === undefined
      ? undefined
      : attr.boost_time === 1 ? 'filpilote' : 'thermostat',
  };
  return { mode, timerSwitch, proAttrs };
}
