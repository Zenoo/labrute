import { STATUS_CODES } from 'node:http';
import {
  ExpectedError, ForbiddenError, InvalidAPIUseError, LimitError, MissingElementError, NotFoundError,
} from '@labrute/core';
import { Prisma } from '@labrute/prisma';
import type { ErrorRequestHandler, Response } from 'express';
import { DISCORD } from '../context.js';
import { BadRequestError, RecentSignInRequiredError } from './requestValidation.js';

export enum ErrorCodeStatus {
  UnexpectedServerError = 500,
  BadRequest = 400,
  Forbidden = 403,
  NotFound = 404,
  Conflict = 409,
  PreconditionRequired = 428,
  HeaderRangeNotSatisfiable = 416,
  NotImplemented = 501,
  WrongHeaderAccept = 406,
  AccessDenied = 401
}

const expectedStatuses = [
  [BadRequestError, ErrorCodeStatus.BadRequest],
  [RecentSignInRequiredError, ErrorCodeStatus.PreconditionRequired],
  [InvalidAPIUseError, ErrorCodeStatus.BadRequest],
  [ExpectedError, ErrorCodeStatus.UnexpectedServerError],
  [ForbiddenError, ErrorCodeStatus.Forbidden],
  [MissingElementError, ErrorCodeStatus.NotImplemented],
  [LimitError, ErrorCodeStatus.Conflict],
  [NotFoundError, ErrorCodeStatus.NotFound],
] as const;

const invalidDataCodes = new Set([
  'P2000', 'P2003', 'P2004', 'P2005', 'P2006', 'P2011', 'P2012', 'P2013',
  'P2014', 'P2016', 'P2019', 'P2020', 'P2023',
]);

const missingRecordCodes = new Set(['P2001', 'P2015', 'P2018', 'P2025']);

const databaseStatus = (error: unknown) => {
  if (error instanceof Prisma.PrismaClientValidationError) {
    return ErrorCodeStatus.BadRequest;
  }

  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return undefined;
  }

  if (error.code === 'P2010' && error.meta?.code === '22P02') {
    return ErrorCodeStatus.BadRequest;
  }

  if (invalidDataCodes.has(error.code)) {
    return ErrorCodeStatus.BadRequest;
  }

  if (missingRecordCodes.has(error.code)) {
    return ErrorCodeStatus.NotFound;
  }

  if (error.code === 'P2002' || error.code === 'P2034') {
    return ErrorCodeStatus.Conflict;
  }

  return undefined;
};

const respond = (res: Response, status: number, message?: string) => {
  if (res.headersSent || res.destroyed) {
    return;
  }

  res.type?.('text/plain');
  res.status(status).send(message || STATUS_CODES[status]);
};

export const sendError = (res: Response, error: unknown) => {
  if (error instanceof Error) {
    const expected = expectedStatuses.find(([ErrorType]) => error instanceof ErrorType);

    if (expected) {
      respond(res, expected[1], error.message);

      return;
    }
  }

  const status = databaseStatus(error);

  if (status !== undefined) {
    respond(res, status);

    return;
  }

  respond(res, ErrorCodeStatus.UnexpectedServerError);
  const failure = error instanceof Error ? error : new Error('Non-error exception');

  try {
    DISCORD().sendError(failure, res);
  } catch {
    console.error('Could not report API failure');
  }
};

// Express also dispatches parser and middleware errors outside controller catch blocks.
export const handleRequestError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(new Error('Internal Server Error'));

    return;
  }

  const status = error instanceof Error && 'status' in error ? error.status : undefined;

  if (error instanceof URIError) {
    respond(res, ErrorCodeStatus.BadRequest);
  } else if (typeof status === 'number' && status >= 400 && status < 500 && STATUS_CODES[status]) {
    respond(res, status);
  } else {
    sendError(res, error);
  }
};

export const sendWorkerError = (error: Error) => {
  if (!(error instanceof ExpectedError)) {
    try {
      DISCORD().sendError(error);
    } catch {
      console.error('Could not report worker failure');
    }
  }
};
