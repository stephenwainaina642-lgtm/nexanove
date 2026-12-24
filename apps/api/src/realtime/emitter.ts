import type { Server } from 'socket.io';

let io: Server | null = null;

export const setIO = (server: Server): void => {
  io = server;
};
export const getIO = (): Server | null => io;

export const emitToUser = (userId: string, event: string, payload: unknown): void => {
  io?.to(`user:${userId}`).emit(event, payload);
};
export const emitToBooking = (bookingId: string, event: string, payload: unknown): void => {
  io?.to(`booking:${bookingId}`).emit(event, payload);
};
export const emitToCompany = (companyId: string, event: string, payload: unknown): void => {
  io?.to(`company:${companyId}`).emit(event, payload);
};
export const emitToAdmins = (event: string, payload: unknown): void => {
  io?.to('admins').emit(event, payload);
};
