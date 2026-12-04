# Production Deployment Runbook — AI Trust Receipt Service

**Status:** deployment procedure prepared; production launch not executed  
**Service:** `ai-trust-receipt-service`  
**D1 database:** `ai-trust-receipts`  
**Worker entry point:** `service/src/index.mjs`

This runbook describes the controlled production deployment path. A successful GitHub validation run is not a production deployment. The production workflow is manually dispatched and must complete its public smoke test before the service is described as live.

## 1. Production configuration already committed

The candidate Worker configuration currently declares:

| Setting | Configured value |
|---|---|
| Public service origin | `https://api.emotionalinfrastructure.org` |
| Issuer organization | `org:emotional-infrastructure` |
| Issuer display name | `Emotional Infrastructure` |
| Issuer key identifier | `ei-ed25519-2026-01` |
| Allowed browser origins | `https://demo.emotionalinfrastructure.org`, `https://emotionalinfrastructure.org` |
| Decision TTL | 600 seconds |
| D1 database name | `ai-trust-receipts` |

The committed D1 database ID is intentionally the all-zero repository sentinel. The production workflow resolves the actual D1 database ID by exact database name from the authenticated Cloudflare account and writes it only to the ephemeral CI runner workspace. The repository configuration must not be edited to contain an invented or guessed production ID.

## 2. Required GitHub Actions production environment values

Configure these as repository or `production` environment secrets/variables. Do not put secret values in source control, issues, PR comments, or build logs.

### Secrets

- `CLOUDFLARE_ACCOUNT_ID` — Cloudflare account identifier.
- `CLOUDFLARE_API_TOKEN` — token authorized for the target Worker and D1 database operations.
- `ISSUER_PRIVATE_KEY_PKCS8_BASE64` — base64-encoded Ed25519 PKCS#8 private key.
- `ISSUER_PUBLIC_KEY_SPKI_BASE64` — base64-encoded Ed25519 SPKI public key matching the private key.

### Initial provisioning only

- `BOOTSTRAP_ADMIN_TOKEN` — high-entropy one-time bootstrap credential. Add this GitHub Actions secret only for the initial deployment and select `configure_bootstrap_secret=true`. It is not required for routine deployments.

### Variables

- `TRUST_RECEIPT_BASE_URL` — must be `https://api.emotionalinfrastructure.org` and match `PUBLIC_BASE_URL`.
- `TRUST_RECEIPT_SMOKE_ORIGIN` — must be one of the configured CORS origins; the intended sales-demo origin is `https://demo.emotionalinfrastructure.org`.

The deployment workflow fails before migration or deployment if any required secret or variable is absent. It uploads the two issuer key values as encrypted Wrangler secrets on every deployment. The bootstrap token is optional and is uploaded only when the manual workflow input `configure_bootstrap_secret=true` is selected for initial provisioning.

## 3. Issuer-key generation and handling

Generate a fresh Ed25519 key pair in a controlled workstation or approved secret-management environment using the repository's `npm run keys:generate` utility. Review its output contract before use. Encode the private key as PKCS#8 DER then base64, and the public key as SPKI DER then base64, matching the Worker's import format. Verify that the public key is derived from the private key. Never commit either key, put them in a demo fixture, or paste them into a PR.

The configured key ID `ei-ed25519-2026-01` is a key identifier, not cryptographic proof that the key pair has been provisioned. The production smoke test must confirm that the public key discovery endpoint exposes the expected active key after bootstrap.

## 4. Deployment sequence

