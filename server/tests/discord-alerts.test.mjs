import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { WebhookClient } from 'discord.js';
import { DiscordLogHandler } from '../lib/logger/discord.js';
import { Logger } from '../lib/logger/index.js';
import { NetworkDiscordClient } from '../lib/utils/DiscordUtils.js';

const webhookId = '123456789012345678';
const token = 'unused-test-token';

const client = (overrides = {}) => new NetworkDiscordClient({
  logWebhookId: webhookId,
  logWebhookToken: token,
  knownIssuesMessageId: webhookId,
  logger: { error() {} },
  server: new URL('https://example.test/'),
  ...overrides,
});

const response = (path) => ({
  req: {
    route: { path },
    method: 'GET',
    url: '/actual-user-id?secret=private-query',
    params: { id: 'private-id' },
    body: { code: 'private-body' },
    headers: { authorization: 'private-token' },
  },
});

test('error alerts preserve diagnostics and deduplicate changing request details', async (t) => {
  const messages = [];

  t.mock.method(WebhookClient.prototype, 'send', async (message) => messages.push(message));
  const discord = client();

  for (let i = 0; i < 10; i++) {
    const res = response('/api/brute/:id');

    res.req.body.code += i;
    discord.sendError(new Error('Database operation failed'), res);
  }

  discord.sendError(new Error('Invalid server state'), response('/api/brute/:id'));

  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0].allowedMentions, { parse: [] });
  const embed = messages[0].embeds[0].toJSON();

  assert.equal(embed.title, 'GET /api/brute/:id');
  assert.match(embed.description, /Error: Database operation failed\n\s+at /);
  assert.match(messages[1].embeds[0].toJSON().description, /Error: Invalid server state/);
  assert.equal(embed.author.name, 'LaBrute');
  assert.equal(embed.author.icon_url, 'https://example.test/favicon.png');
  assert.doesNotMatch(JSON.stringify(embed), /private-(query|id|body|token)|actual-user-id/);
  await setImmediate();
});

test('Discord error embeds fit the description limit and escape stack code fences', async (t) => {
  const messages = [];

  t.mock.method(WebhookClient.prototype, 'send', async (message) => messages.push(message));
  const discord = client();
  const error = new Error('Failure');
  const fences = '```';

  error.stack = `Error: Failure ${fences} ${'x'.repeat(5000)}`;

  await discord.sendError(error);
  const { description } = messages[0].embeds[0].toJSON();

  assert.ok(description.length <= 4096);
  assert.match(description, /Failure \\u0060\\u0060\\u0060/);
  assert.ok(description.endsWith('\n```'));
});

test('the Discord-backed server logger delivers webhook diagnostics together', async (t) => {
  const messages = [];
  const eventId = '0f6a2c39-8f3e-4d43-9b8e-1b0b6c4f7a21';

  t.mock.method(WebhookClient.prototype, 'send', async (message) => messages.push(message));
  const logger = new Logger([new DiscordLogHandler(client())]);

  t.after(() => logger.close());
  logger.error({
    message: 'Eternaltwin event could not be applied',
    eventId,
    eventType: 'UserUpdated',
    error: new Error('Eternaltwin user lookup returned HTTP 500'),
  });
  await logger.flush();

  assert.equal(messages.length, 1);
  assert.ok(messages[0].content.includes(eventId));
  assert.match(messages[0].content, /UserUpdated/);
  assert.match(messages[0].content, /Error: Eternaltwin user lookup returned HTTP 500/);
  assert.deepEqual(messages[0].allowedMentions, { parse: [] });
});

test('error delivery is bounded while Discord is slow and across distinct routes', async (t) => {
  const reject = [];

  t.mock.method(WebhookClient.prototype, 'send', () => new Promise((_resolve, fail) => reject.push(fail)));
  const discord = client();

  for (let i = 0; i < 10; i++) {
    discord.sendError(new Error(), response(`/test/${i}`));
  }

  assert.equal(reject.length, 4);
  reject.forEach((fail) => fail(new Error('Unavailable')));
  await setImmediate();
  let sent = 0;

  WebhookClient.prototype.send.mock.mockImplementation(async () => {
    sent++;
  });

  for (let i = 11; i < 35; i++) {
    discord.sendError(new Error(), response(`/test/${i}`));
    await setImmediate();
  }

  assert.equal(sent, 8);
});

test('Discord logs escape code fences and webhook sends and edits disable parsing mentions', async (t) => {
  const messages = [];

  t.mock.method(WebhookClient.prototype, 'send', async (message) => messages.push(message));
  t.mock.method(WebhookClient.prototype, 'fetchMessage', async () => ({ id: webhookId }));
  t.mock.method(WebhookClient.prototype, 'editMessage', async (_id, message) => messages.push(message));

  const discord = client({
    notificationWebhookId: webhookId,
    notificationWebhookToken: token,
    rankUpWebhookId: webhookId,
    rankUpWebhookToken: token,
    knownIssuesWebhookId: webhookId,
    knownIssuesWebhookToken: token,
    releaseWebhookId: webhookId,
    releaseWebhookToken: token,
  });

  await discord.logObject({ display: '``` @everyone' });
  await discord.updateKnownIssues(['Known issue']);
  discord.sendModifiersNotification({});
  discord.sendRankUpNotification({
    name: 'Fighter',
    ranking: 1,
    level: 2,
  });
  discord.sendAscendNotification({
    name: 'Fighter',
    ranking: 1,
  }, 1);
  await discord.sendRelease({
    version: 'test',
    features: ['New arena'],
    fixes: ['Fixed portraits'],
  });

  assert.equal(messages.length, 6);
  assert.equal(messages[0].content.match(/```/g).length, 2);
  assert.match(messages[0].content, /\\u0060\\u0060\\u0060/);

  for (const message of messages) {
    assert.deepEqual(message.allowedMentions.parse, []);
  }

  assert.deepEqual(messages.at(-1).allowedMentions.roles, ['1086045548177530920']);
  assert.equal(messages.at(-1).content.trim(), [
    '<@&1086045548177530920>',
    ':flag_gb: **MyBrute vtest**',
    '**Features:**',
    '- New arena',
    '',
    '**Fixes:**',
    '- Fixed portraits',
  ].join('\n'));
});
