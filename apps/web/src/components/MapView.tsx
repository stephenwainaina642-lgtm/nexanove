import { Component, useEffect, useMemo, useState, type ReactNode } from 'react';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import L from 'leaflet';
import { MapPinOff } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface MapPoint {
  id?: string;
  lat: number;
  lng: number;
  label?: string;
  description?: string;
  tone?: 'navy' | 'green' | 'amber' | 'red' | 'blue';
  /** Emphasise with a soft halo (used for the live driver position). */
  pulse?: boolean;
}

export const MAP_TONES: Record<NonNullable<MapPoint['tone']>, string> = {
  navy: '#0B1F3A',
  green: '#0DB568',
  amber: '#F59E0B',
  red: '#DC2626',
  blue: '#0284C7',
};

const DEFAULT_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const DEFAULT_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
const TILE_URL = (import.meta.env.VITE_MAP_TILE_URL as string | undefined) || DEFAULT_TILE_URL;
const ATTRIBUTION = (import.meta.env.VITE_MAP_TILE_ATTRIBUTION as string | undefined) || DEFAULT_ATTRIBUTION;
const NAIROBI: [number, number] = [-1.2864, 36.8172];

function pinIcon(color: string, pulse = false): L.DivIcon {
  const halo = pulse
    ? `<span style="position:absolute;left:50%;top:28px;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:9999px;background:${color}33;animation:ping 1.8s cubic-bezier(0,0,.2,1) infinite"></span>`
    : '';
  return L.divIcon({
    className: 'nexa-pin',
    iconSize: [34, 44],
    iconAnchor: [17, 42],
    popupAnchor: [0, -38],
    html: `<div style="position:relative;width:34px;height:44px">
      ${halo}
      <svg width="34" height="44" viewBox="0 0 34 44" fill="none" xmlns="http://www.w3.org/2000/svg" style="position:relative;filter:drop-shadow(0 4px 6px rgba(7,20,39,.35))">
        <path d="M17 1.5C8.44 1.5 1.5 8.36 1.5 16.86c0 10.9 12.4 23.2 14.67 25.38a1.17 1.17 0 0 0 1.66 0C20.1 40.06 32.5 27.76 32.5 16.86 32.5 8.36 25.56 1.5 17 1.5Z" fill="${color}" stroke="white" stroke-width="3"/>
        <circle cx="17" cy="16.5" r="5.2" fill="white"/>
      </svg>
    </div>`,
  });
}

function FitBounds({ points, polyline }: { points: MapPoint[]; polyline: [number, number][] }) {
  const map = useMap();
  const key = useMemo(
    () => `${points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|')}#${polyline.length ? `${polyline[0]}#${polyline[polyline.length - 1]}` : ''}`,
    [points, polyline],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => map.invalidateSize(), 180);
    return () => window.clearTimeout(timer);
  }, [map]);
  useEffect(() => {
    const coords: [number, number][] = [...points.map((p) => [p.lat, p.lng] as [number, number]), ...polyline];
    if (coords.length === 0) return;
    if (coords.length === 1) {
      map.setView(coords[0], 13, { animate: false });
      return;
    }
    const bounds = L.latLngBounds(coords);
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14, animate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map]);
  return null;
}

class MapErrorBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export interface MapViewProps {
  points?: MapPoint[];
  polyline?: number[][] | null;
  className?: string;
  height?: number | string;
  fit?: boolean;
  interactive?: boolean;
  fallbackNote?: string;
}

function StaticFallback({ points, note }: { points: MapPoint[]; note: string }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-navy-50 px-6 py-8 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-navy-600 shadow-sm">
        <MapPinOff className="h-5 w-5" aria-hidden />
      </div>
      <div>
        <p className="text-sm font-semibold text-navy-950">Map preview unavailable</p>
        <p className="mt-1 text-xs text-slate-500">{note}</p>
      </div>
      {points.length > 0 && (
        <ul className="space-y-1 text-xs text-navy-800">
          {points.map((p, i) => (
            <li key={p.id ?? i}>
              {p.label ? `${p.label} · ` : ''}
              {p.lat.toFixed(5)}, {p.lng.toFixed(5)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MapView({ points = [], polyline = null, className, height = 320, fit = true, interactive = true, fallbackNote = 'Showing saved coordinates instead of the street map.' }: MapViewProps) {
  const [tilesFailed, setTilesFailed] = useState(false);
  const line = useMemo(() => {
    if (!Array.isArray(polyline)) return [];
    return polyline
      .filter((c): c is [number, number] => Array.isArray(c) && c.length >= 2 && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])))
      .map((c) => [Number(c[0]), Number(c[1])] as [number, number]);
  }, [polyline]);
  const validPoints = useMemo(
    () => points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && (Math.abs(p.lat) > 0.0001 || Math.abs(p.lng) > 0.0001)),
    [points],
  );

  const fallback = <StaticFallback points={validPoints} note={fallbackNote} />;

  return (
    <div className={cn('relative overflow-hidden rounded-2xl border border-navy-100 bg-[#E8EEF5]', className)} style={{ height }}>
      <MapErrorBoundary fallback={fallback}>
        <MapContainer
          center={validPoints[0] ? [validPoints[0].lat, validPoints[0].lng] : NAIROBI}
          zoom={12}
          scrollWheelZoom={false}
          dragging={interactive}
          zoomControl={interactive}
          style={{ height: '100%', width: '100%' }}
        >
          <TileLayer url={TILE_URL} attribution={ATTRIBUTION} eventHandlers={{ tileerror: () => setTilesFailed(true) }} />
          {fit && <FitBounds points={validPoints} polyline={line} />}
          {line.length > 1 && <Polyline positions={line} pathOptions={{ color: '#0B1F3A', weight: 4, opacity: 0.75, dashArray: '1 9', lineCap: 'round' }} />}
          {validPoints.map((p, i) => (
            <Marker key={p.id ?? `${p.lat}-${p.lng}-${i}`} position={[p.lat, p.lng]} icon={pinIcon(MAP_TONES[p.tone ?? 'navy'], p.pulse)}>
              {(p.label || p.description) && (
                <Popup>
                  <div className="min-w-[140px] space-y-0.5">
                    {p.label && <p className="text-[13px] font-semibold text-navy-950">{p.label}</p>}
                    {p.description && <p className="text-xs leading-relaxed text-slate-600">{p.description}</p>}
                    <p className="pt-1 font-mono text-[10px] text-slate-400">
                      {p.lat.toFixed(5)}, {p.lng.toFixed(5)}
                    </p>
                  </div>
                </Popup>
              )}
            </Marker>
          ))}
        </MapContainer>
      </MapErrorBoundary>
      {tilesFailed && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-[500] rounded-xl bg-white/95 px-3.5 py-2 text-xs text-slate-600 shadow-card">
          Map tiles could not be loaded. Pins still show approximate coordinates on the grid.
        </div>
      )}
      <style>{`@keyframes ping{75%,100%{transform:scale(2);opacity:0}}`}</style>
    </div>
  );
}
