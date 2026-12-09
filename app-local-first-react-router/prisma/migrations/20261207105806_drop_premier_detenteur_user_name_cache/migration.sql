-- Colonne créée par la migration 20260522062257_premier_detenteur_user_name_cache mais jamais ajoutée
-- au schema.prisma, et déjà absente de la production : IF EXISTS pour que la migration ne fasse rien là où
-- elle n'existe plus, et la retire des bases reconstruites depuis les migrations (CI, shadow database).
ALTER TABLE "Carcasse" DROP COLUMN IF EXISTS "premier_detenteur_user_name_cache";
ALTER TABLE "Fei" DROP COLUMN IF EXISTS "premier_detenteur_user_name_cache";
