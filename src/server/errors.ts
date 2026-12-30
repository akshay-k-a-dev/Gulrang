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

  request.log.error({ err: error, requestId }, 'Unhandled API error');
  return reply.status(500).send({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred while processing the request.',
      requestId,
    },
  });
}
