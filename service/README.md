# AI Trust Receipt Operational Service

**Status:** deployment candidate `0.2.0-alpha.1`

This directory converts the candidate AI Trust Receipt specification into an API-backed Cloudflare Worker with durable D1 storage. It is designed as an operational implementation layer, not as a claim of certification or regulatory compliance.

## What this service adds

The v0.1.1 reference package demonstrates deterministic receipt construction and SHA-256 content-integrity verification. This service adds an operational deployment profile with:

- pre-execution evaluation of authority, scope, consequence, confirmation, review, delegation, evidence, receipt availability, and remedy availability;
- a two-phase execution permit so the gate decision occurs before the external action;
- automatic denial receipts when the gate fails;
- terminal receipt finalization after an allowed action executes;
- canonical v0.1.1 machine receipts;
- detached Ed25519 issuer assertions without adding undeclared fields to the v0.1.1 receipt schema;
- D1 persistence for decisions, receipts, issuer keys, API keys, remedy cases, revocation state, and audit events;
- token-protected receipt retrieval and public verification;
- receipt revocation without rewriting the original receipt;
- affected-party remedy case submission and token-protected status retrieval;
- CORS controls, request-size limits, scoped API keys, short-lived decision permits, and idempotent finalization.

## Architectural boundary

The service preserves the candidate schema boundary. The core receipt remains a `0.1.1` receipt using the existing `sha-256-digest-demo` integrity profile. Issuer authentication is represented as a detached, versioned operational extension:

```json
{
  "profile": "ei-ed25519-detached-v0.1-draft",
  "algorithm": "Ed25519",
  "key_id": "ei-ed25519-2026-01",
  "receipt_id": "urn:trust-receipt:...",
  "receipt_digest": "sha256:...",
  "signed_at": "2026-07-21T12:00:02Z",
  "signature": "..."
}
```

This avoids silently altering the normative receipt contract. A future specification version can standardize a signature profile after review and conformance testing.

## API flow

### 1. Evaluate before execution

`POST /v1/decisions`

The caller submits:

- `action_request`
- `authority_grant`
- `material_evidence`
- `receipt_context`

A denied decision returns all gate failures and a signed denial receipt. An allowed decision returns a short-lived execution permit. The external executor should not mutate state until it receives `decision: "allow"`.

### 2. Execute within the authorized boundary

The external system performs only the action and target authorized by the decision snapshot.

### 3. Finalize the observed outcome

`POST /v1/decisions/{decision_id}/finalize`

The caller supplies the execution permit in `X-Decision-Token` and submits the observed terminal outcome. The service creates, seals, signs, stores, and returns the receipt. Finalization is idempotent and guarded against concurrent duplicate issuance.

## Endpoints

| Method | Path | Authentication | Purpose |
|---|---|---|---|
| `GET` | `/health` | Public | Service health response |
| `GET` | `/.well-known/ai-trust-receipt-keys.json` | Public | Current and retained issuer verification keys |
| `POST` | `/v1/admin/bootstrap` | Bootstrap bearer secret | One-time registration of issuer key and initial scoped API key; repeated or concurrent calls return `409 BOOTSTRAP_ALREADY_USED` |
| `POST` | `/v1/admin/api-keys` | API key with `admin:keys:write` | Create a subject-bound organization API key; plaintext returned once |
| `GET` | `/v1/admin/api-keys` | API key with `admin:keys:read` | List organization key metadata without hashes or plaintext secrets |
| `POST` | `/v1/admin/api-keys/{key_prefix}/revoke` | API key with `admin:keys:revoke` | Revoke an active organization API key and append audit evidence |

