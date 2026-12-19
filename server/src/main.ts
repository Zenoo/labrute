import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { ExpressInstrumentation, ExpressLayerType } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import {
  AlwaysOnSampler, BatchSpanProcessor, SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-node';
import { SEMRESATTRS_SERVICE_NAME, SEMRESATTRS_DEPLOYMENT_ENVIRONMENT } from '@opentelemetry/semantic-conventions';
import { PrismaInstrumentation } from '@prisma/instrumentation';
import { Buffer } from 'buffer';
import dayjs from 'dayjs';
import isSameOrBefore from 'dayjs/plugin/isSameOrBefore.js';
import utc from 'dayjs/plugin/utc.js';
import urlJoin from 'url-join';
import { TelemetryConfig, loadTelemetryConfig } from './config.js';

// Load dayjs plugins
dayjs.extend(utc);
dayjs.extend(isSameOrBefore);

function getAuthorizationHeader(clientId: string, clientSecret: string): string {
  const credentials: string = `${clientId}:${clientSecret}`;
  const token: string = Buffer.from(credentials).toString('base64');

  return `Basic ${token}`;
}

function initOpentelemetry(config: TelemetryConfig): NodeSDK {
  const exporter = new OTLPTraceExporter({
    url: urlJoin(config.eternaltwin.url, 'v1/traces'),
    headers: {
      authorization: getAuthorizationHeader(
        config.eternaltwin.clientRef,
        config.eternaltwin.secret,
      ),
    },
  });

  const otelSdk = new NodeSDK({
    resource: resourceFromAttributes({
      [SEMRESATTRS_SERVICE_NAME]: config.eternaltwin.app,
      [SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: config.eternaltwin.channel,
    }),
    // Older SDKs only exported metrics when OTEL_METRICS_EXPORTER was set.
    // Keep that default while letting the SDK handle any existing exporter setting.
    metricReaders: process.env.OTEL_METRICS_EXPORTER?.trim() ? undefined : [],
    spanProcessors: [
      config.isProduction ? new BatchSpanProcessor(exporter) : new SimpleSpanProcessor(exporter),
    ],
    sampler: new AlwaysOnSampler(),
    instrumentations: [
      // Express instrumentation expects HTTP layer to be instrumented
      new HttpInstrumentation(),
      new ExpressInstrumentation({
        ignoreLayersType: [
          ExpressLayerType.MIDDLEWARE,
          ExpressLayerType.REQUEST_HANDLER,
          ExpressLayerType.ROUTER,
        ],
      }),
      new PrismaInstrumentation(),
    ],
  });

  return otelSdk;
}

async function main() {
  // Full configuration requires the database and is validated later by ServerContext.init().
  const config = loadTelemetryConfig();
  const otelSdk = initOpentelemetry(config);

  otelSdk.start();
  const server = await import('./server.js');

  await server.mainWrapper();
}

await main();
