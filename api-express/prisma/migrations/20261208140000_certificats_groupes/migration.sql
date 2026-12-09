-- Un certificat peut concerner plusieurs carcasses d'une même fiche (certificat groupé émis par le SVI).
-- Le signalement et la décision de chaque carcasse passent dans "CarcasseCertificatCarcasse".

-- AlterTable
ALTER TABLE "CarcasseCertificat" ADD COLUMN     "etg_entity_id" TEXT,
ADD COLUMN     "groupe" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CarcasseCertificatCarcasse" (
    "certificat_id" TEXT NOT NULL,
    "zacharie_carcasse_id" TEXT NOT NULL,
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
    "pieces" TEXT[],
    "motifs" TEXT[],
    "commentaire" TEXT,
    "duree_consigne" INTEGER,
    "poids" DOUBLE PRECISION,
    "svi_ipm1_signed_at" TIMESTAMP(3),
    "svi_ipm2_signed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CarcasseCertificatCarcasse_pkey" PRIMARY KEY ("certificat_id","zacharie_carcasse_id")
);

-- Data: chaque certificat existant concerne une seule carcasse
INSERT INTO "CarcasseCertificatCarcasse" (
    "certificat_id", "zacharie_carcasse_id", "numero_bracelet", "espece", "nombre_d_animaux",
    "date_mise_a_mort", "commune_mise_a_mort", "examinateur_initial", "premier_detenteur", "collecteur_pro",
    "numero_bon_reception", "date_consigne", "numero_decision_ipm1", "pieces", "motifs", "commentaire",
    "duree_consigne", "poids", "svi_ipm1_signed_at", "svi_ipm2_signed_at", "created_at"
)
SELECT
    "certificat_id", "zacharie_carcasse_id", "numero_bracelet", "espece", "nombre_d_animaux",
    "date_mise_a_mort", "commune_mise_a_mort", "examinateur_initial", "premier_detenteur", "collecteur_pro",
    "numero_bon_reception", "date_consigne", "numero_decision_ipm1", "pieces", "motifs", "commentaire",
    "duree_consigne", "poids", "svi_ipm1_signed_at", "svi_ipm2_signed_at", "created_at"
FROM "CarcasseCertificat";

-- DropForeignKey
ALTER TABLE "CarcasseCertificat" DROP CONSTRAINT "CarcasseCertificat_zacharie_carcasse_id_fkey";

-- DropIndex
DROP INDEX "CarcasseCertificat_zacharie_carcasse_id_idx";

-- AlterTable ("fei_numero" reste sur le certificat : une seule fiche par certificat)
ALTER TABLE "CarcasseCertificat" DROP COLUMN "collecteur_pro",
DROP COLUMN "commentaire",
DROP COLUMN "commune_mise_a_mort",
DROP COLUMN "date_consigne",
DROP COLUMN "date_mise_a_mort",
DROP COLUMN "duree_consigne",
DROP COLUMN "espece",
DROP COLUMN "examinateur_initial",
DROP COLUMN "motifs",
DROP COLUMN "nombre_d_animaux",
DROP COLUMN "numero_bon_reception",
DROP COLUMN "numero_bracelet",
DROP COLUMN "numero_decision_ipm1",
DROP COLUMN "pieces",
DROP COLUMN "poids",
DROP COLUMN "premier_detenteur",
DROP COLUMN "svi_ipm1_signed_at",
DROP COLUMN "svi_ipm2_signed_at",
DROP COLUMN "zacharie_carcasse_id";

-- CreateIndex
CREATE INDEX "CarcasseCertificatCarcasse_zacharie_carcasse_id_idx" ON "CarcasseCertificatCarcasse"("zacharie_carcasse_id");

-- CreateIndex
CREATE INDEX "CarcasseCertificat_fei_numero_idx" ON "CarcasseCertificat"("fei_numero");

-- AddForeignKey
ALTER TABLE "CarcasseCertificatCarcasse" ADD CONSTRAINT "CarcasseCertificatCarcasse_certificat_id_fkey" FOREIGN KEY ("certificat_id") REFERENCES "CarcasseCertificat"("certificat_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CarcasseCertificatCarcasse" ADD CONSTRAINT "CarcasseCertificatCarcasse_zacharie_carcasse_id_fkey" FOREIGN KEY ("zacharie_carcasse_id") REFERENCES "Carcasse"("zacharie_carcasse_id") ON DELETE CASCADE ON UPDATE CASCADE;
