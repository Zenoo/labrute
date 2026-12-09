import type {
  CreateMultipleAccountCaseRequest,
  MultipleAccountCaseDetailResponse, ReviewMultipleAccountCaseRequest,
  UserMultipleAccountsListResponse, ResolveAppealCodeResponse,
} from '@labrute/core';
import type { PrismaClient } from '@labrute/prisma';
import type { Request, Response } from 'express';
import { auth } from '../utils/auth.js';
import {
  createManualMultipleAccountCase, getMultipleAccountCase, listMultipleAccountCases,
  reviewMultipleAccountCase,
} from '../utils/multipleAccountCases.js';
import { sendError } from '../utils/sendError.js';
import { resolveAppealCode } from '../utils/resolveAppealCode.js';

export const MultipleAccountCases = {
  create: (prisma: PrismaClient) => async (
    req: Request<never, unknown, CreateMultipleAccountCaseRequest>, res: Response<{ id: string }>,
  ) => {
    try {
      const actor = await auth(prisma, req, { admin: true });

      res.status(201).send(await createManualMultipleAccountCase(prisma, actor, req.body));
    } catch (error) {
      sendError(res, error);
    }
  },
  resolveAppeal: (prisma: PrismaClient) => async (
    req: Request<{ code: string }>, res: Response<ResolveAppealCodeResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      res.send(await resolveAppealCode(prisma, req.params.code));
    } catch (error) {
      sendError(res, error);
    }
  },
  list: (prisma: PrismaClient) => async (
    req: Request, res: Response<UserMultipleAccountsListResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      res.send(await listMultipleAccountCases(
        prisma, req.query.status, req.query.cursor, req.query.userId, req.query.grid,
      ));
    } catch (error) {
      sendError(res, error);
    }
  },
  get: (prisma: PrismaClient) => async (
    req: Request<{ id: string }>, res: Response<MultipleAccountCaseDetailResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      res.send(await getMultipleAccountCase(
        prisma, req.params.id, req.query.offset, req.query.account,
      ));
    } catch (error) {
      sendError(res, error);
    }
  },
  review: (prisma: PrismaClient) => async (
    req: Request<{ id: string }, unknown, ReviewMultipleAccountCaseRequest>,
    res: Response<{ revision: number }>,
  ) => {
    try {
      const actor = await auth(prisma, req, { admin: true });

      res.send(await reviewMultipleAccountCase(prisma, req.params.id, actor.id, req.body));
    } catch (error) {
      sendError(res, error);
    }
  },
};
