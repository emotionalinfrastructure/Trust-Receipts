# Release Engineering Status and Exit Criteria

**Workstream:** Trajectory Governance extension for AI Trust Receipt
**Status:** Integrated engineering candidate; production release remains NO-GO
**Branch:** feature/trajectory-governance-extension-v0.1
**Pull request:** https://github.com/emotionalinfrastructure/Trust-Receipts/pull/31
**Status date:** 2026-12-04

## 1. Release statement

This branch contains the specification and JSON Schema contracts, requirements traceability, semantic authorization evaluator, authenticated Worker routes, D1 persistence, principal confirmation, one-use permit claim, lifecycle version binding, route tests, and synthetic sales demonstration. It is an integrated engineering candidate, but it has not been deployed to production and is not yet a provider-execution control.

The evaluator is connected to authenticated Worker routes for DPR submission/retrieval, separate authority attestation, administrator-only lifecycle-event ingestion, principal-bound confirmation, authorization decisions, opaque permit issuance, and one-use permit claim. Authorization credentials are bound to the delegate identity; confirmation credentials are bound to the DPR principal identity. The claim route reloads current DPR ancestry, authority attestations, lifecycle events, confirmation evidence, and action digest before a conditional one-use claim. The service still does not call, mediate, or verify an external provider. All committed D1 migrations have passed clean-local CI application; production D1 has not been migrated.

The existing AI Trust Receipt service is a separate operational service. A successful deployment of that service is not evidence that Trajectory Governance is enforced.

## 2. Evidence-based work status

| Work item | Current evidence | Release status |
|---|---|---|
| Extension specification | Candidate v0.1 document committed | Draft; review required |
| Normative requirements | 54 proposed requirement IDs and five guidance entries | Draft; normative review required |
| Schema contracts | Four Draft 2020-12 schemas; selected contract tests | Candidate; semantic coverage incomplete |
| Requirements traceability | RTM maps requirements, schemas, tests, and gaps | Incomplete; 62 adversarial scenarios remain NOT_EXECUTED |
| Semantic evaluator | Evaluator called by authenticated authorization route; D1-backed DPR, ancestry, authority status, and lifecycle history loaded before evaluation | Integrated candidate; permit claim is pre-provider only |
| Authority validation | Separate scoped API route, distinct submitter/validator key check, append-only D1 event, unique one-attestation-per-DPR index | Implemented as organizational attestation; evidence truth is not independently proven |
| Lifecycle interpretation | Authenticated admin-only lifecycle route, event validation, versioned lifecycle-head compare-and-swap, transition checks, future/backdated/correction rejection; permits bind every DPR in the chain to a lifecycle version | Implemented in candidate Worker; lifecycle-head CAS is tested in the service suite; clean-local D1 concurrent permit claim and duplicate-action idempotency passed in workflow 47433595990; principal lifecycle-event identity and governed correction workflow remain incomplete |
| D1 schema | Migrations 0002–0006 define DPR, authority, lifecycle heads/events, decisions, principal confirmation, permits, lifecycle bindings, and action-digest idempotency | All migrations applied to clean local D1 in CI; production migration not applied |
| Opaque permits | ALLOW decisions issue a cryptographically random short-lived token; only token hash is stored; claim route revalidates and conditionally transitions ISSUED to CLAIMED | Implemented in candidate Worker; Node route tests and clean-local D1 migration passed CI; not deployed to production |
| Provider boundary | Claim route revalidates and consumes one-use permits before provider submission; no provider adapter, execution submission, outcome evidence, or reconciliation | Pre-provider claim implemented; provider integration not implemented; production NO-GO |
| Sales demonstration | Synthetic evaluator runner plus authenticated Worker/local-D1 integration for DPR, authority, lifecycle, principal confirmation, permit issuance, concurrent claim, duplicate action rejection, and read-back | Synthetic test evidence only; no customer data or provider execution |
| Node service tests | 63 Node tests passed, 0 failed | Passed in operational-service CI workflow 47433595990 |
| Python contract tests | Candidate workflow 47432070373 passed on Python 3.10 and 3.12; schema/fixture validation, conformance vectors, example receipt, and release verification passed; digest parity ran on Python 3.12 | Verified in current candidate CI |
| Production deployment | No verified production D1 migration or Worker deployment | Not deployed |
| Independent evaluation | No independent pilot, security review, inter-rater study, or conformance report | Not performed |

## 3. Engineering corrections required before integration

### 3.1 Authority evidence is independent of the DPR submitter

A DPR is a submitted claim about authority, not proof that authority exists. The submitter-controlled authority_source.validation_status field must never be sufficient to authorize an action.

The evaluator now receives authority-validation state as a separate input. In a real service, that state must be loaded from an authenticated append-only authority-validation event and verified evidence. The runtime validator accepts only pending or invalid on submitted records and rejects a self-asserted validated value.

