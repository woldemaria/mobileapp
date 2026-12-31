import {
  Catch,
  ExceptionFilter,
  HttpException,
  INestApplication,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';

/** Postgres SQLSTATE codes mapped to client-facing HTTP statuses. */
const PG_ERROR_STATUS: Record<string, { status: number; message: string }> = {
  // invalid_text_representation (e.g. malformed UUID) -> bad input, not a server fault
  '22P02': { status: 400, message: 'Invalid identifier or parameter format' },
  // numeric_value_out_of_range
  '22003': { status: 400, message: 'Numeric value out of range' },
  // unique_violation
  '23505': {
    status: 409,
    message: 'A record with these values already exists',
  },
  // foreign_key_violation
  '23503': {
    status: 409,
    message: 'Related record does not exist or is still in use',
  },
  // not_null_violation
  '23502': { status: 400, message: 'A required field is missing' },
  // check_violation
  '23514': { status: 400, message: 'A value violates a data constraint' },
};

function pgErrorInfo(
  exception: unknown,
): { code: string; status: number; message: string } | null {
  if (!exception || typeof exception !== 'object') return null;
  const e = exception as { code?: unknown; driverError?: { code?: unknown } };
  const code =
    typeof e.code === 'string'
      ? e.code
      : typeof e.driverError?.code === 'string'
        ? e.driverError.code
        : undefined;
  if (!code || !PG_ERROR_STATUS[code]) return null;
  return { code, ...PG_ERROR_STATUS[code] };
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpExceptionFilter');

  catch(
    exception: unknown,
    host: Parameters<ExceptionFilter['catch']>[1],
  ): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<{ method?: string; url?: string }>();

    const isHttp = exception instanceof HttpException;
    const exceptionResponse = isHttp ? exception.getResponse() : undefined;
    let status = isHttp ? exception.getStatus() : 500;

    let message: unknown =
      exception instanceof Error ? exception.message : 'Internal server error';

    if (!isHttp) {
      const pg = pgErrorInfo(exception);
      if (pg) {
        status = pg.status;
        message = pg.message;
      }
    }

    let error =
      status === 400
        ? 'Bad Request'
        : status === 401
          ? 'Unauthorized'
          : status === 403
            ? 'Forbidden'
            : status === 404
              ? 'Not Found'
              : status === 409
                ? 'Conflict'
                : status === 422
                  ? 'Unprocessable Entity'
                  : status === 429
                    ? 'Too Many Requests'
                    : status >= 500
                      ? 'Internal Server Error'
                      : 'Error';

    if (exceptionResponse && typeof exceptionResponse === 'object') {
      const response = exceptionResponse as Record<string, unknown>;
      if ('message' in response) message = response['message'];
      if ('error' in response) error = String(response['error']);
    }

    // Never leak internal server errors or database detail to clients, but
    // log them server-side so failures can be diagnosed.
    if (status >= 500) {
      const detail =
        exception instanceof Error
          ? `${exception.message}\n${exception.stack ?? ''}`
          : String(exception);
      this.logger.error(
        `${req?.method ?? '?'} ${req?.url ?? '?'} -> ${status}: ${detail}`,
      );
      message = 'Internal server error';
    }

    res.status(status).json({
      statusCode: status,
      message,
      detail: message,
      error,
    });
  }
}

export function registerExceptionFilter(app: INestApplication): void {
  app.useGlobalFilters(new HttpExceptionFilter());
}
