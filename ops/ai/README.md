# BeeDazzle AI on Amazon Bedrock

The server (server/src/ai.js) calls Bedrock in us-east-1 through the US cross-region inference profiles
in server/src/ai-models.js, signed with an IAM user's keys. Contract: docs/API.md; limits and key
storage: docs/SECURITY.md.

1. IAM: a user with only `iam-policy.json` (replace ACCOUNT_ID). Converse and ConverseStream use the same
   two actions as InvokeModel and InvokeModelWithResponseStream. A cross-region profile needs the profile
   and the foundation model in every region it routes to, hence `*` in the model ARNs. Keep Bedrock's model
   invocation logging off: prompts and answers must not be stored.
2. Smoke test with that user's keys, before deploying (a few cents; exits 1 if a model fails):
   `AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… node ops/ai/bedrock-smoke.mjs`
   It also prints Bedrock's raw Converse usage for the GPT models: if `totalTokens` equals
   `inputTokens + outputTokens` while `cacheReadInputTokens` is set, inputTokens includes cache reads
   (ai-openai.js handles both readings).
3. /etc/beedazzle/env, then `systemctl restart beedazzle`:
   ```
   AWS_ACCESS_KEY_ID=AKIA…
   AWS_SECRET_ACCESS_KEY=…
   AWS_REGION=us-east-1
   AI_KEYS_SECRET=…            # openssl rand -base64 32; losing or changing it makes stored own keys unreadable
   FREE_CREDIT_USD=10
   FREE_CREDIT_ACCOUNTS=100
   AI_DAILY_LIMIT_USD=150
   ```
4. Watch: `sqlite3 /opt/beedazzle/data/beedazzle.db "SELECT date(at/1000,'unixepoch') d, via, COUNT(*), SUM(cost_micros)/1e6 FROM ai_usage GROUP BY d, via ORDER BY d DESC LIMIT 14"`
   and `SELECT COUNT(*), SUM(used_micros)/1e6 FROM ai_grants`. A Bedrock budget alarm in AWS is a good backstop.

Stop the free AI at once: `AI_DAILY_LIMIT_USD=0` (or remove the AWS keys) and restart. Requests with people's
own keys keep working. Prices change: update the table and its date in server/src/ai-models.js.