API key administration is organization-scoped. Inventory never returns key hashes or plaintext values. The current credential cannot revoke itself, and the final active `admin:keys:write` or `admin:*` credential is protected by `409 LAST_ADMIN_KEY`. Maintain at least two administrative credentials under separate custody; no automated break-glass recovery route exists if all are lost.
| `POST` | `/v1/decisions` | API key with `decisions:evaluate` | Evaluate the pre-execution gate |
| `POST` | `/v1/decisions/{id}/finalize` | API key with `receipts:finalize` plus decision token | Record the observed terminal outcome |
| `GET` | `/v1/receipts/{receipt_id}` | Receipt access token or API key with `receipts:read` | Retrieve a receipt, human disclosure, issuer assertion, and revocation state |
| `POST` | `/v1/verify` | Public | Verify digest, issuer signature, known key, and revocation state |
| `POST` | `/v1/receipts/{receipt_id}/revoke` | API key with `receipts:revoke` | Revoke an issuer assertion without rewriting the receipt |
| `POST` | `/v1/receipts/{receipt_id}/remedies` | Receipt access token or API key with `receipts:read` | Open a remedy case |
| `GET` | `/v1/remedies/{case_id}` | Remedy bearer token | Retrieve remedy status |
| `POST` | `/v1/remedies/{case_id}/status` | API key with `remedies:manage` | Move a remedy case through an allowed review transition |
| `POST` | `/v1/trajectory/delegations` | API key with `trajectory:dprs:write` | Submit a pending delegation provenance record |
| `GET` | `/v1/trajectory/delegations/{record_id}` | API key with `trajectory:dprs:read` | Read the organization's DPR and governance evidence |
| `POST` | `/v1/trajectory/delegations/{record_id}/authority-validation` | API key with `trajectory:authority:validate` | Record a separate authority attestation; submitter key cannot validate its own DPR |
| `POST` | `/v1/trajectory/delegations/{record_id}/lifecycle-events` | API key with `trajectory:lifecycle:write` and `trajectory:lifecycle:admin` | Append a lifecycle event under the current administrator-only identity profile |
| `POST` | `/v1/trajectory/authorize` | Delegate-bound API key with `trajectory:authorize` | Evaluate and persist a decision; issue a short-lived opaque permit only for ALLOW |
| `POST` | `/v1/trajectory/decisions/{decision_id}/confirm` | Principal-bound API key with `trajectory:confirm` | Append action-digest- and recipient-bound human confirmation for a pending decision |
| `POST` | `/v1/trajectory/permits/claim` | Delegate-bound API key with `trajectory:permits:claim` | Revalidate current delegation evidence and atomically consume a one-use permit before provider submission |

## Local validation

```bash
cd service
npm install
npm test
npm run check
```

`npm run check` runs the Node test suite and a Wrangler dry-run bundle.

## Trajectory Governance sales demonstration

The repository provides two complementary demonstrations using explicitly synthetic data.

### Semantic evaluator demonstration

Run from a clean checkout:

```bash
cd service
npm ci
npm run demo:trajectory
```

This runs the deterministic semantic evaluator against `service/examples/trajectory-sales-demo.json`. It covers an in-scope internal draft action, an external-recipient denial, and a revoked-delegation denial.

### Authenticated Worker and local D1 demonstration

After installing dependencies, run:

```bash
cd service
npm run db:migrate:local
npm run demo:trajectory:api
```

This starts the Worker locally against D1, seeds ephemeral CI-style API credentials, and exercises authenticated DPR intake, independent authority validation, administrator lifecycle activation, principal confirmation, delegate-bound authorization, opaque permit issuance, and concurrent one-use permit claim. The integration asserts exactly one successful claim and one conflict, then reads the persisted DPR back through the API.

Both demonstrations use synthetic organizations, identities, authority references, and action data. The local D1 demonstration does not deploy the Worker or call an external provider. The permit claim is a pre-provider control; provider submission and outcome verification remain outside this service. Neither demonstration is customer data, production deployment, regulatory compliance evidence, or independent conformance.

For the evidence-backed technical brief, see `docs/TRAJECTORY_GOVERNANCE_TECHNICAL_BRIEF_v0.1.md`. For the full walkthrough, see `docs/TRAJECTORY_GOVERNANCE_SALES_DEMO_RUNBOOK_v0.1.md`.

## Deployment

The operational service is the Cloudflare Worker defined by **`service/wrangler.toml`**. There is no root-level Wrangler configuration; the repository root holds the specification and Python reference implementation, not a deployable Worker.

- **Canonical Worker name:** `ai-trust-receipt-service` (matches `wrangler.toml` and the npm package). Do not rename it to `emotionalinfra` or the docs-site names.
- **Public endpoint:** `https://api.emotionalinfrastructure.org` (`PUBLIC_BASE_URL`), attached as a Worker custom domain/route in the Cloudflare dashboard.
- **R2:** not used. The service persists only to D1; no R2 bucket or binding is required.
- **Meta endpoints:** `GET /` (service descriptor), `GET /health`, `GET /version`, and `GET /openapi.json` respond without authentication, so the deployed Worker never returns an unexplained `NOT_FOUND` at its root.

