-- CreateTable
CREATE TABLE "CarcasseLecture" (
    "user_id" TEXT NOT NULL,
    "zacharie_carcasse_id" TEXT NOT NULL,
    "carcasse_updated_at" TIMESTAMP(3) NOT NULL,
    "downloaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "app_version" TEXT,
    "platform" TEXT,

    CONSTRAINT "CarcasseLecture_pkey" PRIMARY KEY ("user_id","zacharie_carcasse_id")
);

-- CreateIndex
CREATE INDEX "CarcasseLecture_zacharie_carcasse_id_idx" ON "CarcasseLecture"("zacharie_carcasse_id");
