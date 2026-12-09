-- Cast the existing column to preserve review decisions.
DO $$
BEGIN
    CREATE TYPE "MultipleAccountCaseDecision" AS ENUM ('open', 'dismissed', 'needs-action', 'created');

    ALTER TABLE "MultipleAccountCaseReview"
        DROP CONSTRAINT "MultipleAccountCaseReview_decision_check",
        ALTER COLUMN decision TYPE "MultipleAccountCaseDecision"
            USING decision::text::"MultipleAccountCaseDecision";
END $$;
