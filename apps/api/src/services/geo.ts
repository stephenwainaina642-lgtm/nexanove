import env from '../config/env';
import { prisma } from '../lib/prisma';
import { serviceUnavailable, unprocessable } from '../lib/errors';
import { round2 } from '../lib/utils';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface RouteResult {
  distanceKm: number;
  durationMin: number;
  polyline: [number, number][] | null;
  provider: string;
}

export const haversineKm = (a: LatLng, b: LatLng): number => {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};

function haversineRoute(a: LatLng, b: LatLng): RouteResult {
  const straight = haversineKm(a, b);
  const distanceKm = Math.max(0.5, straight * 1.32);
  const avgSpeed = distanceKm < 25 ? 26 : 55;
  const durationMin = Math.max(5, Math.round((distanceKm / avgSpeed) * 60 + 4));
  return { distanceKm: round2(distanceKm), durationMin, polyline: null, provider: 'haversine' };
}

function decodePolyline(encoded: string): [number, number][] {
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
}

async function fetchJson(url: string, timeoutMs = 5000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'NexaMove/1.0 (routing; support@nexamove.co.ke)', Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Routing provider abstraction. Distance and ETA are computed server-side only.
 * Falls back to a conservative haversine estimate when the upstream provider fails.
 */
export async function getRoute(origin: LatLng, destination: LatLng): Promise<RouteResult> {
  const provider = env.ROUTING_PROVIDER;
  try {
    if (provider === 'osrm') {
      const url = `${env.OSRM_BASE_URL}/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson`;
      const json = (await fetchJson(url)) as {
        code?: string;
        routes?: { distance: number; duration: number; geometry?: { coordinates: [number, number][] } }[];
      };
      const route = json.routes?.[0];
      if (json.code === 'Ok' && route) {
        return {
          distanceKm: round2(Math.max(0.1, route.distance / 1000)),
          durationMin: Math.max(1, Math.round(route.duration / 60)),
          polyline: route.geometry?.coordinates?.map(([lng, lat]) => [lat, lng] as [number, number]) ?? null,
          provider: 'osrm',
        };
      }
    }
    if (provider === 'google' && env.GOOGLE_MAPS_API_KEY) {
      const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${origin.lat},${origin.lng}&destination=${destination.lat},${destination.lng}&key=${env.GOOGLE_MAPS_API_KEY}`;
      const json = (await fetchJson(url)) as {
        status?: string;
        routes?: { legs: { distance: { value: number }; duration: { value: number } }[]; overview_polyline?: { points: string } }[];
      };
      const route = json.routes?.[0];
      const leg = route?.legs?.[0];
      if (json.status === 'OK' && route && leg) {
        return {
          distanceKm: round2(Math.max(0.1, leg.distance.value / 1000)),
          durationMin: Math.max(1, Math.round(leg.duration.value / 60)),
          polyline: route.overview_polyline?.points ? decodePolyline(route.overview_polyline.points) : null,
          provider: 'google',
        };
      }
    }
    if (provider === 'mapbox' && env.MAPBOX_ACCESS_TOKEN) {
      const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?geometries=geojson&overview=full&access_token=${env.MAPBOX_ACCESS_TOKEN}`;
      const json = (await fetchJson(url)) as {
        code?: string;
        routes?: { distance: number; duration: number; geometry?: { coordinates: [number, number][] } }[];
      };
      const route = json.routes?.[0];
      if (json.code === 'Ok' && route) {
        return {
          distanceKm: round2(Math.max(0.1, route.distance / 1000)),
          durationMin: Math.max(1, Math.round(route.duration / 60)),
          polyline: route.geometry?.coordinates?.map(([lng, lat]) => [lat, lng] as [number, number]) ?? null,
          provider: 'mapbox',
        };
      }
    }
  } catch (err) {
    console.warn(`[geo] routing provider "${provider}" failed, using haversine fallback:`, err instanceof Error ? err.message : err);
  }
  return haversineRoute(origin, destination);
}

export async function findRegionForPoint(lat: number, lng: number) {
  const regions = await prisma.operatingRegion.findMany({ where: { isActive: true } });
  const matches = regions
    .map((region) => ({
      region,
      distanceKm: haversineKm({ lat, lng }, { lat: Number(region.centerLat), lng: Number(region.centerLng) }),
    }))
    .filter((r) => r.distanceKm <= r.region.radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm);
  return matches[0]?.region ?? null;
}

export async function assertServiceArea(lat: number, lng: number) {
  const region = await findRegionForPoint(lat, lng);
  if (!region) {
    throw unprocessable('This pickup location is outside our operating regions. Choose a pickup inside an active service area.');
  }
  return region;
}

export interface GeocodeResult {
  label: string;
  address: string;
  lat: number;
  lng: number;
  type?: string;
}

const geocodeHeaders = { 'User-Agent': 'NexaMove/1.0 (geocoding; support@nexamove.co.ke)', Accept: 'application/json' };

export async function geocodeSearch(query: string, near?: LatLng): Promise<GeocodeResult[]> {
  if (!env.GEOCODING_ENABLED) throw serviceUnavailable('Address search is not configured. Pick locations directly on the map.');
  const params = new URLSearchParams({ format: 'jsonv2', q: query, limit: '6', countrycodes: 'ke', addressdetails: '1' });
  if (near) {
    params.set('viewbox', `${near.lng - 1.2},${near.lat + 1.2},${near.lng + 1.2},${near.lat - 1.2}`);
    params.set('bounded', '0');
  }
  try {
    const res = await fetch(`${env.NOMINATIM_URL}/search?${params.toString()}`, {
      headers: geocodeHeaders,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = (await res.json()) as { display_name: string; name?: string; lat: string; lon: string; type?: string }[];
    return rows.map((r) => ({
      label: r.name || r.display_name.split(',')[0].trim(),
      address: r.display_name,
      lat: Number(r.lat),
      lng: Number(r.lon),
      type: r.type,
    }));
  } catch (err) {
    console.warn('[geo] geocode search failed', err instanceof Error ? err.message : err);
    throw serviceUnavailable('Address search provider is unavailable. Pick the location on the map instead.');
  }
}

export async function reverseGeocode(lat: number, lng: number): Promise<GeocodeResult | null> {
  if (!env.GEOCODING_ENABLED) return null;
  try {
    const res = await fetch(`${env.NOMINATIM_URL}/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`, {
      headers: geocodeHeaders,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const r = (await res.json()) as { display_name?: string; name?: string };
    if (!r.display_name) return null;
    return { label: r.name || r.display_name.split(',')[0].trim(), address: r.display_name, lat, lng };
  } catch {
    return null;
  }
}
