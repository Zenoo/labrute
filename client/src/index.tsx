import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import relativeTime from 'dayjs/plugin/relativeTime';
// Use Pixi's CSP-compatible shader and uniform implementations.
import 'pixi.js/unsafe-eval';
import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import _ReactGA from 'react-ga4';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import { Loader } from './components/Loader';
import { LanguageProvider } from './hooks/useLanguage';
import './i18n';
import './index.css';
import * as serviceWorker from './serviceWorker';
import { HOST } from './utils/host';
import { importModule } from './utils/import';

const ReactGA = importModule(_ReactGA);

const container = document.getElementById('root');

if (!container) {
  throw new Error('No root element found');
}

// Enable plugins for dayjs
dayjs.extend(utc);
dayjs.extend(relativeTime);

export const analyticsMeasurementIds: Partial<Record<string, string>> = {
  brute: 'G-QKXVBHQVPD',
  labrute: 'G-2B923MBHKJ',
  mybrute: 'G-Y2146LK2E3',
  elbruto: 'G-NWPDW7N12P',
  meinbrutalo: 'G-8J6H1KJ4WV',
};

const analyticsMeasurementId = analyticsMeasurementIds[HOST];

if (analyticsMeasurementId) {
  ReactGA.initialize(analyticsMeasurementId);
}

const root = createRoot(container);

root.render(
  <Suspense fallback={<Loader />}>
    <LanguageProvider>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </LanguageProvider>
  </Suspense>,
);

serviceWorker.unregister();
