import type { IncomingHttpHeaders } from 'http';
import prisma from '~/prisma';
import { capture } from '~/third-parties/sentry';
import { getAppVersionHeaders } from '~/utils/record-app-version';

// Accusé d'envoi : garde, par utilisateur et par carcasse, la dernière version (`updated_at`) que le pull
// GET /carcasse lui a envoyée, et quand. Sert aux enquêtes (« l'ETG a-t-il reçu la fiche transmise ? »).
// Une seule requête par page. Les dates sont en UTC, comme celles que Prisma écrit. L'écriture échoue sans bloquer le pull : la réponse est déjà partie.
export async function recordCarcasseLecture(
  userId: string,
  carcasses: Array<{ zacharie_carcasse_id: string; updated_at: Date }>,
  headers: IncomingHttpHeaders
) {
  if (carcasses.length === 0) return;
  const { appVersion, platform } = getAppVersionHeaders(headers);
  try {
    await prisma.$executeRaw`
      INSERT INTO "CarcasseLecture" ("user_id", "zacharie_carcasse_id", "carcasse_updated_at", "downloaded_at", "app_version", "platform")
      SELECT ${userId}, lecture.zacharie_carcasse_id, lecture.carcasse_updated_at::timestamptz AT TIME ZONE 'UTC',
        now() AT TIME ZONE 'UTC', ${appVersion}, ${platform}
      FROM unnest(
        ${carcasses.map((c) => c.zacharie_carcasse_id)}::text[],
        ${carcasses.map((c) => new Date(c.updated_at).toISOString())}::text[]
      ) AS lecture(zacharie_carcasse_id, carcasse_updated_at)
      ON CONFLICT ("user_id", "zacharie_carcasse_id") DO UPDATE SET
        "carcasse_updated_at" = EXCLUDED."carcasse_updated_at",
        "downloaded_at" = EXCLUDED."downloaded_at",
        "app_version" = EXCLUDED."app_version",
        "platform" = EXCLUDED."platform"`;
  } catch (error) {
    capture(error as Error, { extra: { userId, count: carcasses.length } });
  }
}
