import {
  getCalculatedBrute, getRandomBody, getRandomColors,
  isNameValid, refreshChaosSeeds,
  Version,
} from '@labrute/core';
import { EventStatus, Gender } from '@labrute/prisma';
import {
  EmojiEvents, EmojiEventsOutlined, Lock, LockOpen,
} from '@mui/icons-material';
import {
  Box, IconButton, Link, Tooltip, useMediaQuery, useTheme,
} from '@mui/material';
import React, {
  useCallback, useEffect, useMemo, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { BoxBg } from '../components/BoxBg';
import { BruteRender } from '../components/Brute/Body/BruteRender';
import { EmptyBrute } from '../components/Brute/Body/EmptyBrute';
import { FantasyButton } from '../components/FantasyButton';
import { Page } from '../components/Page';
import { StyledButton } from '../components/StyledButton';
import { StyledInput } from '../components/StyledInput';
import { Text } from '../components/Text';
import { useAlert } from '../hooks/useAlert';
import { LoggedInUser, useAuth } from '../hooks/useAuth';
import { useLanguage } from '../hooks/useLanguage';
import { getRandomAd } from '../utils/ads';
import { Fetch } from '../utils/Fetch';
import { HomeMobileView } from './mobile/HomeMobileView';
import { useServer } from '../hooks/useServer';
import { useFingerprint } from '../hooks/useFingerprint';
import { catchError } from '../utils/catchError';

/**
 * HomeView component
 */
export const HomeView = () => {
  const { t } = useTranslation(['home', 'event']);
  const smallScreen = useMediaQuery('(max-width: 935px)');
  const Alert = useAlert();

  const {
    authing,
    currentEvent,
    modifiers,
    setAuthing,
    setModifiers,
    setCurrentEvent,
    updateData,
    user,
  } = useAuth();

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const eventId = searchParams.get('event');
  const { language, setLanguage } = useLanguage();
  const { palette: { mode } } = useTheme();
  const Server = useServer();
  const fingerprint = useFingerprint();

  // On login error
  useEffect(() => {
    const url = new URL(window.location.href);
    const error = url.searchParams.get('error');

    if (error) {
      Alert.open('error', t('loginError'));
    }
  }, [Alert, t]);

  // On login success
  useEffect(() => {
    const cleanUrl = new URL(window.location.href);

    if (cleanUrl.pathname !== '/oauth/callback') {
      return;
    }

    const code = cleanUrl.searchParams.get('code');
    const state = cleanUrl.searchParams.get('state');

    if (!code) {
      return;
    }

    cleanUrl.searchParams.delete('code');
    cleanUrl.searchParams.delete('state');

    if (!state) {
      Alert.open('error', t('loginError'));
      navigate({
        pathname: '/',
        search: cleanUrl.search,
      }, { replace: true });

      return;
    }

    if (authing || user || !fingerprint.eventId) {
      return;
    }

    const cleanUrlSearch = cleanUrl.search;

    // Keep callback credentials out of the address bar once the exchange starts.
    window.history.replaceState(window.history.state, '', cleanUrl);
    setAuthing(true);
    Server.OAuth.token({
      code,
      state,
      eventId: fingerprint.eventId,
    }).then((response) => {
      setModifiers(response.modifiers);
      refreshChaosSeeds(response.modifiers);
      setCurrentEvent(response.currentEvent);

      // Compare version
      if (response.version !== Version) {
        Alert.open('warning', t('outdatedVersion'));
      }

      if (!response.user) {
        throw new Error('No user returned from OAuth token endpoint');
      }

      // Update language
      setLanguage(response.user.lang);

      const loggedInUser: LoggedInUser = {
        ...response.user,
        brutes: response.user.brutes
          .map((brute) => getCalculatedBrute(brute, response.modifiers)),
      };

      updateData(loggedInUser);

      Alert.open('success', t('loginSuccess'));

      // Redirect to first brute if exists, else home, using navigate (no reload)
      if (loggedInUser.brutes.length) {
        const brutePath = `/${loggedInUser.brutes[0]?.name}/cell`;

        navigate({
          pathname: brutePath,
          search: cleanUrlSearch,
        }, { replace: true });
      } else {
        navigate({
          pathname: '/',
          search: cleanUrlSearch,
        }, { replace: true });
      }
    }).catch((error) => {
      catchError(Alert, error);
      navigate({
        pathname: cleanUrl.pathname,
        search: cleanUrlSearch,
      }, { replace: true });
    }).finally(() => {
      setAuthing(false);
    });
  }, [Alert, Server.OAuth, authing, fingerprint.eventId,
    setAuthing, setLanguage, t, updateData, user, navigate, setModifiers, setCurrentEvent]);

  // Randomized left ad
  const leftAd = useMemo(() => getRandomAd(language), [language]);
  // Randomized right ad (must be different from left ad)
  const rightAd = useMemo(() => getRandomAd(language, leftAd.name), [language, leftAd.name]);

  const [name, setName] = useState('');

  /* CHARACTER CREATOR */
  const [creationStarted, setCreationStarted] = useState(false);
  const [fixBruteAppearance, setFixBruteAppearance] = useState(false);
  const [gender, setGender] = useState<Gender>(Gender.female);
  const [body, setBody] = useState(getRandomBody(gender));
  const [colors, setColors] = useState(getRandomColors(gender));

  // Colors randomizer
  const randomizeColors = useCallback((currentGender: Gender) => {
    setColors(getRandomColors(currentGender));
  }, []);

  // Body parts randomizer
  const randomizeAppearance = useCallback(() => {
    const newGender = gender === 'male' ? 'female' : 'male';

    setGender(newGender);

    setBody(getRandomBody(newGender));

    randomizeColors(newGender);
  }, [gender, randomizeColors]);

  // Name change handler
  const changeName = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    setName(event.target.value);

    // Change character
    if (!creationStarted) {
      setCreationStarted(true);
    }

    if (!fixBruteAppearance) {
      randomizeAppearance();
    }
  }, [creationStarted, fixBruteAppearance, randomizeAppearance]);

  // Change appearance
  const changeAppearance = useCallback(() => {
    if (creationStarted) {
      randomizeAppearance();
    }
  }, [creationStarted, randomizeAppearance]);

  // Change colors
  const changeColors = useCallback(() => {
    if (creationStarted) {
      randomizeColors(gender);
    }
  }, [creationStarted, gender, randomizeColors]);

  const createBrute = useCallback(async () => {
    // Check if logged in
    if (!user) {
      Alert.open('error', t('pleaseLogin'));

      return;
    }

    // Check name validity
    if (!isNameValid(name)) {
      Alert.open('error', t('invalidName'));

      return;
    }

    try {
      // Check if the name is available
      const isNameAvailable = await Server.Brute.isNameAvailable(name);

      if (!isNameAvailable) {
        Alert.open('error', t('nameUnavailable'));

        return;
      }

      // Create brute

      // Get referer
      const url = new URL(window.location.href);
      const referer = url.searchParams.get('ref');

      const response = await Server.Brute.create(
        name,
        user.id,
        gender,
        body,
        colors,
        referer,
        eventId,
      );

      const createdBrute = getCalculatedBrute(response.brute, modifiers);
      const createdName = createdBrute.name.toLowerCase();

      updateData((data) => {
        if (!data || data.id !== user.id) {
          return data;
        }

        // A brute sacrificed in another tab can still be in this tab's roster.
        const remainingBrutes = data.brutes.filter((brute) => (
          brute.name.toLowerCase() !== createdName
        ));

        return {
          ...data,
          brutes: [...remainingBrutes, createdBrute],
          gold: data.gold - response.goldLost,
          bruteLimit: response.newLimit,
        };
      });
      // Redirect to brute page
      navigate(`/${name}/cell`);
    } catch (error) {
      catchError(Alert, error);
    }
  }, [user, name, Server.Brute, Alert, gender, body, colors, t,
    updateData, modifiers, navigate, eventId]);

  // Login
  const login = useCallback(() => {
    Fetch<{ url: string }>('/api/oauth/redirect').then(({ url }) => {
      window.location.href = url;
    }).catch(catchError(Alert));
  }, [Alert]);

  // Event toggle button for creating a brute for the current event
  const toggleEvent = () => {
    if (!currentEvent) {
      return;
    }

    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);

      if (next.get('event') === currentEvent.id) {
        next.delete('event');
      } else {
        next.set('event', currentEvent.id);
      }

      return next;
    }, { replace: true });
  };

  const eventToggle = currentEvent?.status === EventStatus.starting
    && !user?.brutes.some((brute) => brute.eventId === currentEvent.id) && (
      <Tooltip title={t('createForEvent', { event: t(`event:event.${currentEvent.type}`) })}>
        <IconButton
          aria-label={t('createForEvent', { event: t(`event:event.${currentEvent.type}`) })}
          aria-pressed={eventId === currentEvent.id}
          color={eventId === currentEvent.id ? 'default' : 'primary'}
          onClick={toggleEvent}
          size="small"
          sx={{
            float: 'right',
            mt: 1,
          }}
        >
          {eventId === currentEvent.id ? <EmojiEvents /> : <EmojiEventsOutlined />}
        </IconButton>
      </Tooltip>
  );

  const character = (
    <Box sx={{
      mx: 'auto',
      mt: 2,
      width: 70,
      height: 194,
    }}
    >
      {creationStarted ? (
        <BruteRender
          brute={{
            id: '',
            name: '',
            body,
            colors,
            gender,
          }}
        />
      ) : <EmptyBrute style={{ marginTop: '16px' }} />}
    </Box>
  );

  return smallScreen
    ? (
      <HomeMobileView
        changeName={changeName}
        name={name}
        changeAppearance={changeAppearance}
        changeColors={changeColors}
        leftAd={leftAd}
        rightAd={rightAd}
        createBrute={createBrute}
        character={character}
        fixBruteAppearance={fixBruteAppearance}
        setFixBruteAppearance={setFixBruteAppearance}
        eventToggle={eventToggle}
      />
    )
    : (
      <Page
      >
        <Box sx={{
          display: 'flex',
          justifyContent: 'space-between',
          mb: 1,
        }}>
          {/* CHARACTER CREATION */}
          <BoxBg
            src={`/images${mode === 'dark' ? '/dark' : ''}/creation/bg.png`}
            sx={{
              width: 290,
              height: 454,
              backgroundSize: '270px 364px',
              backgroundPosition: '20px -2px',
            }}
          >
            {/* CREATION HEADER */}
            <Box sx={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              gap: 1,
              mt: 1.5,
            }}
            >
              <Text sx={{
                typography: 'Pixelized',
                fontSize: 7,
              }} color="secondary">{t('chooseName')}</Text>
              <Box
                component="img"
                src="/images/creation/arrow.png"
                sx={{ width: 20 }}
              />
            </Box>
            {/* NAME INPUT */}
            <Box sx={{
              pl: 6.5,
              pr: 4,
            }}>
              <StyledInput
                onChange={changeName}
                value={name}
              />
              <Tooltip title={fixBruteAppearance
                ? t('unlockBruteAppearance')
                : t('lockBruteAppearance')}
              >
                <IconButton onClick={() => setFixBruteAppearance((prev) => !prev)} size="small" sx={{
                  float: 'right',
                  mt: 1,
                }}>
                  {fixBruteAppearance ? <Lock /> : <LockOpen />}
                </IconButton>
              </Tooltip>
              {eventToggle}
              {/* CHARACTER */}
              {character}
              {/* CUSTOMIZATION BUTTONS */}
              <Box sx={{
                display: 'flex',
                justifyContent: 'space-between',
                mt: -11.25,
              }}
              >
                <Tooltip title={t('changeAppearance')}>
                  <StyledButton
                    onClick={changeAppearance}
                    image="/images/creation/bodyType.svg"
                    swapImage={false}
                    sx={{
                      width: 89,
                      height: 89,
                      backgroundSize: '100%',
                    }}
                  />
                </Tooltip>
                <Tooltip title={t('changeColors')}>
                  <StyledButton
                    onClick={changeColors}
                    image="/images/creation/color.svg"
                    swapImage={false}
                    sx={{
                      width: 89,
                      height: 89,
                      backgroundSize: '100%',
                    }}
                  />
                </Tooltip>
              </Box>
              {/* VISUAL NOISE */}
              <Box
                component="img"
                src={`/images${mode === 'dark' ? '/dark' : ''}/creation/broken.png`}
                alt="Crack"
                sx={{
                  mt: -0.25,
                  ml: 16,
                }}
              />
              {/* VALIDATION */}
              <Box sx={{ textAlign: 'center' }}>
                <StyledButton onClick={createBrute}>{t('validate')}</StyledButton>
              </Box>

              {(user || authing) ? (
                // Visual noise
                <Box
                  component="img"
                  src="/images/creation/scratches.png"
                  alt="Scratch"
                  sx={{ ml: 6 }}
                />
              ) : (
                <FantasyButton
                  color="success"
                  onClick={login}
                  sx={{ mt: 2 }}
                >
                  {t('connect')}
                </FantasyButton>
              )}
            </Box>
          </BoxBg>
          {/* RIGHT SIDE */}
          <BoxBg
            src={`/images/${mode === 'dark' ? 'dark/' : ''}main-bg.gif`}
            sx={{
              width: 640,
              height: 454,
            }}
          >
            {/* FIRST TEXT */}
            <Box sx={{
              width: 300,
              mt: 2,
            }}>
              <Text h5 bold typo="handwritten" color="secondary">{t('heroTitle')}</Text>
              <Text bold color="text.primary">{t('heroBody')}</Text>
            </Box>
            {/* SECOND TEXT */}
            <Box sx={{
              width: 300,
              mt: 4,
              ml: 2,
            }}>
              <Text h5 bold typo="handwritten" color="secondary">{t('otherGamesTitle')}</Text>
              <Text bold color="text.primary">{t('otherGamesBody')}</Text>
            </Box>
            {/* OTHER GAMES */}
            <Box sx={{
              mt: 1,
              ml: 2,
            }}>
              {[leftAd, rightAd].map((ad) => (
                <Tooltip title={t(`${ad.name}.desc`)} key={ad.name}>
                  <Link href={ad.url} target="_blank" sx={{
                    width: 200,
                    mx: 4,
                    display: 'inline-block',
                  }}>
                    <Box
                      component="img"
                      src={`/images/redirects/${ad.illustration}`}
                      sx={{
                        width: 1,
                        border: 2,
                      }}
                    />
                  </Link>
                </Tooltip>
              ))}
            </Box>
          </BoxBg>
        </Box>
      </Page>
    );
};
