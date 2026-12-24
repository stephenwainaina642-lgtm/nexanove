import { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { Crosshair, Loader2, MapPin, Search } from 'lucide-react';
import { apiGet, errorMessage } from '@/lib/api';
import { useDebounced, getCurrentPosition } from '@/lib/hooks';
import { cn } from '@/lib/cn';
import { Input } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';

export interface PlaceValue {
  lat: number;
  lng: number;
  label: string;
  address: string;
}

interface GeocodeResult {
  label: string;
  address: string;
  lat: number;
  lng: number;
}

const DEFAULT_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_URL = (import.meta.env.VITE_MAP_TILE_URL as string | undefined) || DEFAULT_TILE_URL;

function pin(tone: string): L.DivIcon {
  return L.divIcon({
    className: 'nexa-pin',
    iconSize: [30, 40],
    iconAnchor: [15, 38],
    html: `<div style="position:relative;width:30px;height:40px;filter:drop-shadow(0 4px 6px rgba(7,20,39,.35))">
      <svg width="30" height="40" viewBox="0 0 34 44" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M17 1.5C8.44 1.5 1.5 8.36 1.5 16.86c0 10.9 12.4 23.2 14.67 25.38a1.17 1.17 0 0 0 1.66 0C20.1 40.06 32.5 27.76 32.5 16.86 32.5 8.36 25.56 1.5 17 1.5Z" fill="${tone}" stroke="white" stroke-width="3"/>
        <circle cx="17" cy="16.5" r="5.2" fill="white"/>
      </svg>
    </div>`,
  });
}

function Recenter({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lng], Math.max(map.getZoom(), 13), { animate: true });
  }, [lat, lng, map]);
  return null;
}

function ClickToPin({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      onPick(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    },
  });
  return null;
}

