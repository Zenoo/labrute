import {
  ConfigsDecryptRequest,
  ConfigsDecryptResponse,
  ConfigsListResponse,
  ConfigsSetRequest,
  ConfigsSetResponse,
  ForbiddenError,
} from '@labrute/core';
import { PrismaClient } from '@labrute/prisma';
import type { Request, Response } from 'express';
import { GLOBAL } from '../context.js';
import { auth } from '../utils/auth.js';
import { sendError } from '../utils/sendError.js';
import { traced } from '../utils/trace.js';
import { loadConfig } from '../config.js';
import {
  configCipher, legacyConfigKey, validateConfigOverride,
} from '../configOverrides.js';
import { BadRequestError } from '../utils/requestValidation.js';

export const Configs = {
  list: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<ConfigsListResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      // Get configs
      const configs = await traced('configs.list.findConfigs', () => prisma.config.findMany({
        where: {
          key: {
            not: legacyConfigKey,
          },
        },
      }));

      res.status(200).send(configs);
    } catch (error) {
      sendError(res, error);
    }
  },
  set: (prisma: PrismaClient) => async (
    req: Request<never, unknown, ConfigsSetRequest>,
    res: Response<ConfigsSetResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      const { key, value } = req.body ?? {};

      if (key === legacyConfigKey) {
        throw new ForbiddenError('Configure CRYPTR_SECRET in the environment.');
      }

      if (!key || !value || !validateConfigOverride(key, value, process.env.NODE_ENV === 'production')) {
        throw new BadRequestError('Invalid setting or value.');
      }

      const encryptedValue = configCipher().encrypt(value);

      const config = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`LOCK TABLE "Config" IN SHARE ROW EXCLUSIVE MODE`;

        const saved = await traced('configs.set.upsertConfig', () => tx.config.upsert({
          where: { key },
          update: {
            value: encryptedValue,
            updatedAt: new Date(),
          },
          create: {
            key,
            value: encryptedValue,
          },
        }));

        // Re-init global context
        await loadConfig(tx);

        return saved;
      });

      await GLOBAL.init();

      res.status(200).send(config);
    } catch (error) {
      sendError(res, error);
    }
  },
  decrypt: (prisma: PrismaClient) => async (
    req: Request<never, unknown, ConfigsDecryptRequest>,
    res: Response<ConfigsDecryptResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      const { value } = req.body ?? {};

      if (typeof value !== 'string' || !value || value.length > 33_000) {
        throw new BadRequestError('Invalid encrypted config value.');
      }

      const cryptr = configCipher();
      let decrypted;

      try {
        decrypted = cryptr.decrypt(value);
      } catch {
        throw new BadRequestError('Invalid encrypted config value.');
      }

      res.set('Cache-Control', 'no-store');

      res.status(200).send({ decrypted });
    } catch (error) {
      sendError(res, error);
    }
  },
  delete: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { key: string }>,
    res: Response,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      const { key } = req.body ?? {};

      if (typeof key !== 'string' || !key || key.length > 255) {
        throw new BadRequestError('Invalid config key.');
      }

      if (key === legacyConfigKey) {
        throw new ForbiddenError('The server should have migrated the legacy encryption key on startup.');
      }

      if (key === 'FP_AES_SECRET'
        && process.env.NODE_ENV === 'production'
        && !validateConfigOverride(key, process.env.FP_AES_SECRET, true)) {
        throw new BadRequestError('Set a production FP_AES_SECRET in the environment before deleting this override.');
      }

      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`LOCK TABLE "Config" IN SHARE ROW EXCLUSIVE MODE`;
        await traced('configs.delete.deleteConfig', () => tx.config.delete({ where: { key } }));
        await loadConfig(tx);
      });

      await GLOBAL.init();

      res.status(200).send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
};
