
import {
  keys, Modifiers, pad, Release,
} from '@labrute/core';
import { Brute, Prisma } from '@labrute/prisma';
import { EmbedBuilder, WebhookClient } from 'discord.js';
import type { Response } from 'express';
import { Logger } from '../logger/index.js';
import { createAlertLimiter } from './alertLimiter.js';
import { requestLabel } from './requestLabel.js';
import { getActiveSpan } from './trace.js';
import { translate } from './translate.js';

const NO_MENTIONS = { parse: [] };
const RELEASE_ROLE = '1086045548177530920';

const errorCategory = (error: Error) => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && /^P\d{4}$/.test(error.code)) {
    return `Database error ${error.code}`;
  }

  if (error instanceof Prisma.PrismaClientInitializationError) {
    return 'Database initialization error';
  }

  if (error instanceof Prisma.PrismaClientUnknownRequestError
    || error instanceof Prisma.PrismaClientRustPanicError) {
    return 'Database request error';
  }

  return 'Unexpected error';
};

const alertTitle = (res?: Response) => (res ? requestLabel(res.req) : 'Background operation');

const DEFAULT_TIMEOUT = 5000;
// Maximum accepted length for the embed title
const MAX_EMBED_TITLE_LENGTH = 256;
const MAX_EMBED_DESCRIPTION_LENGTH = 4096;

// Maximum accepted length for the main message content
export const MAX_CONTENT_LENGTH = 2000;
// Ellipsis character, used to indicate truncated content
const ELLIPSIS = '…';
const SEND_MESSAGE_PREFIX = '```\n';
const SEND_MESSAGE_SUFFIX = '\n```';
const SEND_MESSAGE_SUFFIX_TRUNCATED = `\n${ELLIPSIS}\n\`\`\``;

// Maximum length of a `sendMessage` input to avoid truncation
export const SEND_MESSAGE_SAFE_LENGTH = MAX_CONTENT_LENGTH
  - SEND_MESSAGE_PREFIX.length
  - SEND_MESSAGE_SUFFIX.length;

