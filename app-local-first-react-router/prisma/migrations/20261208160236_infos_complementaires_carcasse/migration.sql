-- CreateEnum
CREATE TYPE "CarcasseSexe" AS ENUM ('MALE', 'FEMELLE');

-- AlterTable
ALTER TABLE "Carcasse" ADD COLUMN     "examinateur_poids" DOUBLE PRECISION,
ADD COLUMN     "examinateur_sexe" "CarcasseSexe",
ADD COLUMN     "examinateur_temperature" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "CarcasseHistory" ADD COLUMN     "examinateur_poids" DOUBLE PRECISION,
ADD COLUMN     "examinateur_sexe" "CarcasseSexe",
ADD COLUMN     "examinateur_temperature" DOUBLE PRECISION;
