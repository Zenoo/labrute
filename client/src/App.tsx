import {
  CssBaseline, StyledEngineProvider,
} from '@mui/material';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import React, { Suspense } from 'react';
import { HelmetProvider } from '@dr.pogodin/react-helmet';
import { useRoutes } from 'react-router';
import { Loader } from './components/Loader';
import { RouteSEO } from './components/RouteSEO';
import { AlertProvider } from './hooks/useAlert';
import { useAnalytics } from './hooks/useAnalytics';
import { AuthProvider } from './hooks/useAuth';
import { BruteProvider } from './hooks/useBrute';
import { ConfirmProvider } from './hooks/useConfirm';
import { CsrfProvider } from './hooks/useCsrf';
import { RendererProvider } from './hooks/useRenderer';
import { routes } from './routes';
import { GameThemeProvider } from './theme/GameThemeProvider';
import { FingerprintProvider } from './hooks/useFingerprint';
import { ServerProvider } from './hooks/useServer';

export const App = () => {
  useAnalytics();
  const routing = useRoutes(routes);

  return (
    <LocalizationProvider dateAdapter={AdapterDayjs}>
      <HelmetProvider>
        <CssBaseline />
        <CsrfProvider>
          <FingerprintProvider>
            <ServerProvider>
              <AlertProvider>
                <AuthProvider>
                  <BruteProvider>
                    <RendererProvider>
                      <StyledEngineProvider injectFirst>
                        <GameThemeProvider>
                          <ConfirmProvider>
                            <Suspense fallback={<Loader />}>
                              <RouteSEO />
                              {routing}
                            </Suspense>
                          </ConfirmProvider>
                        </GameThemeProvider>
                      </StyledEngineProvider>
                    </RendererProvider>
                  </BruteProvider>
                </AuthProvider>
              </AlertProvider>
            </ServerProvider>
          </FingerprintProvider>
        </CsrfProvider>
      </HelmetProvider>
    </LocalizationProvider>
  );
};