The Worker authorization route now loads this status from the append-only D1 validation-event table. Intake requires pending status, and the validation route requires a different API-key prefix from the DPR submitter. A unique index enforces one initial attestation per DPR. This is an authenticated organizational attestation, not automated proof that the referenced policy, contract, instruction, or signer evidence is genuine. Corrections and re-attestation are not supported by this candidate workflow.

### 3.2 Lifecycle events require deterministic state-machine enforcement

The current route enforces a restricted administrator-only event profile, allowed transitions, a 30-second future timestamp tolerance for occurrence time, and rejection of future-effective, backdated, duplicate, and correction events. Lifecycle principal actors are not accepted because a principal identity binding for that event channel is not implemented; principal-bound identity is implemented separately for confirmation. Lifecycle transitions now advance a materialized per-DPR lifecycle head with a version/state compare-and-swap in the same D1 batch as event insertion. Each issued permit stores immutable lifecycle-version bindings for every DPR in its delegation chain. Claim-time SQL conditionally consumes the permit only while all bound lifecycle versions still match. A concurrent route-level revocation-versus-claim test is present. The local-D1 integration workflow has passed with two simultaneous claims for one permit and exactly one 201 and one 409. This verifies concurrent permit consumption against local D1; concurrent lifecycle-event writers and production D1 still require separate verification. A partial unique index also prevents more than one ISSUED or CLAIMED permit for the same organization-scoped canonical action digest; the D1 integration suite verifies that a repeated authorization returns `409 ACTION_PERMIT_ALREADY_ISSUED`. Principal lifecycle-event identity binding and correction/supersession remain unsupported. Equal effective timestamps and clock-source governance require additional normative definition.

Invalid or unverifiable lifecycle history must fail closed as DENY or INDETERMINATE under a documented rule. It must never silently become active.

### 3.3 Permit issuance and provider execution are separate controls

The Worker now issues a short-lived opaque token only when the persisted evaluator decision is ALLOW. The plaintext token is returned once; D1 stores its SHA-256 hash with organization, decision, action digest, and expiry. The claim route requires a delegate-bound API credential, reloads the current delegation chain, independent authority validation, lifecycle history, and principal confirmation, re-evaluates the stored action, then conditionally transitions the permit from ISSUED to CLAIMED and records append-only evidence in a D1 batch. A unique index prevents more than one claim event per permit. Revocation or failed revalidation changes an unclaimed permit to REVOKED; expiry changes it to EXPIRED. Clean-local migration application and Worker test coverage have passed in CI.

This is a pre-provider authorization claim, not provider mediation. The service does not submit an external action, prove that the caller used the exact claimed action, verify provider receipt, or reconcile provider outcomes. A timeout after provider submission must be OUTCOME_UNKNOWN until independently reconciled. The D1 conditional state transition, immutable lifecycle-version bindings, lifecycle-head compare-and-swap, and unique claim-event index provide the intended database concurrency control. The local-D1 integration workflow passed concurrent permit-claim testing; this does not prove provider-side atomicity or production D1 behavior.

## 4. Required release gates

### Gate A — Repository integrity

- All Python and Node tests pass on supported versions.
- All four JSON Schemas validate against Draft 2020-12.
- Runtime validators have positive, negative, and boundary tests.
- All D1 migrations, including migration 0006 action-digest permit idempotency, apply to a clean local database in CI.
- Worker dry-run bundling succeeds.
- OpenAPI matches implemented routes.
- Dependency and secret scans pass.
- No fixture, key, credential, customer record, or production identifier is misrepresented as real.

### Gate B — Runtime integration

- Authenticated DPR create/read routes exist.
- Independent authority validation uses a distinct authorization scope.
- Append-only lifecycle-event ingestion and transition checks exist.
- The evaluator loads DPR ancestry, authority attestations, and lifecycle events from D1.
- Decisions are persisted immutably with provenance.
- Opaque permit issuance and atomic one-use claim exist in the candidate Worker.
- Pre-claim revalidation reloads current DPR ancestry, authority, lifecycle, confirmation, and action digest.
- Provider adapter, provider outcome evidence, and reconciliation remain outstanding.
- Organization isolation, idempotency, rate limits, and audit logging are tested.

### Gate C — Adversarial and concurrency verification

- Execute every scenario in fixtures/trajectory-governance-cases.v0.1.json.
- Change NOT_EXECUTED only when an automated test actually runs and asserts the expected result.
- The real local-D1 integration test submits two simultaneous claims for one permit and asserts exactly one 201 and one 409; this passed on commit `91168a058e5c6776623a9fcbf503a401d9a27368`. Continue with cross-process lifecycle mutation, concurrent lifecycle transition, revocation-versus-claim, and organization-isolation race tests.
- Add duplicate/conflicting event, parent revocation, expiry, stale confirmation, digest mismatch, and provider-timeout/reconciliation tests.
- Test data isolation between organizations and scope separation among submitter, validator, administrator, and service identities.

