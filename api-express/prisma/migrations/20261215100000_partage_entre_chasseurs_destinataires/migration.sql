-- AlterTable
ALTER TABLE "Carcasse" ADD COLUMN     "partage_entre_chasseurs_destinataires" JSONB;

-- AlterTable
ALTER TABLE "CarcasseHistory" ADD COLUMN     "partage_entre_chasseurs_destinataires" JSONB;
