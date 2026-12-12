'use client';

// Diagnostics view: shows exactly what the Gizwits cloud returns for each bound
// device, so web-app/iOS-app discrepancies can be traced to data vs. UI.
// Secrets (token, passcode) are stripped from everything displayed or copied.

import { useEffect, useState, useCallback } from 'react';
import { api } from '@/lib/api/client';
import { wsManager } from '@/lib/wsManager';

const SECRET_KEYS = new Set(['passcode', 'token', 'user_token', 'uid']);

function scrub<T>(v: T): T {
  if (Array.isArray(v)) return v.map(scrub) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.has(k) ? '«masqué»' : scrub(val);
    }
    return out as T;
  }
  return v;
}

interface Row {
  binding: Record<string, unknown>;
  inDefaultList: boolean;
  latest?: { attr?: Record<string, unknown>; updated_at?: number } | { error: string };
}

interface WsEvent { t: number; cmd: string; data?: unknown }

function ago(sec?: number) {
  if (!sec) return '—';
  const d = Math.round(Date.now() / 1000 - sec);
  if (d < 120) return `${d} s`;
  if (d < 7200) return `${Math.round(d / 60)} min`;
  if (d < 172800) return `${Math.round(d / 3600)} h`;
  return `${Math.round(d / 86400)} j`;
}

export default function DebugPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [events, setEvents] = useState<WsEvent[]>([]);
  const [copied, setCopied] = useState(false);
  const [datapoints, setDatapoints] = useState<Record<string, unknown>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [def, all] = await Promise.all([api.getBindingsRaw(false), api.getBindingsRaw(true)]);
      const defIds = new Set((def.devices ?? []).map((d) => d.did as string));
      const list = all.devices ?? def.devices ?? [];
      const latest = await Promise.allSettled(list.map((d) => api.getDeviceStatus(d.did as string)));
      const keys = Array.from(new Set(list.map((d) => d.product_key as string).filter(Boolean)));
      const dps = await Promise.allSettled(keys.map((k) => api.getDatapoints(k)));
      setDatapoints(Object.fromEntries(keys.map((k, i) => {
        const r = dps[i];
        return [k, r.status === 'fulfilled' ? r.value
          : { error: r.reason instanceof Error ? r.reason.message : String(r.reason) }];
      })));
      setRows(list.map((b, i) => {
        const r = latest[i];
        return {
          binding: b,
          inDefaultList: defIds.has(b.did as string),
          latest: r.status === 'fulfilled'
            ? (r.value as unknown as Row['latest'])
            : { error: r.reason instanceof Error ? r.reason.message : String(r.reason) },
        };
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Live WebSocket frames (pings/pongs excluded)
  useEffect(() => {
    if (!wsManager) return;
    const off = wsManager.addRawListener((msg) => {
      if (msg.cmd === 'pong') return;
      setEvents((prev) => [{ t: Date.now(), ...msg }, ...prev].slice(0, 200));
    });
    // Ask every bound device for its current state so s2c_noti frames show up
    const id = setTimeout(() => {
      rows.forEach((r) => wsManager?.requestReadDid(r.binding.did as string));
    }, 1500);
    return () => { off(); clearTimeout(id); };
  }, [rows]);

  const report = () => JSON.stringify(scrub({
    generated_at: new Date().toISOString(),
    user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    devices: rows,
    datapoints,
    ws_events: events.slice(0, 100),
  }), null, 2);

  const copy = async () => {
    await navigator.clipboard.writeText(report());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-lg font-semibold text-gray-900">Diagnostic des appareils</h2>
        <div className="flex gap-2">
          <button onClick={load} disabled={loading}
            className="text-sm px-3 py-1.5 rounded border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-50">
            {loading ? '…' : '↺ Recharger'}
          </button>
          <button onClick={copy}
            className="text-sm px-3 py-1.5 rounded bg-gray-900 text-white hover:bg-gray-700">
            {copied ? '✓ Copié' : '⎘ Copier le rapport JSON'}
          </button>
        </div>
      </div>
      <p className="text-xs text-gray-500">
        Données brutes du cloud Gizwits. Le jeton et le passcode sont masqués dans le rapport copié.
      </p>
      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto bg-white rounded-xl border border-gray-200">
        <table className="min-w-full text-xs">
          <thead className="bg-gray-50 text-gray-500 text-left">
            <tr>
              {['MAC', 'did', 'Produit', 'product_key', 'is_online (bindings)', 'Liste par défaut', 'mode (latest)', 'Dernière donnée', 'Attributs'].map((h) => (
                <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const b = r.binding;
              const l = r.latest as { attr?: Record<string, unknown>; updated_at?: number; error?: string } | undefined;
              const lastWsOnline = events.find(
                (e) => e.cmd === 's2c_online_status' && (e.data as { did?: string })?.did === b.did,
              );
              return (
                <tr key={b.did as string} className="border-t border-gray-100 align-top">
                  <td className="px-3 py-2 font-mono">{String(b.mac ?? '')}</td>
                  <td className="px-3 py-2 font-mono">{String(b.did ?? '')}</td>
                  <td className="px-3 py-2">{String(b.product_name ?? '')}</td>
                  <td className="px-3 py-2 font-mono">{String(b.product_key ?? '')}</td>
                  <td className="px-3 py-2">
                    {b.is_online ? '🟢 true' : '⚪ false'}
                    {lastWsOnline && (
                      <div className="text-gray-400">WS: {String((lastWsOnline.data as { online?: boolean }).online)}</div>
                    )}
                  </td>
                  <td className="px-3 py-2">{r.inDefaultList ? 'oui' : 'non (désactivé)'}</td>
                  <td className="px-3 py-2">{l?.error ? <span className="text-red-600">{l.error}</span> : String(l?.attr?.mode ?? '—')}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{ago(l?.updated_at)}</td>
                  <td className="px-3 py-2 font-mono text-gray-500 max-w-md break-all">
                    {l?.attr ? Object.keys(l.attr).join(', ') : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-gray-700 mb-2">WebSocket — événements en direct ({events.length})</h3>
        <div className="bg-gray-900 text-gray-100 rounded-xl p-3 font-mono text-[11px] max-h-96 overflow-auto">
          {events.length === 0 && <p className="text-gray-400">En attente…</p>}
          {events.map((e, i) => (
            <div key={i} className="whitespace-pre-wrap break-all">
              <span className="text-gray-500">{new Date(e.t).toLocaleTimeString()}</span>{' '}
              <span className="text-amber-300">{e.cmd}</span>{' '}
              {e.data !== undefined && JSON.stringify(scrub(e.data))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
