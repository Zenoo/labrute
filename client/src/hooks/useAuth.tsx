import {
  CalculatedBrute, getCalculatedBrute, Modifiers,
  refreshChaosSeeds, UserWithBrutesBodyColor, Version,
} from '@labrute/core';
import { Event } from '@labrute/prisma';
import React, {
  useCallback, useContext, useEffect, useMemo, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useAlert } from './useAlert';
import { useLanguage } from './useLanguage';
import { useFingerprint } from './useFingerprint';
import { setFingerprint } from '../utils/fingerprint';
import { useServer } from './useServer';
import { isError } from '../utils/catchError';

export type LoggedInUser = Omit<UserWithBrutesBodyColor, 'brutes'> & {
  brutes: CalculatedBrute[];
};

type AuthContextInterface = {
  user: LoggedInUser | null,
  modifiers: Modifiers,
  currentEvent: Event | null,
  authing: boolean,
  setAuthing: (authing: boolean) => void,
  setModifiers: (modifiers: Modifiers) => void,
  setCurrentEvent: (event: Event | null) => void,
  signin: () => Promise<void>,
  signout: (options?: { sessionCleared?: boolean }) => Promise<void>,
  updateData: (data: React.SetStateAction<LoggedInUser | null>) => void,
};

const AuthContext = React.createContext<AuthContextInterface>({
  user: null,
  modifiers: {},
  currentEvent: null,
  authing: false,
  setAuthing: () => {
    console.error('AuthContext.setAuthing() not implemented');
  },
  setModifiers: () => {
    console.error('AuthContext.setModifiers() not implemented');
  },
  setCurrentEvent: () => {
    console.error('AuthContext.setCurrentEvent() not implemented');
  },
  signin: async () => {
    console.error('AuthContext.signin() not implemented');
  },
  signout: async () => {
    console.error('AuthContext.signout() not implemented');
  },
  updateData: () => {
    console.error('AuthContext.updateData() not implemented');
  },
});

export function useAuth(): AuthContextInterface {
  return useContext(AuthContext);
}

type AuthProviderProps = {
  children: React.ReactNode;
};

export const AuthProvider = ({ children }: AuthProviderProps) => {
  const [modifiers, setModifiers] = useState<Modifiers>({});
  const [currentEvent, setCurrentEvent] = useState<Event | null>(null);
  const [user, setUser] = useState<LoggedInUser | null>(null);
  const [authing, setAuthing] = useState(false);
  const { setLanguage } = useLanguage();
  const Alert = useAlert();
  const { t } = useTranslation();
  const fingerprint = useFingerprint();
  const Server = useServer();

  // Store fingerprint to be used in the fetch request
  useEffect(() => {
    if (!fingerprint.id) {
      return;
    }

    setFingerprint(fingerprint.id);
  }, [fingerprint.id]);

  const signout = useCallback(async ({ sessionCleared = false } = {}) => {
    if (!sessionCleared) {
      await Server.User.disconnect();
    }

    setUser(null);
  }, [Server.User]);

  const signin = useCallback(async () => {
    if (authing || user) {
      return;
    }

    // Prevent OAuth loop
    const url = new URL(window.location.href);

    if (url.pathname === '/oauth/callback') {
      return;
    }

    if (!fingerprint.data || !fingerprint.id || !fingerprint.eventId) {
      if (isError(fingerprint.error, 403)) {
        Alert.open('error', t('fingerprintError'));

        await signout().catch(() => undefined);
      }

      return;
    }

    setAuthing(true);

    try {
      const response = await Server.User.authenticate({
        eventId: fingerprint.eventId,
      });

      setModifiers(response.modifiers);
      refreshChaosSeeds(response.modifiers);
      setCurrentEvent(response.currentEvent);

      // Compare version
      if (response.version !== Version) {
        Alert.open('warning', t('outdatedVersion'));
      }

      if (!response.user) {
        await signout({ sessionCleared: true });

        return;
      }

      const loggedInUser: LoggedInUser = {
        ...response.user,
        brutes: response.user.brutes.map((brute) => getCalculatedBrute(brute, response.modifiers)),
      };

      setUser(loggedInUser);

      // Update language
      setLanguage(response.user.lang);
    } catch {
      await signout().catch(() => undefined);
    } finally {
      setAuthing(false);
    }
  }, [Alert, Server.User, authing, fingerprint, setLanguage, signout, t, user]);

  const updateData = useCallback((data: React.SetStateAction<LoggedInUser | null>) => {
    setUser(data);
  }, []);

  const methods = useMemo(() => ({
    user,
    modifiers,
    currentEvent,
    authing,
    setAuthing,
    setModifiers,
    setCurrentEvent,
    signin,
    signout,
    updateData,
  }), [authing, currentEvent, modifiers, signin, signout, updateData, user]);

  return (
    <AuthContext.Provider value={methods}>
      {children}
    </AuthContext.Provider>
  );
};
