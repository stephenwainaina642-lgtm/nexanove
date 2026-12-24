import { NextFunction, Request, Response } from 'express';
import { AnyZodObject, ZodError, ZodTypeAny, z } from 'zod';
import { unprocessable } from '../lib/errors';

export const validate =
  (schemas: { body?: ZodTypeAny; params?: AnyZodObject; query?: ZodTypeAny }) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.params) req.params = schemas.params.parse(req.params) as typeof req.params;
      if (schemas.body) req.body = schemas.body.parse(req.body);
      if (schemas.query) (req as Request & { validatedQuery?: unknown }).validatedQuery = schemas.query.parse(req.query);
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        return next(unprocessable('Validation failed', err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))));
      }
      next(err);
    }
  };

export function parseQuery<T extends ZodTypeAny>(req: Request, schema: T): z.infer<T> {
  const cached = (req as Request & { validatedQuery?: unknown }).validatedQuery;
  if (cached !== undefined) return cached as z.infer<T>;
  const result = schema.safeParse(req.query);
  if (!result.success) {
    throw unprocessable(
      'Invalid query parameters',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}

export const idParam = z.object({ id: z.string().min(1).max(64) });