### Gate D — Deployment and operational readiness

- Production D1 database exists and is selected by exact account and database identity.
- Migrations are applied and recorded.
- Worker is deployed to the intended hostname.
- Health, key-discovery, CORS, and end-to-end smoke tests pass.
- Secrets and private signing keys are in approved secret management and never appear in CI logs.
- Key rotation, backup restoration, retention, incident response, and remedy ownership are tested.
- Deployment evidence includes commit SHA, workflow run, migration result, Worker version, smoke-test result, and issuer-key fingerprint.

### Gate E — Sales and customer evidence

- Demo data remains labelled synthetic unless customer-authorized real data is used.
- Demo is reproducible from a clean checkout.
- Demo outputs distinguish evaluator results from persisted service decisions and actual provider execution.
- Sales materials state supported boundaries and do not claim certification, compliance, independent validation, or production enforcement without evidence.
- Customer-specific integrations, security posture, and performance claims require measured evidence.

## 5. Current demonstration contract

The dataset at service/examples/trajectory-sales-demo.json contains synthetic policy-assistant examples. From a clean checkout, run:

~~~bash
cd service
npm ci
npm run demo:trajectory
~~~

Expected outcomes: in-scope internal draft preparation after action-bound confirmation = ALLOW; external-publication attempt = DENY; action after delegation revocation = DENY.

The output is a semantic-evaluator report. It is not a live API transaction, database write, provider action, or customer deployment.

## 6. No-placeholder configuration policy

Repository examples may contain clearly labelled synthetic fixtures. Deployment configuration must not silently substitute fake operational values.

A D1 placeholder UUID may remain in source control only because the production workflow resolves the real database by exact configured name and fails closed if it cannot find it. Production validation must reject the placeholder. No deployment is successful until database identity, migrations, Worker deployment, and public smoke tests are verified. Secrets and private signing keys must never be committed. Synthetic organization IDs and identities must remain explicitly demo-only.

## 7. Release decision

**Current decision: NO-GO for Trajectory Governance production release.**

The branch is suitable for controlled technical review and a synthetic technical sales walkthrough on the verified commit identified below; later documentation and deployment-workflow commits are being revalidated separately. Authenticated persistence, integrated authorization, principal confirmation, and one-use pre-provider permit enforcement are implemented in the candidate. Provider mediation, complete adversarial execution, independent evaluation, and production deployment evidence remain outstanding.

The release decision must change only when test and deployment evidence is completed and retained against an immutable commit.

## 7. Current integrated runtime and evidence

The Worker exposes the authenticated Trajectory Governance sequence:

- `POST /v1/trajectory/delegations` — create a pending DPR.
- `GET /v1/trajectory/delegations/{record_id}` — retrieve the DPR and governance evidence.
- `POST /v1/trajectory/delegations/{record_id}/authority-validation` — append one independent organizational authority attestation.
- `POST /v1/trajectory/delegations/{record_id}/lifecycle-events` — append an administrator-authenticated lifecycle event.
- `POST /v1/trajectory/authorize` — load persisted evidence, evaluate, persist a decision, and issue a short-lived opaque permit only for ALLOW.
- `POST /v1/trajectory/decisions/{decision_id}/confirm` — record principal-bound confirmation for the exact decision, action digest, and recipient.
- `POST /v1/trajectory/permits/claim` — revalidate current state and conditionally consume the one-use permit before provider submission.

The runtime sequence is: pending DPR submission; independent authority attestation; administrator activation; delegate-bound evaluation; principal-bound confirmation when required; ALLOW decision and hashed permit persistence; then delegate-bound claim with current-state revalidation. Confirmation consumption and permit issuance are recorded with append-only evidence. Replays, digest mismatch, expired permits, unbound delegate credentials, and revocation-before-claim are rejected by route logic and tests.

**Provider boundary:** a successful claim is not proof of provider execution. The response explicitly returns `provider_execution: NOT_PERFORMED`. The service does not invoke the provider, guarantee that a downstream caller submits only the claimed action, capture provider acknowledgements, or reconcile uncertain outcomes. A provider adapter and outcome reconciliation are still required before consequential end-to-end execution governance.

### Latest operational-service verification

Operational-service workflow [47430933954](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47430933954) completed successfully on commit `13e10813314846ab659c46e71a80bc95e14e61eb`. The workflow passed:

- Candidate configuration validation.
- OpenAPI contract validation.
- All **57 Node service tests**.
- Application of all committed D1 migrations to a clean local database.
- Authenticated Worker route integration against local D1.
- Two concurrent claims for the same permit, with exactly one successful claim and one conflict.
- The synthetic Trajectory Governance sales demonstration.
- Upload of both local-D1 integration and sales-demo evidence artifacts.
- Wrangler Worker dry-run bundling.

