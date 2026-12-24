import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { connectSocket, getSocket } from '@/lib/socket';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/stores/toast';

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    const previous = document.title;
    document.title = `${title} · NexaMove`;
    return () => {
      document.title = previous;
    };
  }, [title]);
}

export function useDebounced<T>(value: T, delayMs = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

export interface GeoPosition {
  lat: number;
  lng: number;
  accuracy?: number;
}

export function getCurrentPosition(options?: PositionOptions): Promise<GeoPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Location is not supported on this device or browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      (err) => {
        const message =
          err.code === err.PERMISSION_DENIED
            ? 'Location permission was denied. Allow location access or enter the address manually.'
            : err.code === err.POSITION_UNAVAILABLE
              ? 'Your location is currently unavailable. Enter the address manually.'
              : 'Timed out while finding your location. Try again.';
        reject(new Error(message));
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 15_000, ...options },
    );
  });
}

/** Opens and authenticates the shared realtime connection, and refreshes live queries on server events. */
export function useLiveEvents(): void {
  const token = useAuthStore((s) => s.tokens?.accessToken ?? null);
  const queryClient = useQueryClient();
  const refreshTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!token) return;
    const socket = connectSocket(token);
    const scheduleRefresh = () => {
      if (refreshTimer.current) return;
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = null;
        void queryClient.invalidateQueries();
      }, 400);
    };
    const onAny = (event: string, payload: unknown) => {
      if (event === 'notification:new') {
        const n = payload as { title?: string; body?: string } | undefined;
        if (n?.title) toast.info(n.title, n.body);
        void queryClient.invalidateQueries({ queryKey: ['notifications'] });
        return;
      }
      if (event.includes('location') || event.includes('ack')) return;
      scheduleRefresh();
    };
    socket.onAny(onAny);
    const onConnect = () => {
      // Re-sync everything after a reconnect (offers may have expired or trips updated).
      scheduleRefresh();
    };
    socket.on('connect', onConnect);
    return () => {
      socket.offAny(onAny);
      socket.off('connect', onConnect);
      if (refreshTimer.current) {
        window.clearTimeout(refreshTimer.current);
        refreshTimer.current = null;
      }
    };
  }, [token, queryClient]);
}

/** Subscribes to live GPS broadcasts for a booking room while the screen is mounted. */
export function useBookingLocation(bookingId: string | undefined, onLocation: (loc: { lat: number; lng: number; recordedAt: string; status?: string }) => void): void {
  const token = useAuthStore((s) => s.tokens?.accessToken ?? null);
  const callback = useRef(onLocation);
  callback.current = onLocation;

  useEffect(() => {
    if (!bookingId || !token) return;
    const socket = connectSocket(token);
    const subscribe = () => socket.emit('booking:subscribe', { bookingId });
    const handler = (payload: { lat?: number; lng?: number; recordedAt?: string; status?: string; bookingId?: string }) => {
      if (!payload || typeof payload.lat !== 'number' || typeof payload.lng !== 'number') return;
      if (payload.bookingId && payload.bookingId !== bookingId) return;
      callback.current({ lat: payload.lat, lng: payload.lng, recordedAt: payload.recordedAt ?? new Date().toISOString(), status: payload.status });
    };
    socket.on('connect', subscribe);
    socket.on('booking:location', handler);
    if (socket.connected) subscribe();
    return () => {
      socket.off('connect', subscribe);
      socket.off('booking:location', handler);
      socket.emit('booking:unsubscribe', { bookingId });
    };
  }, [bookingId, token]);
}

export { getSocket };
