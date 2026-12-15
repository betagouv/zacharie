-- AlterTable
ALTER TABLE "Carcasse" ADD COLUMN     "partage_entre_chasseurs_at" TIMESTAMP(3),
ADD COLUMN     "partage_entre_chasseurs_emails" TEXT[];

-- AlterTable
ALTER TABLE "CarcasseHistory" ADD COLUMN     "partage_entre_chasseurs_at" TIMESTAMP(3),
ADD COLUMN     "partage_entre_chasseurs_emails" TEXT[];

-- CreateIndex
CREATE INDEX "Carcasse_partage_entre_chasseurs_emails_idx" ON "Carcasse" USING GIN ("partage_entre_chasseurs_emails");
