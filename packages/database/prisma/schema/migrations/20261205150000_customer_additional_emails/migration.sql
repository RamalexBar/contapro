-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "additionalEmails" TEXT[] DEFAULT ARRAY[]::TEXT[];
