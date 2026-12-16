# IG Careers Public (Vercel)

Free public apply form → cloud inbox (Vercel Blob) → offline HRM pull.

## Flow

1. Candidate opens Vercel URL (or IG site redirects here).
2. Submit stores application + CV in **Vercel Blob**.
3. HRM cron pulls `/api/inbox`, creates Recruitment applications, then `/api/inbox/ack`.

## Deploy (Vercel free)

```bash
cd careers-public
npm install
npx vercel
```

In Vercel project:

1. **Storage → Blob → Create** (links `BLOB_READ_WRITE_TOKEN`).
2. Env `CAREERS_INBOX_KEY` = long random secret (same as HRM).
3. Redeploy.

Public URL example: `https://ig-careers-xxxx.vercel.app/`

## WordPress redirect

On `apply-for-job` (or Career Apply buttons): redirect / link to the Vercel URL.

## HRM env (10.98)

```bash
VERCEL_CAREERS_PULL_ENABLED=true
VERCEL_CAREERS_PULL_URL=https://YOUR-APP.vercel.app
VERCEL_CAREERS_PULL_KEY=same-as-CAREERS_INBOX_KEY
VERCEL_CAREERS_PULL_INTERVAL_MS=60000
```
