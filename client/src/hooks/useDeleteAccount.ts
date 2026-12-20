import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { catchError, isError } from '../utils/catchError';
import { useAlert } from './useAlert';
import { useConfirm } from './useConfirm';
import { useServer } from './useServer';

export const useDeleteAccount = () => {
  const { t } = useTranslation('user');
  const Alert = useAlert();
  const Confirm = useConfirm();
  const Server = useServer();

  return useCallback((
    onDeleted: () => void | Promise<void>,
    target?: { id: string; name: string },
  ) => {
    const message = target
      ? t('deleteManagedAccountConfirm', { name: target.name })
      : t('deleteAccountConfirm');

    Confirm.open(t('deleteAccount'), message, () => {
      Server.User.deleteAccount(target ? { id: target.id } : undefined)
        .then(onDeleted)
        .catch((error) => {
          if (!isError(error, 428)) {
            catchError(Alert, error);

            return;
          }

          Confirm.open(t('deleteAccountSignInTitle'), t('deleteAccountSignInMessage'), () => {
            Server.OAuth.redirect().then(({ url }) => {
              window.location.assign(url);
            }).catch(catchError(Alert));
          });
        });
    });
  }, [Alert, Confirm, Server.OAuth, Server.User, t]);
};
