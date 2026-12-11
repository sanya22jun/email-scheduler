import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import type { ApiErrorBody } from '@app/shared';
import { AppError, notFound } from '../../lib/errors.js';

/** body-parser errors carry `type` and `status`. */
interface HttpParserError {
  type: string;
  status: number;
}
const isParserError = (err: unknown): err is HttpParserError =>
  typeof err === 'object' &&
  err !== null &&
  typeof (err as HttpParserError).type === 'string' &&
  typeof (err as HttpParserError).status === 'number';

function toResponse(err: unknown): { status: number; body: ApiErrorBody } {
  if (err instanceof ZodError) {
    return {
      status: 400,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      },
    };
  }
  if (err instanceof AppError) {
    const error: ApiErrorBody['error'] = { code: err.code, message: err.message };
    if (err.details !== undefined) error.details = err.details;
    return { status: err.status, body: { error } };
  }
  if (isParserError(err)) {
    if (err.type === 'entity.parse.failed') {
      return {
        status: 400,
        body: { error: { code: 'INVALID_JSON', message: 'Malformed JSON body' } },
      };
    }
    if (err.type === 'entity.too.large') {
      return {
        status: 413,
        body: { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } },
      };
    }
  }
  return { status: 500, body: { error: { code: 'INTERNAL', message: 'Internal server error' } } };
}

/** Every error leaves the API in one shape: `{ error: { code, message, details? } }`. */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, next) => {
    if (res.headersSent) return next(err);
    const { status, body } = toResponse(err);
    const log = req.log ?? logger;
    if (status >= 500) log.error({ err }, 'request failed');
    else log.debug({ code: body.error.code, status }, 'request rejected');
    res.status(status).json(body);
  };
}

/** Unmatched routes become a NOT_FOUND error in the standard shape. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(notFound(`No route for ${req.method} ${req.path}`));
};
