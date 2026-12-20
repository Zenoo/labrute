import {
  ClanGetThreadResponse, ClanPermission, clanPostAttributes, hasPermission,
} from '@labrute/core';
import { Box, Paper } from '@mui/material';
import dayjs from 'dayjs';
import DOMPurify from 'dompurify';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { BruteRender } from '../../components/Brute/Body/BruteRender';
import { Link } from '../../components/Link';
import { Page } from '../../components/Page';
import { Text } from '../../components/Text';
import { useAlert } from '../../hooks/useAlert';
import { useConfirm } from '../../hooks/useConfirm';
import { useServer } from '../../hooks/useServer';
import { catchError } from '../../utils/catchError';
import { useBrute } from '../../hooks/useBrute';

const postHtmlConfig = {
  ALLOWED_TAGS: Object.keys(clanPostAttributes),
  ALLOWED_ATTR: [...new Set(Object.values(clanPostAttributes).flat())],
  ALLOW_ARIA_ATTR: false,
  ALLOW_DATA_ATTR: false,
  // Media URLs are stored for the editor. Thread pages never activate embeds.
  FORBID_TAGS: ['oembed'],
};

export const ClanThreadView = () => {
  const { t } = useTranslation('clan');

  const {
    bruteName, id, tid,
  } = useParams();

  const Alert = useAlert();
  const Confirm = useConfirm();
  const navigate = useNavigate();
  const Server = useServer();
  const { brute } = useBrute();

  const [thread, setThread] = useState<ClanGetThreadResponse | null>(null);
  const [page, setPage] = useState(1);

  // Fetch thread page
  useEffect(() => {
    if (!bruteName || !id || !tid) {
      return;
    }

    Server.Clan.getThread(bruteName, id, tid, page)
      .then(setThread)
      .catch(catchError(Alert));
  }, [Alert, Server.Clan, bruteName, id, page, tid]);

  // Lock thread
  const lockThread = (e: React.MouseEvent) => {
    e.preventDefault();

    if (!bruteName || !id || !tid) {
      return;
    }

    Confirm.open(t('lockThread'), t('confirmLockThread'), () => {
      Server.Clan.lockThread(bruteName, id, tid).then(() => {
        Alert.open('success', t('threadLocked'));

        // Go to forum
        navigate(`/${bruteName}/clan/${id}/forum`);
      }).catch(catchError(Alert));
    });
  };

  // Pin thread
  const pinThread = (e: React.MouseEvent) => {
    e.preventDefault();

    if (!bruteName || !id || !tid) {
      return;
    }

    Server.Clan.pinThread(bruteName, id, tid).then(() => {
      Alert.open('success', t('threadPinned'));

      // Go to forum
      navigate(`/${bruteName}/clan/${id}/forum`);
    }).catch(catchError(Alert));
  };

  // Unpin thread
  const unpinThread = (e: React.MouseEvent) => {
    e.preventDefault();

    if (!bruteName || !id || !tid) {
      return;
    }

    Server.Clan.unpinThread(bruteName, id, tid).then(() => {
      Alert.open('success', t('threadUnpinned'));

      // Go to forum
      navigate(`/${bruteName}/clan/${id}/forum`);
    }).catch(catchError(Alert));
  };

  // Delete thread
  const deleteThread = (e: React.MouseEvent) => {
    e.preventDefault();

    if (!bruteName || !id || !tid) {
      return;
    }

    Server.Clan.deleteThread(bruteName, id, tid).then(() => {
      Alert.open('success', t('threadDeleted'));

      // Go to forum
      navigate(`/${bruteName}/clan/${id}/forum`);
    }).catch(catchError(Alert));
  };

  const changePage = (delta: number) => () => {
    setPage(page + delta);
  };

  return (
    <Page headerUrl={`/${bruteName || ''}/cell`}>
      {bruteName && id && tid && brute && thread && (
        <>
          <Paper sx={{ mx: 4 }}>
            <Link to={`/${bruteName}/clan/${id}/forum`} sx={{ display: 'inline-block' }}>
              <Text h3 bold upperCase typo="handwritten">{t('forum')} {thread.clan.name}</Text>
            </Link>
            <Text h3 bold upperCase typo="handwritten" color="secondary" sx={{
              ml: 1,
              display: 'inline-block',
            }}>&gt; {thread.title.substring(0, 30)}{thread.title.length > 30 && '...'}</Text>
          </Paper>
          <Paper sx={{
            bgcolor: 'background.paperLight',
            mt: -2,
          }}>
            <Box sx={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: 1,
            }}
            >
              <Link to={`/${bruteName || ''}/cell`}>
                <Text bold smallCaps>{t('goBackToYourCell')}</Text>
              </Link>
              <Link to={`/${bruteName || ''}/clan/ranking`}>
                <Text bold smallCaps>{t('ranking')}</Text>
              </Link>
              <Link to={`/${bruteName}/clan/${id}`}>
                <Text bold smallCaps>{t('myClan')}</Text>
              </Link>
              {brute.id === thread.clan.masterId && !thread.locked && (
                <Link href="#" onClick={lockThread}>
                  <Text bold smallCaps>{t('lockThread')}</Text>
                </Link>
              )}
              {hasPermission(brute, thread.clan, ClanPermission.canPinThreads)
                && !thread.pinned
                && (
                  <Link href="#" onClick={pinThread}>
                    <Text bold smallCaps>{t('pinThread')}</Text>
                  </Link>
                )}
              {hasPermission(brute, thread.clan, ClanPermission.canUnpinThreads)
                && thread.pinned
                && (
                  <Link href="#" onClick={unpinThread}>
                    <Text bold smallCaps>{t('unpinThread')}</Text>
                  </Link>
                )}
              {(hasPermission(brute, thread.clan, ClanPermission.canDeleteThreads)
                || brute.id === thread.creatorId)
                && (
                  <Link href="#" onClick={deleteThread}>
                    <Text bold smallCaps>{t('deleteThread')}</Text>
                  </Link>
                )}
              {brute.id === thread.creatorId && !thread.locked && (
                <Link to={`/${bruteName}/clan/${id}/post/${thread.id}/edit`}>
                  <Text bold smallCaps>{t('editThread')}</Text>
                </Link>
              )}
            </Box>
            {thread.posts.map((post) => (
              <Box key={post.id} sx={{
                position: 'relative',
                my: 1,
              }}>
                {/* HEADER */}
                <Box sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  bgcolor: 'secondary.main',
                  py: 0.5,
                  px: 1,
                  pl: 8,
                }}
                >
                  <Box sx={{
                    display: 'flex',
                    alignItems: 'center',
                  }}>
                    {post.author?.eventId ? (
                      <Box component="img" src="/images/event.webp" sx={{
                        height: 18,
                        mr: 1,
                      }} />
                    ) : (
                      (typeof post.author?.ranking === 'number') && <Box component="img" src={`/images/rankings/lvl_${post.author.ranking}.webp`} sx={{
                        mr: 1,
                        width: 20,
                      }} />
                    )}
                    {post.author?.name ? (
                      <Link to={`/${post.author?.name}/cell`}>
                        <Text bold color="primary">{post.author?.name}</Text>
                      </Link>
                    ) : <Text bold color="primary">{t('deleted')}</Text>}
                    {post.author?.id === thread.clan.masterId && (
                      <Box component="img" src="/images/clan/master.gif" sx={{
                        ml: 1,
                        width: 7,
                      }} />
                    )}
                  </Box>
                  <Text color="primary">{dayjs.utc(post.date).format('D MMM YYYY HH:mm')}</Text>
                </Box>
                {/* CONTENT */}
                <Box
                  dangerouslySetInnerHTML={{
                    __html: DOMPurify.sanitize(post.message, postHtmlConfig),
                  }}
                  sx={{
                    bgcolor: 'background.paper',
                    py: 0.5,
                    px: 1,
                    pl: 8,
                    minHeight: 100,
                    '& p': {
                      m: 0,
                    },
                  }}
                />
                {/* BRUTE */}
                <Box sx={{
                  position: 'absolute',
                  top: -10,
                  left: 0,
                  width: 58,
                }}
                >
                  {post?.author && (
                    <BruteRender
                      brute={post.author}
                    />
                  )}
                </Box>
              </Box>
            ))}
            <Box sx={{
              display: 'flex',
              justifyContent: 'space-around',
              flexWrap: 'wrap',
            }}>
              {page > 1 && (
                <Link onClick={changePage(-Math.ceil(thread.postCount / 10))} href="#">
                  <Text>{t('first')}</Text>
                </Link>
              )}
              {page > 1 && (
                <Link onClick={changePage(-1)} href="#">
                  <Text>{t('previous')}</Text>
                </Link>
              )}
              {!thread.locked && (
                <Link to={`/${bruteName}/clan/${id}/post/${tid}`}>
                  <Text>{t('reply')}</Text>
                </Link>
              )}
              {page * 10 < thread.postCount && (
                <Link onClick={changePage(1)} href="#">
                  <Text>{t('next')}</Text>
                </Link>
              )}
              {page * 10 < thread.postCount && (
                <Link onClick={changePage(Math.ceil(thread.postCount / 10) - page)} href="#">
                  <Text>{t('last')}</Text>
                </Link>
              )}
            </Box>
          </Paper>
        </>
      )}
    </Page>
  );
};