The evidence artifact is available at [trajectory-governance-evidence](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47430933954/artifacts/15892233090). This establishes a successful local end-to-end integration on the named commit. It does not establish production D1 migration or deployment.

Subsequent documentation and deployment-workflow commits triggered new validation runs. Verify the current branch-head run separately before describing that newer head as green.

### Production deployment evidence

No production D1 migration, Worker deployment, runtime issuer-secret verification, or public smoke test has been evidenced. The manual deployment workflow requires Cloudflare account/token credentials, issuer private/public key material, production URL, and explicit smoke-test origin. The bootstrap credential is required only for initial provisioning when `configure_bootstrap_secret=true`. It resolves the real D1 database by exact configured name and fails closed if it cannot. The workflow configures issuer runtime secrets, optionally configures the initial bootstrap secret, applies migrations, deploys, and runs the public smoke test. No production workflow has been triggered as part of this engineering increment. See `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`.

## 8. Remaining release blockers

1. **Remote production D1 verification:** all migrations pass against clean local D1. Apply them only after the repository owner verifies the intended production database identity, account, backup, and rollback plan. Test lifecycle CAS and permit claims against the actual remote D1 runtime before consequential production use.
2. **Provider mediation:** select the actual provider/system to be governed, then implement an adapter that accepts only the exact action digest claimed by the permit, records provider request/acknowledgement evidence, handles timeout as OUTCOME_UNKNOWN, and reconciles outcomes. The current service does none of these.
3. **Policy governance:** policy ID/version are caller-declared. A centrally administered, immutable, versioned policy registry and policy evaluation provenance are not implemented.
4. **Context constraints:** any DPR with context constraints is rejected because no trusted context-evidence registry exists.
5. **Adversarial coverage:** execute all 62 scenarios in `fixtures/trajectory-governance-cases.v0.1.json`; leave statuses NOT_EXECUTED until automated assertions actually run. Add remote D1 concurrency, organization-isolation, duplicate/conflicting lifecycle, stale confirmation, and provider race tests.
6. **Independent assurance:** no external security review, independent pilot, inter-rater study, or conformance assessment has been completed.
7. **Production operations:** verify production database identity, migration history, Worker deployment, issuer key custody/rotation, live smoke tests, backup restoration, retention, incident response, and remedy ownership. The bootstrap credential is single-use and scoped key creation/inventory/revocation are implemented; an automated break-glass recovery path if every administrative key is lost is not implemented.

## 9. Release decision

**Current decision: NO-GO for consequential production use and customer claims of provider-enforced governance.** A limited technical sales walkthrough may describe the authenticated candidate API and pre-provider permit workflow, using synthetic data and explicit boundary statements.

The branch is an integrated engineering candidate. CI validates the service and local D1 behavior; it does not establish production deployment, provider mediation, or independent assurance. The release decision changes only when each gate is supported by retained evidence against an immutable commit and the actual production environment.

## 10. Verified CI release evidence

The two current GitHub Actions workflows passed on branch revision `78b79ade54fd0f9ca4deba04b41bacaf983b753c`:

- Operational-service workflow [47432070391](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47432070391):
  - 63 Node tests passed; 0 failed.
  - Candidate configuration and OpenAPI validation passed.
  - All D1 migrations through 0007 applied to a clean local D1 database.
  - Authenticated Worker integration against local D1 passed.
  - Two simultaneous claims for the same permit produced exactly one 201 success and one 409 conflict.
  - Repeated authorization for the same non-confirmation action digest returned `409 ACTION_PERMIT_ALREADY_ISSUED`.
  - Synthetic evaluator sales demonstration passed.
  - Wrangler Worker dry-run bundling passed.
  - Evidence artifact `trajectory-governance-evidence-5b9be697f1c9782eb9a6edbd5865159f2ef179f0` (artifact ID `15892229189`) uploaded.

- Candidate implementation workflow [47432070373](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47432070373):
  - Python 3.10 and Python 3.12 jobs passed.
  - Machine-readable contracts, schemas, fixtures, unit tests, conformance vectors, example receipt, and release verification passed.
  - Browser/Python digest parity passed on Python 3.12.

The downloaded D1 report records `result: PASS`, claim statuses `[201, 409]`, duplicate authorization status `409` with error `ACTION_PERMIT_ALREADY_ISSUED`, and `provider_execution: NOT_PERFORMED`. The sales report records 3/3 synthetic scenarios passed: in-scope ALLOW, external-publication DENY, and revoked-delegation DENY.

This evidence verifies the candidate implementation and local D1 integration. It does not prove production D1 migration, production Worker deployment, public smoke tests, customer integration, external provider execution, provider outcome verification, or certification.
