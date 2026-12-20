
import { CKEditor } from '@ckeditor/ckeditor5-react';
import { ClanGetThreadResponse } from '@labrute/core';
import {
  Box, Paper, useTheme,
} from '@mui/material';
import {
  Autoformat, BlockQuote, Bold, ClassicEditor, Essentials, Heading, Image, ImageCaption,
  ImageInsertViaUrl, ImageStyle, ImageToolbar, Indent, Italic, Link as EditorLink, List, MediaEmbed,
  Paragraph, PasteFromOffice, PictureEditing, Table, TableToolbar, TextTransformation,
} from 'ckeditor5';
import 'ckeditor5/ckeditor5.css';
import React, {
  useEffect, useMemo, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  useLocation, useNavigate, useParams,
} from 'react-router';
import { FantasyButton } from '../../components/FantasyButton';
import { Link } from '../../components/Link';
import { Page } from '../../components/Page';
import { StyledInput } from '../../components/StyledInput';
import { Text } from '../../components/Text';
import { useAlert } from '../../hooks/useAlert';
import { useServer } from '../../hooks/useServer';
import { catchError } from '../../utils/catchError';

export const ClanPostView = () => {
  const { t } = useTranslation('clan');
  const location = useLocation();

  const {
    bruteName, id, tid,
  } = useParams();

  const Alert = useAlert();
  const navigate = useNavigate();
  const { palette: { mode } } = useTheme();
  const Server = useServer();

  const [title, setTitle] = useState('');
  const [post, setPost] = useState<ClanGetThreadResponse['posts'][number]>();
  const [content, setContent] = useState('');
  const editing = useMemo(() => location.pathname.endsWith('/edit'), [location.pathname]);

  const changeTitle = (event: React.ChangeEvent<HTMLInputElement>) => {
    setTitle(event.target.value);
  };

  const changeContent = (_: unknown, editor: ClassicEditor) => {
    setContent(editor.getData());
  };

  const save = () => {
    if (!id || !bruteName || !tid) {
      return;
    }

    if (!title.trim() && (tid === '0' || editing)) {
      Alert.open('error', t('missingTitle'));

      return;
    }

    // Check if content is not empty
    if (!content) {
      Alert.open('error', t('missingContent'));

      return;
    }

    if (tid === '0') {
      Server.Clan.createThread(bruteName || '', id, title, content).then(() => {
        Alert.open('success', t('threadCreated'));
        navigate(`/${bruteName}/clan/${id}/forum`);
      }).catch(catchError(Alert));
    } else if (!editing) {
      Server.Clan.createPost(bruteName || '', tid, content).then(() => {
        Alert.open('success', t('replyPosted'));
        navigate(`/${bruteName}/clan/${id}/thread/${tid}`);
      }).catch(catchError(Alert));
    } else if (post && editing) {
      Server.Clan.updateThread(bruteName || '', id, title, content, tid, post.id).then(() => {
        Alert.open('success', t('threadEdited'));
        navigate(`/${bruteName}/clan/${id}/thread/${tid}`);
      }).catch(catchError(Alert));
    }
  };

  useEffect(() => {
    if (mode !== 'dark') {
      return () => { };
    }

    const { head } = document;
    const link = document.createElement('link');

    link.type = 'text/css';
    link.rel = 'stylesheet';
    link.href = '/css/ckeditor-dark.css';

    head.appendChild(link);

    return () => {
      head.removeChild(link);
    };
  }, [mode]);

  useEffect(() => {
    if (!bruteName || !id || !tid || !editing || tid === '0') {
      return undefined;
    }

    let active = true;

    Server.Clan.getThread(bruteName, id, tid, 1).then((thread) => {
      if (!active) {
        return;
      }

      if (thread.locked) {
        Alert.open('error', t('threadLocked'));
        navigate(`/${bruteName}/clan/${id}/thread/${tid}`, { replace: true });

        return;
      }

      const firstPost = thread.posts[0];

      if (firstPost) {
        setPost(firstPost);
        setContent(firstPost.message);
      }

      setTitle(thread.title);
    }).catch((error) => {
      if (active) {
        catchError(Alert, error);
      }
    });

    return () => {
      active = false;
    };
  }, [Alert, Server.Clan, bruteName, editing, id, navigate, t, tid]);

  return (
    <Page headerUrl={`/${bruteName || ''}/cell`}>
      <Paper sx={{ mx: 4 }}>
        <Text h3 bold upperCase typo="handwritten" sx={{ mr: 2 }}>
          {tid === '0' ? t('startThread') : t('reply')}
        </Text>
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
          <Link to={`/${bruteName || ''}/clan/${id || 0}`}>
            <Text bold smallCaps>{t('myClan')}</Text>
          </Link>
        </Box>
        {(tid === '0' || editing) && (
          <Box sx={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'flex-start',
            alignItems: 'center',
            gap: 1,
            my: 1,
          }}
          >
            <Text h4 bold smallCaps>{t('title')}</Text>
            <StyledInput
              onChange={changeTitle}
              value={title}
            />
          </Box>
        )}
        <CKEditor
          editor={ClassicEditor}
          data={content}
          onChange={changeContent}
          config={{
            licenseKey: import.meta.env.VITE_CKEDITOR_LICENSE_KEY || 'GPL',
            plugins: [
              Essentials,
              Autoformat,
              BlockQuote,
              Bold,
              Heading,
              Image,
              ImageCaption,
              ImageInsertViaUrl,
              ImageStyle,
              ImageToolbar,
              Indent,
              Italic,
              EditorLink,
              List,
              MediaEmbed,
              Paragraph,
              PasteFromOffice,
              PictureEditing,
              Table,
              TableToolbar,
              TextTransformation,
            ],
            table: {
              contentToolbar: ['tableColumn', 'tableRow', 'mergeTableCells'],
            },
            image: {
              toolbar: ['imageStyle:inline', 'imageStyle:block', 'imageStyle:side', '|', 'toggleImageCaption', 'imageTextAlternative'],
            },
            toolbar: [
              'undo',
              'redo',
              '|',
              'heading',
              '|',
              'bold',
              'italic',
              '|',
              'link',
              'insertImageViaUrl',
              'insertTable',
              'blockQuote',
              'mediaEmbed',
              '|',
              'bulletedList',
              'numberedList',
              'outdent',
              'indent',
            ],
          }}
        />
        <FantasyButton color="success" onClick={save} sx={{ mt: 1 }}>{t('send')}</FantasyButton>
      </Paper>
    </Page>
  );
};