### Cloudflare Builds settings

If deploying from Cloudflare Builds (Git integration), point it at the service directory rather than the repository root:

| Setting | Value |
| --- | --- |
| Root directory | `service` |
| Build command | *(leave empty — no build step is required)* |
| Deploy command | `npx --yes wrangler@4.112.0 deploy` (or `npm run deploy`) |

Leaving the root directory at `/` causes Cloudflare to treat the repository as a static-assets project and disables runtime code, variables, secrets, bindings, and triggers.

### GitHub Actions deployment

`.github/workflows/deploy-service.yml` is a manual (`workflow_dispatch`) production deploy with two jobs:

1. `validate` — runs with **no** deployment secrets (`validate:config`, `validate:openapi`, `check`).
2. `deploy` — requires the secrets below, resolves the D1 database id deterministically by name (nothing is committed), runs production validation, applies migrations, deploys, then smoke-tests the live URL.

****Required repository (or `production` environment) secrets for every deployment:**

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` — scopes: **Workers Scripts → Edit** and **D1 → Edit**. R2 is *not* needed.
- `ISSUER_PRIVATE_KEY_PKCS8_BASE64` — generated Ed25519 PKCS#8 private key, base64 encoded.
- `ISSUER_PUBLIC_KEY_SPKI_BASE64` — matching Ed25519 SPKI public key, base64 encoded.

**Initial provisioning only:** `BOOTSTRAP_ADMIN_TOKEN` — high-entropy one-time bootstrap credential. This is optional for routine deployments. Set the GitHub secret and dispatch the workflow with `configure_bootstrap_secret=true` only when the Worker needs its initial bootstrap credential. The bootstrap endpoint is database-enforced single-use; a repeated or concurrent call returns `409 BOOTSTRAP_ALREADY_USED`. After creating the first scoped API key, delete the Worker secret with `wrangler secret delete BOOTSTRAP_ADMIN_TOKEN` and remove the GitHub Actions secret. Routine deployments use the default `configure_bootstrap_secret=false` and do not recreate the bootstrap credential.

The deploy job uploads the two issuer key values to the Worker on each deployment. Secret values are never committed to the repository.

**Required repository (or `production` environment) variables:**

- `TRUST_RECEIPT_BASE_URL` — must equal `PUBLIC_BASE_URL` (`https://api.emotionalinfrastructure.org`).
- `TRUST_RECEIPT_SMOKE_ORIGIN` — required allowed CORS origin for the post-deploy smoke check, e.g. `https://demo.emotionalinfrastructure.org`.

See `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md` for the controlled launch sequence and evidence requirements.

## Provisioning

### 1. Create the D1 database

```bash
npx wrangler d1 create ai-trust-receipts
```

For **local** work, put the returned identifier in `wrangler.toml` in place of the placeholder `database_id`, but **do not commit it**. In CI the deploy workflow resolves the id automatically by database name, and the committed `wrangler.toml` intentionally keeps the placeholder `00000000-0000-0000-0000-000000000000`, which `validate:config:production` rejects so a misconfigured production deploy fails fast.

### 2. Apply the migration

```bash
npm run db:migrate:remote
```

### 3. Generate an Ed25519 issuer key pair

```bash
npm run keys:generate > issuer-keypair.json
```

The private key must be moved immediately into an approved secret manager. Do not commit `issuer-keypair.json`.

### 4. Configure Worker secrets

```bash
npx wrangler secret put ISSUER_PRIVATE_KEY_PKCS8_BASE64
npx wrangler secret put ISSUER_PUBLIC_KEY_SPKI_BASE64
npx wrangler secret put BOOTSTRAP_ADMIN_TOKEN
```

Use a cryptographically random bootstrap token. For GitHub Actions deployment, set `configure_bootstrap_secret=true` on the initial deployment only. After the first operational API key is created, remove the Worker bootstrap secret and the corresponding GitHub Actions secret. Do not enable bootstrap configuration on routine deployments.

### 5. Review deployment variables

Update these values in `wrangler.toml`:

