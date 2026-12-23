-- Receipts recorded which engine callbacks were handled. Nothing reads them
-- any more: a job's own row says it (its request id, its linked result, its
-- status), and every write checks that row.
DROP TABLE public.webhook_receipts;
