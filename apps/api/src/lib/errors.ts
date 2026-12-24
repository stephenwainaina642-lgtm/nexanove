export class AppError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message = 'Bad request', details?: unknown) => new AppError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = 'You do not have permission to perform this action') => new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = 'Resource not found') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (message = 'Resource conflict', details?: unknown) => new AppError(409, 'CONFLICT', message, details);
export const unprocessable = (message = 'Validation failed', details?: unknown) => new AppError(422, 'UNPROCESSABLE_ENTITY', message, details);
export const tooMany = (message = 'Too many requests') => new AppError(429, 'TOO_MANY_REQUESTS', message);
export const serviceUnavailable = (message = 'Service temporarily unavailable') => new AppError(503, 'SERVICE_UNAVAILABLE', message);
export const notImplemented = (message = 'Not implemented') => new AppError(501, 'NOT_IMPLEMENTED', message);