- `PUBLIC_BASE_URL`
- `ISSUER_ORGANIZATION_ID`
- `ISSUER_DISPLAY_NAME`
- `ISSUER_KEY_ID`
- `ALLOWED_ORIGINS`
- `DECISION_TTL_SECONDS`

### 6. Deploy

```bash
npm run deploy
```

### 7. Bootstrap the first API key

```bash
curl -sS -X POST "https://api.emotionalinfrastructure.org/v1/admin/bootstrap" \
  -H "Authorization: Bearer $BOOTSTRAP_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{
    "organization_id": "org:emotional-infrastructure",
    "label": "production issuer",
    "scopes": [
      "decisions:evaluate",
      "receipts:finalize",
      "receipts:revoke",
      "receipts:read",
      "remedies:manage"
    ]
  }'
```

The plaintext API key is returned once. Store it in a secret manager. Receipt issuance likewise returns a one-time receipt access token; retain that token for affected-party retrieval and remedy initiation.

## Example decision and finalization

```bash
curl -sS -X POST "https://api.emotionalinfrastructure.org/v1/decisions" \
  -H "Authorization: Bearer $TRUST_RECEIPT_API_KEY" \
  -H "Content-Type: application/json" \
  --data @examples/create-decision.json
```

For an allowed decision, preserve `decision_id` and `execution_permit`, execute the authorized action, then finalize:

```bash
curl -sS -X POST "https://api.emotionalinfrastructure.org/v1/decisions/$DECISION_ID/finalize" \
  -H "Authorization: Bearer $TRUST_RECEIPT_API_KEY" \
  -H "X-Decision-Token: $EXECUTION_PERMIT" \
  -H "Content-Type: application/json" \
  --data @examples/finalize-decision.json
```

## Security and governance requirements before consequential production use

A successful deployment does not itself establish operational readiness for high-impact use. Before handling real C2 or C3 actions, the accountable organization should complete at least the following controls:

1. Independent application-security review and threat modeling.
2. Cloudflare account hardening, least-privilege API tokens, protected production environments, and mandatory multifactor authentication.
3. Managed key custody, rotation, retirement, compromise response, and documented trust anchors.
4. D1 backup, restoration, retention, deletion, and subject-access procedures.
5. Rate limiting and abuse controls for public verification and remedy endpoints.
6. Monitoring for denial spikes, repeated invalid permits, signature failures, unusual remedy volume, and failed finalization attempts.
7. A real staffed remedy workflow with service-level objectives and escalation ownership.
8. Sector-specific consequence classification, notice, retention, and human-review requirements.
9. Privacy review for the content permitted in `before_state`, `after_state`, evidence provenance, and remedy reasons.
10. External conformance testing against the published specification and deployment profile.

## Claim boundary

This service can demonstrate that a stored receipt retained its canonical content, that a configured Ed25519 issuer key signed the detached assertion, that the key is known under the deployment profile, and that the receipt has not been marked revoked. It does not prove that source evidence was truthful or that the underlying action was lawful, fair, safe, correct, or compliant with every applicable obligation.


## Trajectory Governance API (candidate runtime)

The Worker now exposes organization-scoped Trajectory Governance endpoints. API keys must be provisioned with the specific scopes below through the existing bootstrap process. Scopes are intentionally separate; the default operational receipt key does not automatically receive Trajectory Governance authority. Keys that carry `trajectory:authorize` or `trajectory:permits:claim` must also be provisioned with `subject_type: "delegate"` and a `subject_id` equal to the delegate identity in the DPR. Organization-level keys cannot impersonate delegated agents. Keys carrying `trajectory:confirm` must be bound to the DPR principal using `subject_type: "human"` or `"organization"` as appropriate and the exact principal ID.

