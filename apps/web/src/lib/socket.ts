import { io, type Socket } from 'socket.io-client';

const SOCKET_URL = ((import.meta.env.VITE_SOCKET_URL as string | undefined) ?? '').replace(/\/+$/, '');

let socket: Socket | null = null;
let currentToken: string | null = null;

/**
 * Returns the shared Socket.IO connection authenticated with the current access token.
 * The server re-validates the token and joins the user to their personal, driver,
 * company and (for admins) admin rooms.
 */
export function connectSocket(token: string): Socket {
  if (!socket) {
    socket = io(SOCKET_URL || window.location.origin, {
      path: '/socket.io',
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10_000,
      autoConnect: true,
    });
    currentToken = token;
  } else if (currentToken !== token) {
    currentToken = token;
    socket.auth = { token };
    if (!socket.connected) socket.connect();
  }
  return socket;
}

export function getSocket(): Socket | null {
  return socket;
}

export function disconnectSocket(): void {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
    currentToken = null;
  }
}

/** Joins a booking room; the server re-checks booking access before confirming. */
export function subscribeBooking(socket: Socket, bookingId: string): void {
  socket.emit('booking:subscribe', { bookingId });
}

export function unsubscribeBooking(socket: Socket, bookingId: string): void {
  socket.emit('booking:unsubscribe', { bookingId });
}

export function subscribeCompany(socket: Socket, companyId: string): void {
  socket.emit('company:subscribe', { companyId });
}
