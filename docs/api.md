# Using the API

Other programs can read and change what is in the app, and be told when something happens.
Both are set up under **Settings, Integrations**, by someone who may manage the organization.

## API keys

Send the key with each call:

```
curl https://your-server.example/api/v1/workorders?limit=10 \
  -H "Authorization: Bearer hic_..."
```

- A key does what the person who made it may do now. If that person is deactivated, it stops working.
- A read-only key can only use `GET`.
- The key is shown once. If it is lost, revoke it and make another.
- At most 120 calls a minute per key. After that the answer is `429`.
- Keys cannot manage keys or webhooks, change a profile, sign in, or use `/events`.

### Addresses

Everything is under `/api/v1` and is JSON.

| What | Address |
|---|---|
| Work orders | `/workorders` |
| Changing the status of a work order | `POST /workorders/:id/status` with `{"status": "done"}` |
| Requests | `/requests` |
| Assets, locations | `/assets`, `/locations` |
| Parts, vendors | `/parts`, `/vendors` |
| Meters, and recording a reading | `/meters`, `POST /meters/:id/readings` with `{"value": 12.5}` |
| Purchase orders | `/purchaseorders` |
| Customers, quotes | `/customers`, `/quotes` |
| Users, teams | `/people`, `/teams` |

- `GET /assets` lists, `GET /assets/:id` reads one, `POST /assets` creates, `PATCH /assets/:id` changes, `DELETE /assets/:id` deletes. Others work the same where the app allows it.
- Lists take `q` (search), `limit`, `offset`, `sort` such as `name:asc`, and `filter`, a JSON list such as `[{"field":"status","op":"in","values":["open"]}]`. They answer `{"items": [...], "total": 42}`.
- A change must send the `version` that was read. If someone else changed the record since, the answer is `409`: read it again and repeat the change.
- Errors look like `{"error": {"code": "invalid", "message": "...", "fields": {"title": "Enter a title."}}}`.

## Webhooks

The app sends a `POST` to your address when a chosen event happens:

```json
{
  "id": "0b1c...",
  "event": "workorder.status_changed",
  "at": "2026-12-15T15:00:00.000Z",
  "subject": { "type": "workorder", "id": "5f2e..." },
  "changes": { "status": { "from": "open", "to": "done" } }
}
```

- Answer with any `2xx` within 10 seconds. Redirects are not followed.
- Otherwise it is tried again after 1, 5 and 30 minutes, 2 hours and 12 hours, and then given up. It can be sent again by hand from the log, which is kept for 30 days.
- A message can arrive twice, or after a later one. Its `id` stays the same, so use that to leave out repeats.
- The address must be on the internet, and on a live server it must start with `https://`.

### Checking that it is from here

Each message has the headers `x-hic-event` and `x-hic-signature: t=<seconds>,v1=<signature>`.
The signature is the HMAC-SHA256, in hexadecimal, of `<seconds>.<body>` with the webhook's signing secret.
Use the body exactly as it arrived, and refuse messages whose time is more than a few minutes off.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function isFromHic(secret, header, body) {
  const [, seconds, given] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header) ?? [];
  if (!given || Math.abs(Date.now() / 1000 - Number(seconds)) > 300) return false;
  const right = createHmac('sha256', secret).update(`${seconds}.${body}`).digest();
  return timingSafeEqual(right, Buffer.from(given, 'hex'));
}
```
