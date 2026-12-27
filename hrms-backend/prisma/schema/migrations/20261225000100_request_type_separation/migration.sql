-- N-02: separation requests go through the approval engine. Enum value in its own migration (AGENTS.md 1.2).
ALTER TYPE "RequestType" ADD VALUE IF NOT EXISTS 'separation';
