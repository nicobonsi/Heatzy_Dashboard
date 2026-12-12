// --- Auth ---
export interface LoginCredentials {
  username: string;
  password: string;
}

export interface AuthToken {
  token: string;
  uid: string;
  expire_at: number; // Unix timestamp (seconds)
}

// --- GizWits Raw API ---
export interface GizwitsDevice {
  did: string;
  product_key: string;
  product_name: string;
  dev_alias: string;
  mac: string;
  is_online: boolean;
  role: string;
  is_sandbox?: boolean;  // development devices on eustage.gizwits.com; hidden by the mobile app
}

export interface GizwitsBindingsResponse {
  devices: GizwitsDevice[];
}

export interface GizwitsDeviceStatusResponse {
  attr: Record<string, unknown>;
  updated_at: number;
  did: string;
}

// --- Pilote Pro API attributes (all optional — only present on Pro devices) ---
// Temperatures are stored as integer × 10 (TEMPERATURE_SCALE=10), e.g. 200 = 20.0 °C
export interface PiloteProAttrs {
  cur_temp?: number;       // current room temperature × 10 (read-only)
  cur_humi?: number;       // current humidity % (read-only)
  cft_temp?: number;       // comfort setpoint × 10
  eco_temp?: number;       // eco setpoint × 10
  window_switch?: 0 | 1;   // open-window detection
  derog_mode?: DerogationMode;
  derog_time?: number;     // minutes (boost/presence) or days (vacation)
  lock_switch?: 0 | 1;
  timer_switch?: 0 | 1;
  com_temp?: number;       // probe compensation 0..100; 50 = no offset, unit 0.1 °C (inferred)
  temp_set_step?: 'off' | 'on'; // datapoint: off = 1 °C step, on = 0.5 °C step
  cur_mode?: HeatzyMode;   // effective mode (read-only)
  cur_signal?: HeatzyMode; // fil-pilote order currently sent to the heater (read-only)
  heating_state?: 0 | 1;
  // Operating way, stored by the iOS app in the doc-"obsolete" boost_time datapoint.
  // Verified on device 2026-12-12: 1 = Fil Pilote, 0 = Température (thermostat).
  regulation?: 'filpilote' | 'thermostat';   // regulation is calling for heat (read-only; 'Heating_state' on the wire)
}

// Derogation / override modes
export enum DerogationMode {
  Off      = 0,
  Vacation = 1,
  Boost    = 2,
  Presence = 3, // PIR-based presence detection
}

// --- App Domain ---
export type HeatzyMode = 'cft' | 'cft1' | 'cft2' | 'eco' | 'fro' | 'stop';

export interface ModeOption {
  value: HeatzyMode;
  label: string;
  color: string;
  bgColor: string;
  textColor: string;
}

// Pilote Pro control mode: fil-pilote wire signals vs internal thermostat regulation
export type PiloteProControlMode = 'filpilote' | 'thermostat';

export interface Device {
  did: string;
  name: string;
  mac: string;
  isOnline: boolean;
  currentMode: HeatzyMode | null;
  productName: string;
  productKey: string;
  timerSwitch?: 0 | 1; // weekly schedule on/off — present on all product types
  // Pro-specific live data (undefined for non-Pro devices)
  proAttrs?: PiloteProAttrs;
}

// Product type classification
// Product keys observed on real devices (diagnostics, Dec 2026)
const PRODUCT_KEYS: Record<string, ProductType> = {
  '46409c7f29d4411c85a3a46e5ee3703e': 'pilote',      // Pilote_Soc_C3
  'a77a929fcf0d4631bc4f669080376891': 'pilote-pro',  // Pilote_Pro
};

export type ProductType = 'pilote' | 'pilote-pro' | 'glow' | 'shine';

export function getProductType(
  device: Pick<Device, 'productName' | 'productKey'>
): ProductType {
  const byKey = PRODUCT_KEYS[device.productKey];
  if (byKey) return byKey;
  const name = (device.productName ?? '').toLowerCase();
  if (name.includes('pro'))   return 'pilote-pro';
  if (name.includes('glow'))  return 'glow';
  if (name.includes('shine')) return 'shine';
  return 'pilote';
}

// Returns true if the device is a Heatzy Pilote Pro
export function isPilotePro(device: Pick<Device, 'productName' | 'productKey'>): boolean {
  return getProductType(device) === 'pilote-pro';
}

// Schedule: 7 days × 48 half-hours (4 × 30-min sub-slots per 2-hour API slot)
export type ScheduleMode = 'cft' | 'eco' | 'fro';
export type WeekSchedule = ScheduleMode[][]; // [day 0-6][halfhour 0-47]

// --- Zones (localStorage) ---
export interface Zone {
  id: string;
  name: string;
  deviceIds: string[];
  schedule?: WeekSchedule;
  createdAt: number;
}

// --- UI ---
export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}
