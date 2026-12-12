'use client';

import { useState, useCallback, useEffect } from 'react';
import { Device, HeatzyMode, DerogationMode, ProductType } from '@/types';
import { ModeSelector } from './ModeSelector';
import { PiloteProTemperature } from './PiloteProTemperature';
import { PiloteProPresence } from './PiloteProPresence';
import { api } from '@/lib/api/client';
import { useToast } from '@/contexts/ToastContext';

interface Props {
  device: Device;
  pendingMode: HeatzyMode | null;
  onModeChange: (mode: HeatzyMode) => Promise<void>;
  productType: ProductType;
}

type Tab = 'mode' | 'temperature' | 'presence';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'mode',        label: 'Mode',        icon: '🌡' },
  { id: 'temperature', label: 'Thermostat',   icon: '🎯' },
  { id: 'presence',    label: 'Présence',     icon: '👤' },
];

const SIGNAL_LABEL: Record<string, string> = {
  cft: 'Confort', cft1: 'Confort -1', cft2: 'Confort -2', eco: 'Éco', fro: 'Hors gel', stop: 'Arrêt',
};

export function PiloteProPanel({ device, pendingMode, onModeChange, productType }: Props) {
  const [tab, setTab]                         = useState<Tab>('mode');
  const [windowEnabled, setWindowEnabled]     = useState<boolean>(
    device.proAttrs?.window_switch === 1
  );
  const [lockEnabled, setLockEnabled]         = useState<boolean>(
    device.proAttrs?.lock_switch === 1
  );
  const [togglingWindow, setTogglingWindow]   = useState(false);
  const [togglingLock, setTogglingLock]       = useState(false);
  // com_temp: 0..100 with 50 = no correction; offset shown in tenths of °C (-50..+50 = ±5 °C)
  const [tempOffset, setTempOffset]           = useState<number>((device.proAttrs?.com_temp ?? 50) - 50);
  const [tempStep, setTempStep]               = useState<'off' | 'on'>(device.proAttrs?.temp_set_step ?? 'off');
  const [savingOffset, setSavingOffset]       = useState(false);

  // Follow the device when it reports changes (WebSocket push, another app),
  // except while a toggle of ours is in flight.
  const pa = device.proAttrs;
  useEffect(() => { if (!togglingWindow && pa?.window_switch !== undefined) setWindowEnabled(pa.window_switch === 1); },
    [pa?.window_switch]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!togglingLock && pa?.lock_switch !== undefined) setLockEnabled(pa.lock_switch === 1); },
    [pa?.lock_switch]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!savingOffset && pa?.com_temp !== undefined) setTempOffset(pa.com_temp - 50); },
    [pa?.com_temp]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (pa?.temp_set_step) setTempStep(pa.temp_set_step); }, [pa?.temp_set_step]);
  const { showToast } = useToast();

  const proAttrs = device.proAttrs ?? {};

  // ── Temperature setpoints ──────────────────────────────────────────────────
  const handleSaveTemps = useCallback(async (cftTemp: number, ecoTemp: number) => {
    await api.controlDevice(device.did, { attrs: { cft_temp: cftTemp, eco_temp: ecoTemp } });
    showToast('success', 'Consignes enregistrées');
  }, [device.did, showToast]);

  // ── Window detection ───────────────────────────────────────────────────────
  const handleToggleWindow = useCallback(async () => {
    const next = windowEnabled ? 0 : 1;
    setTogglingWindow(true);
    try {
      await api.controlDevice(device.did, { attrs: { window_switch: next } });
      setWindowEnabled(next === 1);
      showToast('success', next ? 'Détection fenêtre activée' : 'Détection fenêtre désactivée');
    } catch {
      showToast('error', 'Erreur lors du changement');
    } finally {
      setTogglingWindow(false);
    }
  }, [device.did, windowEnabled, showToast]);

  // ── Lock ──────────────────────────────────────────────────────────────────
  const handleToggleLock = useCallback(async () => {
    const next = lockEnabled ? 0 : 1;
    setTogglingLock(true);
    try {
      await api.controlDevice(device.did, { attrs: { lock_switch: next } });
      setLockEnabled(next === 1);
      showToast('success', next ? 'Verrouillage activé' : 'Verrouillage désactivé');
    } catch {
      showToast('error', 'Erreur lors du changement');
    } finally {
      setTogglingLock(false);
    }
  }, [device.did, lockEnabled, showToast]);

  // ── Regulation (Fil Pilote / Température) ─────────────────────────────────
  const [regulation, setRegulation] = useState(device.proAttrs?.regulation);
  const [savingRegulation, setSavingRegulation] = useState(false);
  useEffect(() => {
    if (!savingRegulation && pa?.regulation) setRegulation(pa.regulation);
  }, [pa?.regulation]); // eslint-disable-line react-hooks/exhaustive-deps
  const handleSetRegulation = useCallback(async (next: 'filpilote' | 'thermostat') => {
    if (next === regulation) return;
    setSavingRegulation(true);
    const previous = regulation;
    setRegulation(next);
    try {
      await api.controlDevice(device.did, { attrs: { boost_time: next === 'filpilote' ? 1 : 0 } });
      showToast('success', next === 'filpilote' ? 'Régulation : Fil pilote' : 'Régulation : Température');
    } catch {
      setRegulation(previous);
      showToast('error', 'Erreur lors du changement de régulation');
    } finally {
      setSavingRegulation(false);
    }
  }, [device.did, regulation, showToast]);

  // ── Calibration & step ────────────────────────────────────────────────────
  const handleSaveOffset = useCallback(async () => {
    setSavingOffset(true);
    try {
      await api.controlDevice(device.did, { attrs: { com_temp: tempOffset + 50 } });
      showToast('success', 'Étalonnage enregistré');
    } catch {
      showToast('error', "Erreur lors de l'enregistrement");
    } finally {
      setSavingOffset(false);
    }
  }, [device.did, tempOffset, showToast]);

  const handleSaveStep = useCallback(async (step: 'off' | 'on') => {
    setTempStep(step);
    try {
      // datapoint temp_set_step: 'off' = 1 °C, 'on' = 0.5 °C
      await api.controlDevice(device.did, { attrs: { temp_set_step: step } });
      showToast('success', `Pas réglé sur ${step === 'on' ? '0.5' : '1'}°C`);
    } catch {
      showToast('error', 'Erreur lors du changement');
    }
  }, [device.did, showToast]);

  // ── Derogation helpers ─────────────────────────────────────────────────────
  const sendDerog = useCallback(async (mode: DerogationMode, time: number) => {
    await api.controlDevice(device.did, { attrs: { derog_mode: mode, derog_time: time } });
  }, [device.did]);

  const handleSetPresence = useCallback(async (enabled: boolean, minutes: number) => {
    await sendDerog(enabled ? DerogationMode.Presence : DerogationMode.Off, minutes);
    showToast('success', enabled ? 'Présence activée' : 'Présence désactivée');
  }, [sendDerog, showToast]);

  const handleSetBoost = useCallback(async (minutes: number) => {
    await sendDerog(DerogationMode.Boost, minutes);
    showToast('success', `Boost Confort lancé pour ${minutes} min`);
  }, [sendDerog, showToast]);

  const handleSetVacation = useCallback(async (days: number) => {
    await sendDerog(DerogationMode.Vacation, days);
    showToast('success', `Mode vacances activé pour ${days} jour${days > 1 ? 's' : ''}`);
  }, [sendDerog, showToast]);

  const handleClearDerog = useCallback(async () => {
    await api.controlDevice(device.did, { attrs: { derog_mode: DerogationMode.Off, derog_time: 0 } });
    showToast('success', 'Dérogation annulée');
  }, [device.did, showToast]);

  return (
    <div className="space-y-3">
      {/* Tab bar */}
      <div className="flex border border-gray-200 rounded-lg overflow-hidden text-xs">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 py-2 font-medium transition-colors ${
              tab === t.id
                ? 'bg-indigo-600 text-white'
                : 'bg-white text-gray-600 hover:bg-gray-50'
            }`}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {/* ── Mode tab ── */}
      {tab === 'mode' && (
        <div className="space-y-3">
          {/* Operating way, stored in boost_time: 1 = Fil Pilote, 0 = Température. */}
          <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-lg">
            <span className="text-xs text-gray-500 mr-1">Régulation :</span>
            {(['filpilote', 'thermostat'] as const).map((r) => (
              <button
                key={r}
                onClick={() => handleSetRegulation(r)}
                disabled={savingRegulation || regulation === undefined}
                className={`flex-1 text-xs py-1.5 rounded font-medium transition-colors disabled:opacity-50 ${
                  regulation === r
                    ? 'bg-white shadow text-gray-800 border border-gray-200'
                    : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                {r === 'filpilote' ? 'Fil pilote' : 'Température'}
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-500">
            {regulation === 'filpilote'
              ? 'Envoie directement au radiateur l’ordre sélectionné.'
              : regulation === 'thermostat'
                ? 'La sonde régule la température vers la consigne du mode sélectionné.'
                : 'Mode de régulation inconnu (en attente des données de l’appareil).'}
          </p>
          <ModeSelector
            current={pendingMode ?? device.currentMode}
            onChange={onModeChange}
            disabled={!!pendingMode}
          />
          {(proAttrs.cur_signal !== undefined || proAttrs.cft_temp !== undefined) && (
            <div className="p-2 bg-indigo-50 rounded-lg text-xs text-indigo-700 space-y-1">
              {proAttrs.cur_signal !== undefined && (
                <p>
                  📡 Ordre envoyé au radiateur : <strong>{SIGNAL_LABEL[proAttrs.cur_signal] ?? proAttrs.cur_signal}</strong>
                  {proAttrs.heating_state !== undefined && (
                    <> · {proAttrs.heating_state === 1 ? '🔥 chauffe' : 'ne chauffe pas'}</>
                  )}
                </p>
              )}
              {proAttrs.cur_mode !== undefined && proAttrs.cur_mode !== device.currentMode && (
                <p>⚙️ Mode effectif : <strong>{SIGNAL_LABEL[proAttrs.cur_mode] ?? proAttrs.cur_mode}</strong></p>
              )}
              {proAttrs.cft_temp !== undefined && (
                <p>🎯 Consignes : Confort <strong>{(proAttrs.cft_temp / 10).toFixed(1)} °C</strong>
                  {proAttrs.eco_temp !== undefined && <> · Éco <strong>{(proAttrs.eco_temp / 10).toFixed(1)} °C</strong></>}
                </p>
              )}
            </div>
          )}

          {/* Window detection toggle */}
          <div className="flex items-center justify-between pt-1 border-t border-gray-100">
            <div>
              <p className="text-xs font-medium text-gray-700">🪟 Détection fenêtre ouverte</p>
              <p className="text-xs text-gray-400">Coupe le chauffage si la temp. chute brutalement</p>
            </div>
            <button
              onClick={handleToggleWindow}
              disabled={togglingWindow}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none ${
                windowEnabled ? 'bg-emerald-500' : 'bg-gray-300'
              } disabled:opacity-50`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                  windowEnabled ? 'translate-x-4.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {/* Lock toggle */}
          <div className="flex items-center justify-between pt-1 border-t border-gray-100">
            <div>
              <p className="text-xs font-medium text-gray-700">🔒 Mode Verrouillage</p>
              <p className="text-xs text-gray-400">Empêche toute modification sur le produit physique</p>
            </div>
            <button
              onClick={handleToggleLock}
              disabled={togglingLock}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none ${
                lockEnabled ? 'bg-emerald-500' : 'bg-gray-300'
              } disabled:opacity-50`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                  lockEnabled ? 'translate-x-4.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

        </div>
      )}

      {/* ── Thermostat tab ── */}
      {tab === 'temperature' && (
        <div className="space-y-4">
          <PiloteProTemperature
            curTemp={proAttrs.cur_temp}
            curHumi={proAttrs.cur_humi}
            cftTemp={proAttrs.cft_temp}
            ecoTemp={proAttrs.eco_temp}
            onSave={handleSaveTemps}
          />

          {/* Advanced calibration settings */}
          <div className="border-t border-gray-100 pt-3 space-y-3">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Réglages avancés</p>

            {/* Étalonnage sonde */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-gray-700">Étalonnage sonde</p>
                  <p className="text-xs text-gray-400">Correction de -5°C à +5°C</p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    className="w-5 h-5 rounded bg-gray-100 hover:bg-gray-200 text-xs font-bold leading-none"
                    onClick={() => setTempOffset(Math.max(-50, tempOffset - 5))}
                  >−</button>
                  <span className="text-sm font-bold w-14 text-center text-indigo-700">
                    {tempOffset >= 0 ? '+' : ''}{(tempOffset / 10).toFixed(1)}°C
                  </span>
                  <button
                    className="w-5 h-5 rounded bg-gray-100 hover:bg-gray-200 text-xs font-bold leading-none"
                    onClick={() => setTempOffset(Math.min(50, tempOffset + 5))}
                  >+</button>
                </div>
              </div>
              <button
                onClick={handleSaveOffset}
                disabled={savingOffset}
                className="w-full text-xs py-1.5 rounded border border-indigo-200 text-indigo-700 hover:bg-indigo-50 font-medium transition-colors disabled:opacity-50"
              >
                {savingOffset ? 'Enregistrement…' : 'Appliquer l\'étalonnage'}
              </button>
            </div>

            {/* Réglage du pas */}
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-gray-700">Pas de température</p>
                <p className="text-xs text-gray-400">Incrément des boutons +/-</p>
              </div>
              <div className="flex gap-1">
                {([{ val: 'on' as const, label: '0.5°C' }, { val: 'off' as const, label: '1°C' }]).map(({ val, label }) => (
                  <button
                    key={val}
                    onClick={() => handleSaveStep(val)}
                    className={`text-xs px-2 py-1 rounded border transition-colors ${
                      tempStep === val
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'border-gray-300 text-gray-600 hover:bg-gray-50'
                    }`}
                  >{label}</button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Presence tab ── */}
      {tab === 'presence' && (
        <PiloteProPresence
          derogMode={proAttrs.derog_mode}
          derogTime={proAttrs.derog_time}
          onSetPresence={handleSetPresence}
          onSetBoost={handleSetBoost}
          onSetVacation={handleSetVacation}
          onClearDerog={handleClearDerog}
        />
      )}
    </div>
  );
}