| Endpoint | Required scope | Function |
|---|---|---|
| `POST /v1/trajectory/delegations` | `trajectory:dprs:write` | Submit a structurally validated DPR as pending |
| `GET /v1/trajectory/delegations/{record_id}` | `trajectory:dprs:read` | Read the DPR, authority attestation state, and lifecycle events |
| `POST /v1/trajectory/delegations/{record_id}/authority-validation` | `trajectory:authority:validate` | Record a separate validator's decision; submitter key is rejected |
| `POST /v1/trajectory/delegations/{record_id}/lifecycle-events` | `trajectory:lifecycle:write` and `trajectory:lifecycle:admin` | Append authorized administrator lifecycle events |
| `POST /v1/trajectory/authorize` | `trajectory:authorize` | Load persisted evidence, evaluate an action, persist the decision, and issue an opaque permit only for ALLOW |
| `POST /v1/trajectory/decisions/{decision_id}/confirm` | `trajectory:confirm` | Record principal-bound human confirmation for the exact action digest and recipient |
| `POST /v1/trajectory/permits/claim` | `trajectory:permits:claim` | Revalidate current evidence and atomically consume a one-use permit before provider submission |

The API contract is in `openapi.json`. Bootstrap scope values are validated against the supported scope list.

### Lifecycle and identity limits

- DPR submitters cannot validate their own authority.
- Authority validation is an authenticated organizational attestation with an evidence reference and written basis. It does not automatically prove the underlying policy, contract, or statutory authority cryptographically.
- Lifecycle ingestion currently accepts explicitly scoped administrator events only. Principal lifecycle-event signing is not supported; principal identity binding is implemented for the separate human-confirmation workflow.
- Backdated, future-effective, duplicate, invalid-transition, and correction events are rejected. A governed correction/supersession workflow is not implemented.
- Policy ID/version in an authorization request are caller-declared identifiers. A centrally administered policy registry and signed policy versioning are not yet implemented.

- Principal confirmation is separately authenticated and bound to the pending decision, exact action digest, recipient, and principal identity. A confirmation event can be consumed only once for permit issuance.
- The permit-claim route revalidates the stored action and current DPR ancestry, authority, lifecycle, and confirmation before atomically claiming the token. The service does not execute the provider action; the claim is a pre-provider control. A partial unique D1 index permits only one ISSUED or CLAIMED permit for an organization-scoped canonical action digest; repeated authorization of the same action returns `409 ACTION_PERMIT_ALREADY_ISSUED`.
- Lifecycle transitions advance a materialized per-DPR lifecycle head with a version/state compare-and-swap in the same D1 batch as the immutable event insertion. Each permit is bound to the lifecycle versions of every DPR in its delegation chain; claim-time SQL checks those versions in the same conditional update that consumes the permit. Unit coverage exercises a stale concurrent lifecycle write, and CI exercises two simultaneous claims against local D1. Cross-process lifecycle races and production D1 behavior still require independent verification.
- Authorization decisions are persisted per organization. `ALLOW` issues a short-lived opaque permit that is returned once. The permit must be claimed using a separate delegate-bound key; claim revalidates the current delegation chain, authority, lifecycle, confirmation, and action digest before atomically transitioning the permit to CLAIMED. The action descriptor must include `delegate_id`, which must match the persisted DPR delegate and is included in the canonical request digest to prevent actor substitution.
- No external provider is called or verified. A successful claim is a pre-provider control only; the integrating system must submit only the exact action bound to the claimed digest and separately record the provider outcome. This service does not yet mediate or verify provider execution.

### CI-generated sales and integration evidence

Each successful operational-service workflow publishes two machine-readable reports as a 90-day GitHub Actions artifact named `trajectory-governance-evidence-<commit-sha>`:

- `trajectory-sales-demo-report.json` — three explicitly synthetic evaluator scenarios, expected/actual decisions, reason codes, and canonical action digests.
- `trajectory-d1-integration-report.json` — authenticated local-D1 route checks and the concurrent one-use permit claim result.

These reports are reproducible engineering evidence, not customer data, production deployment records, provider execution receipts, or compliance certifications. The workflow run and commit SHA are the evidence provenance.

The route tests exercise DPR intake, distinct authority attestation, administrator lifecycle activation, principal confirmation, ALLOW/INDETERMINATE decisions, opaque permit issuance, one-use claim, digest mismatch, replay rejection, revocation-before-claim, lifecycle compare-and-swap, submitter/validator separation, and rejection of unbound delegate credentials. The operational-service CI applies all migrations to a clean local D1 database, runs an end-to-end authenticated Worker integration against that database, submits two concurrent claims for the same permit and asserts exactly one 201 and one 409, executes the sales evaluator, uploads machine-readable JSON evidence artifacts, and bundles the Worker without deploying.
