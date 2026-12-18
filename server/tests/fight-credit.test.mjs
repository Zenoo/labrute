import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after, before, test,
} from 'node:test';
import {
  EventFightsPerDay, FIGHTS_PER_DAY, getXPNeeded, LimitError,
} from '@labrute/core';
import i18next from 'i18next';
import { createSecurityDatabase } from './helpers/securityDatabase.mjs';
import { claimFightCredit } from '../lib/utils/fight/claimFightCredit.js';

const enabled = !!process.env.OBSERVATION_TEST_DATABASE_URL;
const today = new Date('2026-12-18T00:00:00.000Z');
const yesterday = new Date('2026-12-17T00:00:00.000Z');
let fixture;
let db;
let user;
let clan;

before(async () => {
  if (enabled) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: {} } },
    });
    fixture = await createSecurityDatabase();
    db = fixture.prisma;
    user = await db.user.create({
      data: {
        id: randomUUID(),
        name: 'Fight credit owner',
      },
    });
    clan = await db.clan.create({ data: { name: 'Fight credit clan' } });
  }
});
after(async () => fixture?.close());

const createBrute = (data) => db.brute.create({
  data: {
    name: randomUUID().slice(0, 12),
    gender: 'male',
    userId: user.id,
    clanId: clan.id,
    ...data,
  },
});

test('arena and boss claims compete for the same last daily credit', { skip: !enabled }, async () => {
  const brute = await createBrute({
    lastFight: today,
    fightsLeft: 1,
  });

  const options = {
    brute,
    skills: {},
    user,
  };

  const claims = await Promise.allSettled([
    claimFightCredit(db, {
      ...options,
      kind: 'arena',
    }, today),
    claimFightCredit(db, {
      ...options,
      kind: 'clanBoss',
      clanId: clan.id,
    }, today),
  ]);

  const spent = claims.filter((claim) => claim.status === 'fulfilled');
  const rejected = claims.filter((claim) => claim.status === 'rejected');

  assert.deepEqual(spent.map((claim) => claim.value), [0]);
  assert.equal(rejected.length, 1);
  assert.ok(rejected[0].reason instanceof LimitError);
  assert.equal(rejected[0].reason.message, 'noFightsLeft');
  assert.equal((await db.brute.findUniqueOrThrow({ where: { id: brute.id } })).fightsLeft, 0);
});

test('simultaneous first fights reset the UTC allowance once and both spend a credit', {
  skip: !enabled,
}, async () => {
  const brute = await createBrute({
    lastFight: yesterday,
    fightsLeft: 0,
    skills: ['regeneration'],
  });

  const options = {
    brute,
    skills: { regeneration: 1 },
    user,
  };

  const allowance = FIGHTS_PER_DAY + 2;

  const balances = await Promise.all([
    claimFightCredit(db, {
      ...options,
      kind: 'arena',
    }, today),
    claimFightCredit(db, {
      ...options,
      kind: 'clanBoss',
      clanId: clan.id,
    }, today),
  ]);

  const updated = await db.brute.findUniqueOrThrow({ where: { id: brute.id } });

  assert.deepEqual(balances.sort((a, b) => a - b), [allowance - 2, allowance - 1]);
  assert.equal(updated.fightsLeft, allowance - 2);
  assert.deepEqual(updated.lastFight, today);
});

test('an event brute with no last fight gets its event allowance', { skip: !enabled }, async () => {
  const event = await db.event.create({ data: { maxLevel: 20 } });

  const brute = await createBrute({
    lastFight: null,
    fightsLeft: 0,
    eventId: event.id,
  });

  const balance = await claimFightCredit(db, {
    brute,
    skills: {},
    user,
    kind: 'arena',
  }, today);

  assert.equal(balance, EventFightsPerDay - 1);
});

test('an arena claim rejects a snapshot that became eligible to level up', { skip: !enabled }, async () => {
  const brute = await createBrute({
    lastFight: today,
    fightsLeft: 2,
    xp: 0,
  });

  await db.brute.update({
    where: { id: brute.id },
    data: { xp: getXPNeeded(brute.level + 1) },
  });

  await assert.rejects(claimFightCredit(db, {
    brute,
    skills: {},
    user,
    kind: 'arena',
  }, today), { message: 'cantFightBeforeLevelingUp' });
  assert.equal((await db.brute.findUniqueOrThrow({ where: { id: brute.id } })).fightsLeft, 2);
});
