-- Demo proof: every recipient of the latest campaign got exactly one email.
-- Run: cat docs/demo/no-duplicates.sql | docker compose exec -T postgres psql -U app -d scheduler

SELECT count(*)                                AS emails,
       count(DISTINCT "toAddress")             AS recipients,
       count(DISTINCT "messageId")             AS message_ids,
       count(*) FILTER (WHERE status = 'SENT') AS sent,
       count(*) FILTER (WHERE "deferCount" > 0) AS throttled
FROM "Email"
WHERE "campaignId" = (SELECT id FROM "Campaign" ORDER BY "createdAt" DESC LIMIT 1);

-- Any Message-ID used twice, across all emails ever sent (expect 0 rows).
SELECT "messageId", count(*) AS times
FROM "Email"
WHERE "messageId" IS NOT NULL
GROUP BY "messageId"
HAVING count(*) > 1;
