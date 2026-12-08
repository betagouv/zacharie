import type { Prisma } from '@prisma/client';

// champs d'une clé API qu'on peut renvoyer à un utilisateur : jamais private_key, public_key ni access_token
export const apiKeySafeSelect = {
  id: true,
  dedicated_to_entity_id: true,
  name: true,
  description: true,
  active: true,
  webhook_url: true,
  expires_at: true,
  last_used_at: true,
  scopes: true,
  rate_limit: true,
  created_at: true,
  updated_at: true,
  deleted_at: true,
} as const;

export type ApiKeySafe = Prisma.ApiKeyGetPayload<{ select: typeof apiKeySafeSelect }>;

// champs utilisateur affichés sur la page admin d'une clé API
export const apiKeyAdminUserSelect = {
  id: true,
  email: true,
  prenom: true,
  nom_de_famille: true,
  roles: true,
  numero_cfei: true,
  telephone: true,
  addresse_ligne_1: true,
  addresse_ligne_2: true,
  code_postal: true,
  ville: true,
} as const;

export type ApiKeyAdminUser = Prisma.UserGetPayload<{ select: typeof apiKeyAdminUserSelect }>;

export const apiKeyAdminSelect = {
  ...apiKeySafeSelect,
  approvals: {
    include: {
      User: { select: apiKeyAdminUserSelect },
      Entity: true,
    },
  },
} as const;

export type ApiKeyForAdmin = Prisma.ApiKeyGetPayload<{ select: typeof apiKeyAdminSelect }>;
