-- Un certificat peut désormais concerner plusieurs carcasses (IPM1 / IPM2 faite en lot).
-- Le signalement de chaque carcasse passe dans "CarcasseCertificatCarcasse".

-- AlterTable
ALTER TABLE "Carcasse" ADD COLUMN     "svi_ipm1_lot_id" TEXT,
ADD COLUMN     "svi_ipm2_lot_id" TEXT;

-- AlterTable
ALTER TABLE "CarcasseHistory" ADD COLUMN     "svi_ipm1_lot_id" TEXT,
ADD COLUMN     "svi_ipm2_lot_id" TEXT;

-- AlterTable
ALTER TABLE "CarcasseCertificat" ADD COLUMN     "etg_entity_id" TEXT,
ADD COLUMN     "lot_id" TEXT;

-- CreateTable
CREATE TABLE "CarcasseCertificatCarcasse" (
    "certificat_id" TEXT NOT NULL,
    "zacharie_carcasse_id" TEXT NOT NULL,
    "fei_numero" TEXT,
    "numero_bracelet" TEXT,
    "espece" TEXT,
    "nombre_d_animaux" INTEGER,
    "date_mise_a_mort" TEXT,
    "commune_mise_a_mort" TEXT,
    "examinateur_initial" TEXT,
    "premier_detenteur" TEXT,
    "collecteur_pro" TEXT,
    "numero_bon_reception" TEXT,
    "date_consigne" TEXT,
    "numero_decision_ipm1" TEXT,
    "poids" DOUBLE PRECISION,
    "svi_ipm1_signed_at" TIMESTAMP(3),
    "svi_ipm2_signed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CarcasseCertificatCarcasse_pkey" PRIMARY KEY ("certificat_id","zacharie_carcasse_id")
);

-- Data: chaque certificat existant concerne une seule carcasse
INSERT INTO "CarcasseCertificatCarcasse" (
    "certificat_id", "zacharie_carcasse_id", "fei_numero", "numero_bracelet", "espece", "nombre_d_animaux",
    "date_mise_a_mort", "commune_mise_a_mort", "examinateur_initial", "premier_detenteur", "collecteur_pro",
    "numero_bon_reception", "date_consigne", "numero_decision_ipm1", "poids", "svi_ipm1_signed_at",
    "svi_ipm2_signed_at", "created_at"
)
SELECT
    "certificat_id", "zacharie_carcasse_id", "fei_numero", "numero_bracelet", "espece", "nombre_d_animaux",
    "date_mise_a_mort", "commune_mise_a_mort", "examinateur_initial", "premier_detenteur", "collecteur_pro",
    "numero_bon_reception", "date_consigne", "numero_decision_ipm1", "poids", "svi_ipm1_signed_at",
    "svi_ipm2_signed_at", "created_at"
FROM "CarcasseCertificat";

-- DropForeignKey
ALTER TABLE "CarcasseCertificat" DROP CONSTRAINT "CarcasseCertificat_zacharie_carcasse_id_fkey";

-- DropIndex
DROP INDEX "CarcasseCertificat_zacharie_carcasse_id_idx";

-- AlterTable
ALTER TABLE "CarcasseCertificat" DROP COLUMN "collecteur_pro",
DROP COLUMN "commune_mise_a_mort",
DROP COLUMN "date_consigne",
DROP COLUMN "date_mise_a_mort",
DROP COLUMN "espece",
DROP COLUMN "examinateur_initial",
DROP COLUMN "fei_numero",
DROP COLUMN "nombre_d_animaux",
DROP COLUMN "numero_bon_reception",
DROP COLUMN "numero_bracelet",
DROP COLUMN "numero_decision_ipm1",
DROP COLUMN "poids",
DROP COLUMN "premier_detenteur",
DROP COLUMN "svi_ipm1_signed_at",
DROP COLUMN "svi_ipm2_signed_at",
DROP COLUMN "zacharie_carcasse_id";

-- CreateIndex
CREATE INDEX "CarcasseCertificatCarcasse_zacharie_carcasse_id_idx" ON "CarcasseCertificatCarcasse"("zacharie_carcasse_id");

-- CreateIndex
CREATE INDEX "CarcasseCertificatCarcasse_fei_numero_idx" ON "CarcasseCertificatCarcasse"("fei_numero");

-- CreateIndex
CREATE UNIQUE INDEX "CarcasseCertificat_lot_id_type_etg_entity_id_key" ON "CarcasseCertificat"("lot_id", "type", "etg_entity_id");

-- AddForeignKey
ALTER TABLE "CarcasseCertificatCarcasse" ADD CONSTRAINT "CarcasseCertificatCarcasse_certificat_id_fkey" FOREIGN KEY ("certificat_id") REFERENCES "CarcasseCertificat"("certificat_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CarcasseCertificatCarcasse" ADD CONSTRAINT "CarcasseCertificatCarcasse_zacharie_carcasse_id_fkey" FOREIGN KEY ("zacharie_carcasse_id") REFERENCES "Carcasse"("zacharie_carcasse_id") ON DELETE CASCADE ON UPDATE CASCADE;
