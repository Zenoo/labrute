/*
  Warnings:

  - A unique constraint covering the columns `[bruteId,path]` on the table `DestinyChoice` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "DestinyChoice_bruteId_path_idx";

-- CreateIndex
CREATE UNIQUE INDEX "DestinyChoice_bruteId_path_key" ON "DestinyChoice"("bruteId", "path");