const formatCodeBlock = (message: string, limit: number) => {
  const escaped = message.replace(/`/g, '\\u0060');

  if (escaped.length + SEND_MESSAGE_PREFIX.length + SEND_MESSAGE_SUFFIX.length <= limit) {
    return SEND_MESSAGE_PREFIX + escaped + SEND_MESSAGE_SUFFIX;
  }

  const available = limit - SEND_MESSAGE_PREFIX.length - SEND_MESSAGE_SUFFIX_TRUNCATED.length;

  return SEND_MESSAGE_PREFIX + escaped.slice(0, available) + SEND_MESSAGE_SUFFIX_TRUNCATED;
};

/**
 * Format the provided string as an embed title.
 *
 * If the string is too long, it will be truncated to fit.
 */
function formatEmbedTitle(title: string) {
  if (title.length <= MAX_EMBED_TITLE_LENGTH) {
    return title;
  }

  const shortTitle = title.substring(0, MAX_EMBED_TITLE_LENGTH - ELLIPSIS.length);

  return shortTitle + ELLIPSIS;
}

export type DiscordClient = {
  sendError(error: Error, res?: Response): void;
  sendRankUpNotification(brute: Pick<Brute, 'name' | 'level' | 'ranking'>): void;
  sendAscendNotification(brute: Pick<Brute, 'name'>, ascensions: number): void;
  sendModifiersNotification(modifiers: Modifiers): void;
  sendRelease(release: Release): Promise<void>;
  sendMessage(message: string): Promise<void>;
  updateKnownIssues(issues: string[]): Promise<void>;
  logObject(obj: unknown, message?: string): Promise<void>;
}

const sampleConsoleError = createAlertLimiter(120, 40);

export const NOOP_DISCORD_CLIENT: DiscordClient = {
  sendError(error, res) {
    const title = alertTitle(res);
    const category = errorCategory(error);
    const release = sampleConsoleError(`${title}:${category}:${error.message.slice(0, 256)}`);

    if (release) {
      console.error(title, error);
      release();
    }
  },
  sendRankUpNotification(brute) {
    // eslint-disable-next-line no-console
    console.log(`Rank up: ${brute.name} is now ${brute.ranking} at level ${brute.level}`);
  },
  sendAscendNotification(brute, ascensions) {
    // eslint-disable-next-line no-console
    console.log(`Rank up: ${brute.name} has now ascended ${ascensions} times`);
  },
  sendModifiersNotification(modifiers) {
    // eslint-disable-next-line no-console
    console.log(`Modifiers: ${keys(modifiers).join(', ')}`);
  },
  sendRelease(release) {
    // eslint-disable-next-line no-console
    console.log(`Release: ${release.version}`);

    return Promise.resolve();
  },
  sendMessage(message) {
    // eslint-disable-next-line no-console
    console.log(message);

    return Promise.resolve();
  },
  updateKnownIssues() {
    return Promise.resolve();
  },
  logObject(obj, message) {
    // eslint-disable-next-line no-console
    console.log(message || 'Logged object:', JSON.stringify(obj, null, 2));

    return Promise.resolve();
  },

};

export type NetworkDiscordClientOptions = {
  notificationWebhookId?: string,
  notificationWebhookToken?: string,
  logWebhookId?: string,
  logWebhookToken?: string,
  rankUpWebhookId?: string,
  rankUpWebhookToken?: string,
  releaseWebhookId?: string,
  releaseWebhookToken?: string,
  knownIssuesWebhookId?: string,
  knownIssuesWebhookToken?: string,
  knownIssuesMessageId: string,
  timeout?: number
  logger: Logger,
  server: URL,
}

export class NetworkDiscordClient implements DiscordClient {
  readonly #logger: Logger;

  readonly #server: URL;

  /**
   * Client used to send tournament notifications
   */
  readonly #notificationClient?: WebhookClient;

  /**
   * Client used to send logs
   */
  readonly #logClient?: WebhookClient;

  /**
   * Client used to send rank up notifications
   */
  readonly #rankUpClient?: WebhookClient;

  /**
   * Client used to send release notifications
   */
  readonly #releaseClient?: WebhookClient;

  /**
   * Client used to manage known issues
   */
  readonly #knownIssuesClient?: WebhookClient;

  /**
   * Known issues message ID
   *
   */
  readonly #knownIssuesMessageId: string;

  /**
   * Create a new Discord client
   *
   * If the config is `null`, methods will be no-ops.
   */
  public constructor(options: NetworkDiscordClientOptions) {
    const clientOptions = {
      rest: {
        timeout: options.timeout ?? DEFAULT_TIMEOUT,
      },
    };

    if (options.notificationWebhookId && options.notificationWebhookToken) {
      this.#notificationClient = new WebhookClient(
        {
          id: options.notificationWebhookId,
          token: options.notificationWebhookToken,
        },
        clientOptions,
      );
    }

    if (options.logWebhookId && options.logWebhookToken) {
      this.#logClient = new WebhookClient(
        {
          id: options.logWebhookId,
          token: options.logWebhookToken,
        },
        clientOptions,
      );
    }

    if (options.rankUpWebhookId && options.rankUpWebhookToken) {
      this.#rankUpClient = new WebhookClient(
        {
          id: options.rankUpWebhookId,
          token: options.rankUpWebhookToken,
        },
        clientOptions,
      );
    }

    if (options.releaseWebhookId && options.releaseWebhookToken) {
      this.#releaseClient = new WebhookClient(
        {
          id: options.releaseWebhookId,
          token: options.releaseWebhookToken,
        },
        clientOptions,
      );
    }

    if (options.knownIssuesWebhookId && options.knownIssuesWebhookToken) {
      this.#knownIssuesClient = new WebhookClient(
        {
          id: options.knownIssuesWebhookId,
          token: options.knownIssuesWebhookToken,
        },
        clientOptions,
      );
    }

    this.#knownIssuesMessageId = options.knownIssuesMessageId;
    this.#logger = options.logger;
    this.#server = options.server;
  }

  readonly #sampleError = createAlertLimiter(12, 4);

  public async sendError(error: Error, res?: Response) {
    const title = alertTitle(res);
    const category = errorCategory(error);
    const release = this.#sampleError(`${title}:${category}:${error.message.slice(0, 256)}`);

    if (!release) {
      return;
    }

    if (!this.#logClient) {
      this.#logger.error({
        route: title,
        error,
      });
      release();

      return;
    }

    const traceId = getActiveSpan()?.spanContext().traceId;
    const details = error.stack || error.message || category;

    const embed = new EmbedBuilder()
      .setColor(0xff0000)
      .setTitle(title)
      .setDescription(formatCodeBlock(details, MAX_EMBED_DESCRIPTION_LENGTH))
      .setAuthor({
        name: 'LaBrute',
        iconURL: new URL('favicon.png', this.#server).href,
      })
      .setTimestamp();

    if (traceId && /^[a-f0-9]{32}$/.test(traceId)) {
      embed.addFields({
        name: 'Trace ID',
        value: traceId,
      });
    }

    try {
      await this.#logClient.send({
        embeds: [embed],
        allowedMentions: NO_MENTIONS,
      });
    } catch {
      this.#logger.error('Discord webhook delivery failed');
    } finally {
      release();
    }
  }

  public sendRankUpNotification(brute: Pick<Brute, 'name' | 'level' | 'ranking'>) {
    if (!this.#rankUpClient) {
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(0xebad70)
      .setTitle(formatEmbedTitle(`${brute.name} ranked up to ${translate(`rank.${brute.ranking}`)} at level ${brute.level}`))
      .setURL(`${this.#server}${brute.name}/cell`)
      .setAuthor({
        name: 'LaBrute',
        iconURL: `${this.#server}/favicon.png`,
        url: `${this.#server}${brute.name}/ranking/${brute.ranking}`,
      })
      .setThumbnail(`${this.#server}/images/rankings/lvl_${brute.ranking}.webp`)
      .setTimestamp();

    this.#rankUpClient.send({
      embeds: [embed],
      allowedMentions: NO_MENTIONS,
    }).catch(() => {
      this.#logger.error('Discord webhook delivery failed');
    });
  }

  public sendAscendNotification(brute: Pick<Brute, 'name' | 'ranking'>, ascensions: number) {
    if (!this.#rankUpClient) {
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(0xeb8770)
      .setTitle(formatEmbedTitle(ascensions === 1 ? `${brute.name} has ascended` : `${brute.name} has now ascended ${ascensions} times`))
      .setURL(`${this.#server}${brute.name}/cell`)
      .setAuthor({
        name: 'LaBrute',
        iconURL: `${this.#server}/favicon.png`,
        url: `${this.#server}${brute.name}/ranking/${brute.ranking}`,
      })
      .setThumbnail(`${this.#server}/images/ear.gif`)
      .setTimestamp();

    this.#rankUpClient.send({
      embeds: [embed],
      allowedMentions: NO_MENTIONS,
    }).catch(() => {
      this.#logger.error('Discord webhook delivery failed');
    });
  }

  public sendModifiersNotification(modifiers: Modifiers) {
    if (!this.#notificationClient) {
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(0xebad70)
      .setTitle(formatEmbedTitle('Today is special !'))
      .setURL(this.#server.toString())
      .setAuthor({
        name: 'LaBrute',
        iconURL: `${this.#server}/favicon.png`,
        url: this.#server.toString(),
      })
      .setDescription('Lucky (or unlucky) you! Today is a special day, the following modifiers will be active:')
      .setThumbnail(`${this.#server}/images/header/right/1${pad(Math.floor(Math.random() * (11 - 1 + 1) + 1), 2)}.png`)
      .addFields(
        keys(modifiers).map((modifier) => ({
          name: translate(`modifier.${modifier}`),
          value: translate(`modifier.${modifier}.desc`),
        })),
      )
      .setTimestamp();

    this.#notificationClient.send({
      embeds: [embed],
      allowedMentions: NO_MENTIONS,
    }).catch(() => {
      this.#logger.error('Discord webhook delivery failed');
    });
  }

  public async sendRelease(release: Release) {
    if (!this.#releaseClient) {
      return;
    }

    const content = `<@&${RELEASE_ROLE}>
:flag_gb: **MyBrute v${release.version}**
${release.features.length ? `**Features:**
${release.features.map((feature) => `- ${feature}`).join('\n')}
` : ''}
${release.fixes.length ? `**Fixes:**
${release.fixes.map((fix) => `- ${fix}`).join('\n')}
` : ''}`;

    // Split the content into multiple messages if it exceeds the maximum length
    // Only split on newlines
    const parts = content.split('\n');
    const messages = [];

    let currentMessage = '';

    for (const part of parts) {
      if (currentMessage.length + part.length > MAX_CONTENT_LENGTH) {
        messages.push(currentMessage);
        currentMessage = '';
      }

      currentMessage += `${part}\n`;
    }

    if (currentMessage) {
      messages.push(currentMessage);
    }

    for (let i = 0; i < messages.length; i++) {
      // Attachments are only sent with the last message
      const files = i === messages.length - 1
        ? release.attachments?.map((attachment) => ({
          attachment: `${this.#server}/images/releases/${attachment}`,
        }))
        : undefined;

      await this.#releaseClient.send({
        content: messages[i],
        files,
        allowedMentions: i === 0 ? {
          parse: [],
          roles: [RELEASE_ROLE],
        } : NO_MENTIONS,
      });
    }
  }

  public async sendMessage(message: string) {
    if (!this.#logClient) {
      return;
    }

    await this.#logClient.send({
      content: formatCodeBlock(message, MAX_CONTENT_LENGTH),
      allowedMentions: NO_MENTIONS,
    });
  }

  /**
   * Log a JS object (pretty-printed as JSON) to Discord
   */
  public async logObject(obj: unknown, message?: string) {
    if (!this.#logClient) {
      return;
    }

    const title = message ? `${message}\n` : '';

    await this.sendMessage(`${title}${JSON.stringify(obj, null, 2)}`);
  }

  public async updateKnownIssues(issues: string[]) {
    if (!this.#knownIssuesClient) {
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(0xff0000)
      .setTitle('Known Issues')
      .setDescription(issues.length ? issues.map((issue) => `• ${issue}`).join('\n') : 'No known issues')
      .setTimestamp();

    // Fetch the known issues message
    try {
      const message = await this.#knownIssuesClient.fetchMessage(this.#knownIssuesMessageId);

      // Update existing message
      await this.#knownIssuesClient.editMessage(message.id, {
        embeds: [embed],
        allowedMentions: NO_MENTIONS,
      });
    } catch (_error) {
      // No message exists, create new one
      await this.#knownIssuesClient.send({
        embeds: [embed],
        allowedMentions: NO_MENTIONS,
      });
    }
  }
}
