import { createHmac, timingSafeEqual } from 'node:crypto';
import { createFileRoute } from '@tanstack/react-router';
import { ensureSchema, sql } from '../../server/db';

const MAX_AGE_SECONDS = 5 * 60;

function isValidSignature(apiKey: string, timestamp: string, body: string, signature: string) {
  const expected = `sha256=${createHmac('sha256', apiKey).update(`${timestamp}.${body}`).digest('hex')}`;
  return (
    expected.length === signature.length && timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
  );
}

// Zacharie signe ses webhooks avec la clé privée, sans jamais l'envoyer :
// `X-Zacharie-Signature: sha256=HMAC-SHA256(clé, `${X-Zacharie-Timestamp}.${body}`)`.
// L'événement est rangé pour chaque compte du bac à sable dont la clé vérifie la signature.
export const Route = createFileRoute('/api/webhook')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const timestamp = request.headers.get('x-zacharie-timestamp') ?? '';
        const signature = request.headers.get('x-zacharie-signature') ?? '';
        if (!timestamp || !signature) {
          return Response.json({ ok: false, error: 'Signature manquante' }, { status: 401 });
        }
        if (Math.abs(Date.now() / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) {
          return Response.json({ ok: false, error: 'Signature expirée' }, { status: 401 });
        }
        const body = await request.text();
        await ensureSchema();
        const users = await sql<{ id: string; zacharie_api_key: string }[]>`
          SELECT id, zacharie_api_key FROM users WHERE zacharie_api_key IS NOT NULL
        `;
        const signedUsers = users.filter((user) =>
          isValidSignature(user.zacharie_api_key, timestamp, body, signature)
        );
        if (!signedUsers.length) {
          return Response.json({ ok: false, error: 'Signature invalide' }, { status: 401 });
        }
        const payload = JSON.parse(body);
        for (const user of signedUsers) {
          await sql`
            INSERT INTO webhook_events (user_id, event, payload)
            VALUES (${user.id}, ${String(payload?.event ?? 'INCONNU')}, ${sql.json(payload)})
          `;
        }
        return Response.json({ ok: true });
      },
    },
  },
});