export function LocationPicker({
  title,
  tone = 'navy',
  value,
  onChange,
  error,
  hint,
}: {
  title: string;
  tone?: 'navy' | 'green';
  value: PlaceValue;
  onChange: (next: PlaceValue) => void;
  error?: string;
  hint?: string;
}) {
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query, 400);
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [locating, setLocating] = useState(false);
  const [showCoords, setShowCoords] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [mapCenter, setMapCenter] = useState<[number, number]>([value.lat, value.lng]);
  const reverseSeq = useRef(0);
  const color = tone === 'green' ? '#0DB568' : '#0B1F3A';

  useEffect(() => {
    const q = debounced.trim();
    if (q.length < 3) {
      setResults([]);
      setSearchError('');
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    setSearchError('');
    apiGet<GeocodeResult[]>('/api/v1/geo/search', { q, lat: value.lat, lng: value.lng }, { signal: controller.signal, auth: false })
      .then((rows) => setResults(Array.isArray(rows) ? rows : []))
      .catch((err) => {
        if ((err as Error)?.name === 'AbortError') return;
        setResults([]);
        setSearchError(errorMessage(err));
      })
      .finally(() => setSearching(false));
    return () => controller.abort();
    // Only re-run when the typed query changes; using current value as a location bias would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const resolveAddress = async (lat: number, lng: number) => {
    const seq = ++reverseSeq.current;
    try {
      const result = await apiGet<GeocodeResult | null>('/api/v1/geo/reverse', { lat, lng }, { auth: false });
      if (seq !== reverseSeq.current) return;
      if (result) onChange({ lat, lng, label: result.label, address: result.address });
    } catch {
      // Reverse geocoding is best-effort; the coordinates remain valid and the address can be typed.
    }
  };

  const pickOnMap = (lat: number, lng: number) => {
    onChange({ lat, lng, label: value.label && value.label !== 'Pinned location' ? value.label : 'Pinned location', address: value.address || `Pinned at ${lat.toFixed(5)}, ${lng.toFixed(5)}` });
    void resolveAddress(lat, lng);
  };

  const chooseResult = (r: GeocodeResult) => {
    onChange({ lat: r.lat, lng: r.lng, label: r.label, address: r.address });
    setMapCenter([r.lat, r.lng]);
    setQuery('');
    setResults([]);
  };

  const locateMe = async () => {
    setLocating(true);
    try {
      const pos = await getCurrentPosition();
      const lat = Number(pos.lat.toFixed(6));
      const lng = Number(pos.lng.toFixed(6));
      onChange({ lat, lng, label: 'Current location', address: `Current location (${lat.toFixed(5)}, ${lng.toFixed(5)})` });
      setMapCenter([lat, lng]);
      await resolveAddress(lat, lng);
    } catch (err) {
      setSearchError(errorMessage(err));
    } finally {
      setLocating(false);
    }
  };

  const pinIcon = useMemo(() => pin(color), [color]);

  return (
    <div className={cn('rounded-2xl border bg-white p-4 sm:p-5', error ? 'border-red-300' : 'border-navy-100')}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-navy-950">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg text-white" style={{ background: color }}>
            <MapPin className="h-3.5 w-3.5" aria-hidden />
          </span>
          {title}
        </h3>
        <Button variant="ghost" size="xs" onClick={locateMe} loading={locating}>
          {!locating && <Crosshair className="h-3.5 w-3.5" aria-hidden />}
          Use my location
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1.05fr]">
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-[19px] h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <Input
              label="Search for a place or street"
              placeholder="e.g. Westlands, Nairobi or JKIA"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="[&_input]:pl-10"
              autoComplete="off"
            />
            {searching && <Loader2 className="absolute right-3.5 top-[19px] h-4 w-4 -translate-y-1/2 animate-spin text-navy-400" aria-hidden />}
          </div>
          {searchError && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800 ring-1 ring-inset ring-amber-200">{searchError}</p>}
          {results.length > 0 && (
            <ul className="max-h-52 divide-y divide-navy-50 overflow-y-auto rounded-xl border border-navy-100 bg-white shadow-card">
              {results.map((r, i) => (
                <li key={`${r.lat}-${r.lng}-${i}`}>
                  <button type="button" onClick={() => chooseResult(r)} className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition hover:bg-navy-50/70">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-400" aria-hidden />
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-navy-950">{r.label}</span>
                      <span className="block truncate text-xs text-slate-500">{r.address}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <Input
            label="Place name"
            placeholder="e.g. Home, Warehouse, Office"
            value={value.label}
            onChange={(e) => onChange({ ...value, label: e.target.value })}
            error={error && !value.label ? 'Give this place a short name' : undefined}
            maxLength={120}
          />
          <Input
            label="Full address / landmark"
            placeholder="Building, street, area, town"
            value={value.address}
            onChange={(e) => onChange({ ...value, address: e.target.value })}
            maxLength={400}
          />
          {hint && <p className="text-xs text-slate-500">{hint}</p>}
          <button type="button" onClick={() => setShowCoords((v) => !v)} className="text-xs font-medium text-navy-600 underline-offset-2 hover:underline">
            {showCoords ? 'Hide coordinates' : 'Enter coordinates manually'}
          </button>
          {showCoords && (
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Latitude"
                type="number"
                step="0.000001"
                value={value.lat}
                onChange={(e) => onChange({ ...value, lat: Number(e.target.value) })}
              />
              <Input
                label="Longitude"
                type="number"
                step="0.000001"
                value={value.lng}
                onChange={(e) => onChange({ ...value, lng: Number(e.target.value) })}
              />
            </div>
          )}
        </div>

        <div className="relative h-[240px] overflow-hidden rounded-xl border border-navy-100 bg-[#E8EEF5] lg:h-auto lg:min-h-[280px]">
          <MapContainer center={mapCenter} zoom={13} scrollWheelZoom={false} style={{ height: '100%', width: '100%', position: 'absolute', inset: 0 }}>
            <TileLayer url={TILE_URL} attribution="&copy; OpenStreetMap contributors" eventHandlers={{ tileerror: () => setTilesFailed(true) }} />
            <Recenter lat={mapCenter[0]} lng={mapCenter[1]} />
            <ClickToPin onPick={pickOnMap} />
            <Marker position={[value.lat, value.lng]} icon={pinIcon} />
          </MapContainer>
          <div className="pointer-events-none absolute inset-x-2 bottom-2 z-[500] flex items-center justify-between gap-2 rounded-lg bg-white/95 px-3 py-1.5 text-[11px] text-slate-600 shadow-sm">
            <span>{tilesFailed ? 'Tiles unavailable — tap still sets coordinates.' : 'Tap on the map to drop the pin.'}</span>
            <span className="shrink-0 font-mono text-[10px] text-slate-400">
              {value.lat.toFixed(4)}, {value.lng.toFixed(4)}
            </span>
          </div>
        </div>
      </div>
      {error && <p className="mt-3 text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}