1. Confirm the target Cloudflare account owns the intended Worker namespace and the D1 database named `ai-trust-receipts`.
2. Confirm the production environment secrets and variables listed above are configured. For first-time provisioning only, also set `BOOTSTRAP_ADMIN_TOKEN` and select `configure_bootstrap_secret=true`; routine updates must leave this input false.
3. Confirm the GitHub branch and commit selected for deployment have passed the full operational-service workflow, including service tests, clean-local migrations, authenticated D1 integration, concurrent one-use claim, synthetic sales demonstration, evidence upload, and Worker dry-run.
4. Open GitHub Actions → **Deploy operational service** → **Run workflow** on the reviewed release commit.
5. Keep `apply_migrations=true for a new installation or a release with pending migrations. Do not skip migrations to force deployment.
6. Verify the workflow resolves exactly one D1 database named `ai-trust-receipts`, applies migrations, configures runtime secrets, deploys the Worker, and completes the public smoke test.
7. Retain the workflow run URL, commit SHA, migration output, deployment URL, health response, and issuer-key discovery result as the deployment evidence record.

The workflow is manually dispatched and is not triggered by ordinary branch pushes. This prevents an engineering branch update from silently changing production.

## 5. Initial administrative key provisioning

After the Worker is deployed and the issuer configuration is present, call `POST /v1/admin/bootstrap` over HTTPS using the `BOOTSTRAP_ADMIN_TOKEN` as the bearer credential. Use an explicit organization ID, label, and minimum required scopes. The endpoint returns the generated API key exactly once; store it immediately in an approved secret manager. Migration `0007_single_use_bootstrap.sql` records bootstrap consumption in an immutable singleton row in the same D1 batch as API-key creation and audit evidence. Repeated or concurrent bootstrap calls return `409 BOOTSTRAP_ALREADY_USED`. The endpoint also writes the active issuer public key into D1.

Do not issue a broad `admin:*` key for ordinary sales demonstrations or routine evaluation. Create separately scoped keys for DPR submission, authority validation, lifecycle administration, delegate authorization/permit claim, and principal confirmation. Authorization and claim keys must be bound to the delegate subject; confirmation keys must be bound to the principal subject.

Use the bootstrap-created key only for key administration. It should have `admin:keys:write`, `admin:keys:read`, and `admin:keys:revoke` (plus any separately required receipt scopes). Then create operational credentials through `POST /v1/admin/api-keys`. The service stores only the SHA-256 key hash and returns the plaintext once. Create and securely store a second administrative key with the same scopes in a separate approved vault and under separate custody before retiring the bootstrap credential. The API prevents revocation of the final active `admin:keys:write` credential with `409 LAST_ADMIN_KEY`; this reduces accidental lockout but is not a break-glass recovery mechanism.

| Credential | Scopes | Subject binding |
|---|---|---|
| DPR submitter | `trajectory:dprs:write`, `trajectory:dprs:read` | None |
| Authority validator | `trajectory:authority:validate` | None; use a distinct validator credential |
| Lifecycle administrator | `trajectory:lifecycle:write`, `trajectory:lifecycle:admin` | None; restrict custody to authorized administrators |
| Delegate evaluator/claimer | `trajectory:authorize`, `trajectory:permits:claim` | `subject_type=delegate`; `subject_id` must be the registered delegate ID |
| Principal confirmer | `trajectory:confirm` | `subject_type=human` or `organization`; `subject_id` must be the registered principal ID |

Example delegate-key provisioning (set `DELEGATE_SUBJECT_ID` from the authoritative identity registry before running):

```sh
curl --fail-with-body --silent --show-error \
  -X POST "$TRUST_RECEIPT_BASE_URL/v1/admin/api-keys" \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  --data-binary "{
    \"label\": \"Trajectory delegate evaluator\",
    \"scopes\": [\"trajectory:authorize\", \"trajectory:permits:claim\"],
    \"subject_id\": \"$DELEGATE_SUBJECT_ID\",
    \"subject_type\": \"delegate\"
  }"
```

Use the same endpoint for the other roles with their exact scope set and subject binding. Store each returned plaintext key in the approved secret manager; do not retain it in shell history, tickets, CI logs, or source control. Inventory keys with `GET /v1/admin/api-keys`; revoke a compromised or retired key with `POST /v1/admin/api-keys/{key_prefix}/revoke`. The key used to make the revocation request cannot revoke itself.

After bootstrap, immediately disable the bootstrap route credential by deleting the Worker secret with `wrangler secret delete BOOTSTRAP_ADMIN_TOKEN`, then remove the GitHub Actions `BOOTSTRAP_ADMIN_TOKEN` secret. Routine deployment runs default `configure_bootstrap_secret=false` and do not recreate it. If a later controlled re-bootstrap is required, add the secret temporarily and explicitly select the optional workflow input.

## 6. Production verification and rollback

The workflow's public smoke test checks:
- `GET /health` returns HTTP 200 and the expected service identity.
- The health response includes a request ID and `Cache-Control: no-store`.
- `GET /.well-known/ai-trust-receipt-keys.json` returns a non-empty Ed25519 key set.
- CORS preflight succeeds for the configured smoke origin.

A successful smoke test does not prove a real customer action was executed or mediated. The Trajectory Governance permit claim remains a pre-provider authorization control; the service does not call or verify an external provider.

If migration, deployment, or smoke verification fails, treat the release as failed. Preserve logs and commit SHA, do not announce the service as live, and use the reviewed Cloudflare Worker rollback procedure. Do not reverse an applied database migration by deleting audit or authorization evidence. Any forward repair migration must preserve append-only records and be reviewed separately.

## 7. Launch evidence record

A production launch record is complete only when it contains:
- reviewed release commit SHA and passing CI run URL;
- production workflow run URL with successful conclusion;
- exact Worker deployment version and public hostname;
- D1 database name and verified resolved identifier (store internally; do not publish credentials);
- migration success record;
- public health and issuer-key smoke-test results;
- bootstrap/key-provisioning audit reference;
- operator and deployment timestamp;
- known limitations and rollback owner.

Until those facts exist, release status remains **NOT DEPLOYED**.
