import type { IncomingHttpHeaders } from 'http';
import type { User } from '@prisma/client';
import prisma from '~/prisma';
import { capture } from '~/third-parties/sentry';

// En-têtes posés par l'app (services/api.ts) sur chaque requête.
export function getAppVersionHeaders(headers: IncomingHttpHeaders) {
  return {
    appVersion: typeof headers.appversion === 'string' ? headers.appversion.slice(0, 64) : null,
    platform: typeof headers.platform === 'string' ? headers.platform.slice(0, 16) : null,
  };
}

// Garde sur l'utilisateur la dernière version de l'app qu'il utilise. On n'écrit que quand la version ou le
// support change, pour ne pas écrire à chaque requête. On n'attend pas l'écriture : elle ne doit ni ralentir
// ni faire échouer la requête.
export function recordAppVersion(
  user: Pick<User, 'id' | 'last_app_version' | 'last_platform'>,
  headers: IncomingHttpHeaders
) {
  const { appVersion, platform } = getAppVersionHeaders(headers);
  if (!appVersion) return;
  if (appVersion === user.last_app_version && platform === user.last_platform) return;
  prisma.user
    .update({
      where: { id: user.id },
      data: { last_app_version: appVersion, last_platform: platform, last_app_version_at: new Date() },
    })
    .catch((error) => capture(error as Error, { extra: { userId: user.id } }));
}
