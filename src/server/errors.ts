import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export interface ErrorDetail {
  field: string;
  message: string;
}

export class AppError extends Error {
  statusCode: number;
  code: string;
  details?: ErrorDetail[];

  constructor(statusCode: number, code: string, message: string, details?: ErrorDetail[]) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function sendError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
) {
  const requestId = String(request.id);

  if (error instanceof AppError) {
    return reply.status(error.statusCode).send({
      error: {
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
        requestId,
      },
    });
  }

  if (error instanceof ZodError) {
    const details = error.issues.map((issue) => ({
      field: issue.path.join('.') || 'body',
      message: issue.message,
    }));
    return reply.status(400).send({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'The request contains invalid fields.',
        details,
        requestId,
      },
    });
  }

  // Handle unique/check constraint errors without leaking SQL internals
  const pgCode = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
  if (pgCode === '23505') {
    return reply.status(409).send({
      error: {
        code: 'CONFLICT',
        message: 'A record with the same unique identifier already exists.',
        requestId,
      },
    });
  }
  if (pgCode === '23503') {
    return reply.status(422).send({
      error: {
        code: 'REFERENCE_ERROR',
        message: 'Referenced record does not exist or cannot be removed while in use.',
        requestId,
      },
    });
  }

  // Handle Fastify / plugin HTTP errors (e.g. 429 rate-limit, 400 malformed JSON, 413 body limit)
  const fastifyStatus =
    typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    typeof (error as { statusCode: unknown }).statusCode === 'number'
      ? (error as { statusCode: number }).statusCode
      : null;

  if (fastifyStatus !== null && fastifyStatus >= 400 && fastifyStatus < 500) {
    const rawCode =
      typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : undefined;
    const code =
      fastifyStatus === 429
        ? 'RATE_LIMITED'
        : rawCode || 'BAD_REQUEST';
    const message =
      error instanceof Error && error.message
        ? error.message
        : 'The request could not be processed.';
    return reply.status(fastifyStatus).send({
      error: {
        code,
        message,
        requestId,
      },
    });
  }

  request.log.error({ err: error, requestId }, 'Unhandled API error');
  return reply.status(500).send({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred while processing the request.',
      requestId,
    },
  });
}
