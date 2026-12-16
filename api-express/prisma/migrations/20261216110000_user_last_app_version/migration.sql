-- AlterTable
ALTER TABLE "User" ADD COLUMN     "last_app_version" TEXT,
ADD COLUMN     "last_platform" TEXT,
ADD COLUMN     "last_app_version_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "UserHistory" ADD COLUMN     "last_app_version" TEXT,
ADD COLUMN     "last_platform" TEXT,
ADD COLUMN     "last_app_version_at" TIMESTAMP(3);

-- Le changement de version de l'app (à chaque mise à jour, pour chaque utilisateur) ne crée pas de ligne
-- d'historique.
CREATE OR REPLACE FUNCTION history_trigger_user() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ignored_cols text[] := ARRAY['updated_at', 'is_synced', 'version', 'last_app_version', 'last_platform', 'last_app_version_at'];
  old_row jsonb := to_jsonb(OLD);
  valid_from timestamptz;
  valid_to timestamptz := clock_timestamp();
BEGIN
  IF TG_OP = 'UPDATE' AND (old_row - ignored_cols) = (to_jsonb(NEW) - ignored_cols) THEN
    RETURN NULL;
  END IF;

  SELECT max(upper(sys_period)) INTO valid_from FROM "UserHistory" WHERE id = OLD.id;
  valid_from := least(coalesce(valid_from, (old_row ->> 'created_at')::timestamp AT TIME ZONE 'UTC', valid_to), valid_to);

  INSERT INTO "UserHistory"
  SELECT * FROM jsonb_populate_record(NULL::"UserHistory", old_row || jsonb_build_object(
    'history_id', nextval('"UserHistory_history_id_seq"'),
    'history_op', TG_OP,
    'sys_period', tstzrange(valid_from, valid_to, '[]')
  ));

  RETURN NULL;
END;
$$;
