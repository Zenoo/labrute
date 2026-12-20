import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after, before, mock, test,
} from 'node:test';
import i18next from 'i18next';
import { createSecurityDatabase } from './helpers/securityDatabase.mjs';

mock.module('../lib/context.js', {
  namedExports: {
    GLOBAL: {},
    LOGGER: {},
    DISCORD: () => ({ sendError() {} }),
  },
});
mock.module('../lib/utils/auth.js', {
  namedExports: { auth: async (_db, { user }) => user },
});

const { Clans } = await import('../lib/controllers/Clans.js');
const skip = !process.env.OBSERVATION_TEST_DATABASE_URL;
let fixture;
let db;

const user = {
  id: randomUUID(),
  lang: 'en',
};

before(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: {} } },
  });

  if (!skip) {
    fixture = await createSecurityDatabase();
    db = fixture.prisma;
    await db.user.create({
      data: {
        id: user.id,
        name: 'Forum user',
      },
    });
  }
});
after(async () => fixture?.close());

const invoke = async (handler, params, body) => {
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;

      return this;
    },
    send(value) {
      this.body = value;
    },
  };

  await handler({
    user,
    params,
    body,
  }, res);

  return res;
};

test('forum writes reject invalid titles, bodies, and identifiers before querying the forum', async () => {
  const id = randomUUID();
  const threadId = randomUUID();

  const params = {
    id,
    threadId,
    brute: 'Master',
  };

  for (const title of [true, '', '  ', 'a'.repeat(256), '😀'.repeat(256)]) {
    const result = await invoke(Clans.createThread({}), params, {
      title,
      content: '<p>Hello</p>',
    });

    assert.equal(result.statusCode, 400);
  }

  for (const content of [[], '', ' '.repeat(20), 'é'.repeat(16_385), '<p>'.repeat(6_000)]) {
    const result = await invoke(Clans.createPost({}), {
      id: threadId,
      brute: params.brute,
    }, { content });

    assert.equal(result.statusCode, 400);
  }

  const edit = await invoke(Clans.updateThread({}), params, {
    title: 'Title',
    content: '<p>Hello</p>',
    postId: 'invalid',
  });

  assert.equal(edit.statusCode, 400);

  for (const action of ['getThread', 'lockThread', 'pinThread', 'unpinThread']) {
    assert.equal((await invoke(Clans[action]({}), {
      ...params,
      threadId: 'invalid',
    })).statusCode, 400);
  }
});

const openThread = async () => {
  const clan = await db.clan.create({ data: { name: randomUUID() } });

  const brute = await db.brute.create({
    data: {
      name: randomUUID().slice(0, 12),
      gender: 'male',
      clanId: clan.id,
      userId: user.id,
    },
  });

  await db.clan.update({
    where: { id: clan.id },
    data: { masterId: brute.id },
  });

  const title = '😀'.repeat(255);

  const created = await invoke(Clans.createThread(db), {
    id: clan.id,
    brute: brute.name,
  }, {
    title,
    content: '<p style="color: red">Original</p>',
  });

  assert.equal(created.statusCode, 200);

  return {
    title,
    threadId: created.body.id,
    editParams: {
      id: clan.id,
      threadId: created.body.id,
      brute: brute.name,
    },
    replyParams: {
      id: created.body.id,
      brute: brute.name,
    },
  };
};

test('edits roll back when the post is missing, and moderation blocks further writes', { skip }, async () => {
  const {
    title, threadId, editParams, replyParams,
  } = await openThread();

  const edit = {
    title: 'Updated',
    content: '<p>Updated</p>',
    postId: randomUUID(),
  };

  const where = { id: threadId };

  assert.equal((await invoke(Clans.updateThread(db), editParams, edit)).statusCode, 404);
  assert.equal((await db.clanThread.findUniqueOrThrow({ where })).title, title);

  const first = await db.clanPost.findFirstOrThrow({ where: { threadId } });

  assert.equal(first.message, '<p>Original</p>');
  edit.postId = first.id;

  assert.equal((await invoke(Clans.updateThread(db), editParams, edit)).statusCode, 200);
  assert.equal((await invoke(Clans.createPost(db), replyParams, { content: '<p>Reply</p>' })).statusCode, 200);
  assert.equal((await invoke(Clans.lockThread(db), editParams)).statusCode, 200);
  assert.equal((await invoke(Clans.createPost(db), replyParams, { content: '<p>Another</p>' })).statusCode, 403);
  assert.equal((await invoke(Clans.updateThread(db), editParams, {
    ...edit,
    title: 'Locked edit',
  })).statusCode, 403);

  const saved = await db.clanThread.findUniqueOrThrow({
    where,
    include: { posts: true },
  });

  assert.equal(saved.title, 'Updated');
  assert.equal(saved.postCount, 2);
  assert.equal(saved.posts.length, 2);
  assert.equal(saved.posts.find(({ id }) => id === first.id).message, '<p>Updated</p>');

  assert.equal((await invoke(Clans.deleteThread(db), editParams)).statusCode, 200);
  assert.equal(await db.clanPost.count({ where: { threadId } }), 0);
});

test('a concurrent reply observes a moderation lock that commits first', {
  skip,
  timeout: 8_000,
}, async () => {
  const { threadId, replyParams } = await openThread();
  const replyStarted = Promise.withResolvers();

  const replying = db.$extends({
    query: {
      $queryRaw({ args, query }) {
        replyStarted.resolve();

        return query(args);
      },
    },
  });

  const where = { id: threadId };
  let reply;

  await db.$transaction(async (tx) => {
    await tx.clanThread.update({
      where,
      data: { locked: true },
    });
    reply = invoke(Clans.createPost(replying), replyParams, { content: '<p>Late reply</p>' });
    await replyStarted.promise;
  });

  assert.equal((await reply).statusCode, 403);
  assert.equal((await db.clanThread.findUniqueOrThrow({ where })).postCount, 1);
  assert.equal(await db.clanPost.count({ where: { threadId } }), 1);
});
