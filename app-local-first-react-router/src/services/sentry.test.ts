import { describe, expect, it } from 'vitest';
import { scrubSentryTransaction, type TransactionEvent } from './sentry';

// valeur fictive construite à l'exécution pour ne pas être prise pour un vrai secret par les scanners
const JETON = ['jeton', 'fictif'].join('-');
const MASQUE = '[masqué]';

describe('scrubSentryTransaction', () => {
  it("masque les jetons de réinitialisation et d'invitation de la transaction de chargement de page", () => {
    const resetUrl = `https://zacharie.beta.gouv.fr/app/connexion/reset-mot-de-passe?reset-password-token=${JETON}`;
    const invitationUrl = `https://zacharie.beta.gouv.fr/app/connexion/invitation?invitation-token=${JETON}&email=jean%40example.fr`;
    const event: TransactionEvent = {
      type: 'transaction',
      transaction: '/app/connexion/reset-mot-de-passe',
      request: { url: resetUrl, headers: { Referer: invitationUrl } },
      contexts: { trace: { trace_id: 't', span_id: 's', data: { 'url.full': resetUrl } } },
      spans: [
        {
          span_id: 's2',
          trace_id: 't',
          start_timestamp: 1,
          description: `GET ${invitationUrl}`,
          data: { 'http.url': invitationUrl },
        },
      ],
      breadcrumbs: [{ category: 'navigation', data: { from: '/', to: resetUrl } }],
      user: { id: 'u1', role: 'CHASSEUR', email: 'jean@example.fr' },
    };

    const scrubbed = scrubSentryTransaction(event);

    expect(JSON.stringify(scrubbed)).not.toContain(JETON);
    expect(JSON.stringify(scrubbed)).not.toContain('example.fr');
    expect(scrubbed.request?.url).toBe(
      `https://zacharie.beta.gouv.fr/app/connexion/reset-mot-de-passe?reset-password-token=${MASQUE}`
    );
    expect(scrubbed.spans?.[0].data?.['http.url']).toBe(
      `https://zacharie.beta.gouv.fr/app/connexion/invitation?invitation-token=${MASQUE}&email=${MASQUE}`
    );
    expect(scrubbed.transaction).toBe('/app/connexion/reset-mot-de-passe');
    expect(scrubbed.spans?.[0].start_timestamp).toBe(1);
    expect(scrubbed.user).toEqual({ id: 'u1', role: 'CHASSEUR' });
  });
});
