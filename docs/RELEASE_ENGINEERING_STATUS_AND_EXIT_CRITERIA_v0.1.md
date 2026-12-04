# Release Engineering Status and Exit Criteria

**Workstream:** Trajectory Governance extension for AI Trust Receipt
**Status:** Integrated engineering candidate; production release remains NO-GO
**Branch:** feature/trajectory-governance-extension-v0.1
**Pull request:** https://github.com/emotionalinfrastructure/Trust-Receipts/pull/31
**Status date:** 2026-12-04

## 1. Release statement

This branch contains a candidate specification, JSON Schema contracts, requirements traceability, a semantic authorization evaluator, a candidate D1 migration, evaluator tests, and a synthetic sales demonstration. It is not yet an integrated, deployable Trajectory Governance runtime.

The evaluator is connected to authenticated Worker routes for DPR submission/retrieval, separate authority attestation, administrator-only lifecycle-event ingestion, principal-bound confirmation, authorization decisions, opaque permit issuance, and one-use permit claim. Authorization credentials are bound to the delegate identity; confirmation credentials are bound to the DPR principal identity. The claim route reloads current DPR ancestry, authority attestations, lifecycle events, confirmation evidence, and action digest before a conditional one-use claim. The service still does not call, mediate, or verify an external provider. All committed D1 migrations have passed clean-local CI application; production D1 has not been migrated.

The existing AI Trust Receipt service is a separate operational service. A successful deployment of that service is not evidence that Trajectory Governance is enforced.

## 2. Evidence-based work status

| Work item | Current evidence | Release status |
|---|---|---|
| Extension specification | Candidate v0.1 document committed | Draft; review required |
| Normative requirements | 54 proposed requirement IDs and five guidance entries | Draft; normative review required |
| Schema contracts | Four Draft 2020-12 schemas; selected contract tests | Candidate; semantic coverage incomplete |
| Requirements traceability | RTM maps requirements, schemas, tests, and gaps | Incomplete; 62 adversarial scenarios remain NOT_EXECUTED |
| Semantic evaluator | Evaluator called by authenticated authorization route; D1-backed DPR, ancestry, authority status, and lifecycle history loaded before evaluation | Integrated candidate; no execution authority issued |
| Authority validation | Separate scoped API route, distinct submitter/validator key check, append-only D1 event, unique one-attestation-per-DPR index | Implemented as organizational attestation; evidence truth is not independently proven |
| Lifecycle interpretation | Authenticated admin-only lifecycle route, event validation, transition checks, future/backdated/correction rejection | Partial; principal identity binding and atomic concurrent-transition control remain incomplete |
| D1 schema | DPR, authority-validation, lifecycle, decision, and permit tables; unique authority attestation index | Clean-local migration passed CI; production migration not applied |
| Opaque permits | ALLOW decisions issue a cryptographically random short-lived token; only token hash is stored; claim route revalidates and atomically transitions ISSUED to CLAIMED | Implemented in candidate Worker; clean-local D1 and route tests required on latest head; not deployed to production |
| Provider boundary | Claim route is pre-provider only; no provider adapter, execution submission, outcome evidence, or reconciliation | Not implemented; production NO-GO |
| Sales demonstration | Synthetic evaluator runner plus route tests for persisted DPR, independent validation, lifecycle, confirmation, permit issuance, claim, replay rejection, and revocation-before-claim | Synthetic test evidence only; no customer data or provider execution |
| Node service tests | 51 Node tests passed on the latest verified commit | Passed in operational-service CI |
| Python contract tests | Prior run #189 passed 30 tests on Python 3.10 and 3.12 | Historical evidence for that commit only |
| Production deployment | No verified production D1 migration or Worker deployment | Not deployed |
| Independent evaluation | No independent pilot, security review, inter-rater study, or conformance report | Not performed |

## 3. Engineering corrections required before integration

### 3.1 Authority evidence is independent of the DPR submitter

A DPR is a submitted claim about authority, not proof that authority exists. The submitter-controlled authority_source.validation_status field must never be sufficient to authorize an action.

The evaluator now receives authority-validation state as a separate input. In a real service, that state must be loaded from an authenticated append-only authority-validation event and verified evidence. The runtime validator accepts only pending or invalid on submitted records and rejects a self-asserted validated value.

The Worker authorization route now loads this status from the append-only D1 validation-event table. Intake requires pending status, and the validation route requires a different API-key prefix from the DPR submitter. A unique index enforces one initial attestation per DPR. This is an authenticated organizational attestation, not automated proof that the referenced policy, contract, instruction, or signer evidence is genuine. Corrections and re-attestation are not supported by this candidate workflow.

### 3.2 Lifecycle events require deterministic state-machine enforcement

The current route enforces a restricted administrator-only event profile, allowed transitions, a 30-second future timestamp tolerance for occurrence time, and rejection of future-effective, backdated, duplicate, and correction events. Lifecycle principal actors are not accepted because a principal identity binding for that event channel is not implemented; principal-bound identity is implemented separately for confirmation. Transition validation reads event history before inserting and is not yet protected by a compare-and-swap lifecycle-head record or equivalent transaction-safe concurrency control. Concurrent state-changing requests therefore remain a release blocker. Equal effective timestamps and clock-source governance require additional normative definition.

Invalid or unverifiable lifecycle history must fail closed as DENY or INDETERMINATE under a documented rule. It must never silently become active.

### 3.3 Permit issuance and provider execution are separate controls

The Worker now issues a short-lived opaque token only when the persisted evaluator decision is ALLOW. The plaintext token is returned once; D1 stores its SHA-256 hash with organization, decision, action digest, and expiry. The claim route requires a delegate-bound API credential, reloads the current delegation chain, independent authority validation, lifecycle history, and principal confirmation, re-evaluates the stored action, then conditionally transitions the permit from ISSUED to CLAIMED and records append-only evidence in a D1 batch. A unique index prevents more than one claim event per permit. Revocation or failed revalidation changes an unclaimed permit to REVOKED; expiry changes it to EXPIRED. Clean-local migration application and Worker test coverage have passed in CI.

This is a pre-provider authorization claim, not provider mediation. The service does not submit an external action, prove that the caller used the exact claimed action, verify provider receipt, or reconcile provider outcomes. A timeout after provider submission must be OUTCOME_UNKNOWN until independently reconciled. The D1 batch and triggers are defense-in-depth; concurrency behavior still requires dedicated concurrent-request tests against the D1 runtime.

## 4. Required release gates

### Gate A — Repository integrity

- All Python and Node tests pass on supported versions.
- All four JSON Schemas validate against Draft 2020-12.
- Runtime validators have positive, negative, and boundary tests.
- All D1 migrations apply to a clean local database in CI.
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
- Execute dedicated concurrent-claim tests against D1; current route tests cover replay rejection and revocation-before-claim but do not prove simultaneous request serialization.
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

The branch is suitable for continued engineering and controlled technical review. The evaluator and synthetic demonstration are development assets, but authenticated persistence, integrated authorization, one-use permit enforcement, provider mediation, complete adversarial execution, and production deployment evidence remain outstanding.

The release decision must change only when test and deployment evidence is completed and retained against an immutable commit.

## Latest verified CI evidence

On commit `007d13d74f39cfc7fac56d0e09b179c309c272d9`, GitHub Actions operational-service workflow run [47425867239](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47425867239) completed successfully. The run passed candidate configuration validation, OpenAPI validation, all 39 Node tests, clean local application of the D1 migrations, the three-scenario synthetic sales demonstration, and Wrangler Worker dry-run bundling.

A subsequent commit `4b3772df36712d6e22aa2dd8124d4b0c3eafd75e` updated service documentation. Its operational-service workflow is running; its result must be checked before calling the latest branch head green.

This CI result proves the migration applies to a clean local D1 database and the Worker bundles. It does not prove the migration was applied to production D1, that the Worker was deployed, or that the extension is enforced by a live API.


### Latest branch-head service verification

The operational-service workflow [47426074108](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47426074108) completed successfully on commit `3511db6162b61b5f543d721b54c2ea4495b6d115`, the branch head at this update. All 39 Node tests passed; candidate configuration and OpenAPI validation passed; all D1 migrations applied to a clean local database; the synthetic sales demo passed; and the Wrangler dry-run bundle passed.

The sales fixture no longer contains the literal `GENERATED_AT_RUNTIME` action-digest placeholder. The runner computes the digest from the evaluated action and supplies it to the confirmation check.

The candidate-implementation workflow is separate and must still complete for full PR validation. No production D1 migration or deployment has occurred.


### Latest verification after independent-attestation fixture revision

Operational-service workflow [47426396549](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47426396549) completed successfully on commit `7fd25210a01925df894fdd3de4730c122e323847`. It passed all 39 Node tests, clean local D1 migrations, the synthetic sales demo, and Worker dry-run bundling.

The synthetic DPR now enters with `authority_source.validation_status = pending`. A separate synthetic authority-validation event records a distinct validator key prefix, evidence reference, validation basis, timestamp, and outcome. The demo runner derives the evaluator's validation-status input from that event and rejects a matching submitter/validator key prefix. This demonstrates the separation of submitted authority claims from a separate validation attestation; it does not establish a real authenticated validator identity or persisted production attestation.

The candidate-implementation workflow was cancelled during the sequence of branch updates and has not been confirmed green on this head. The operational-service workflow is green; full repository validation remains pending.


## 2026-12-04 — authenticated runtime workflow increment

The Worker now has authenticated, organization-scoped routes for:
- DPR submission as pending authority validation;
- DPR retrieval;
- separate authority attestation by a different API key;
- append-only lifecycle event ingestion with explicit administrator identity and lifecycle transition checks;
- authorization evaluation using DPR ancestry, stored authority attestations, and stored lifecycle events;
- immutable decision persistence.

The OpenAPI contract and validator include these routes. Scope separation is explicit. The action descriptor now requires the delegate identity to match the DPR delegate, and that identity is included in the canonical action digest. Lifecycle ingestion rejects principal-actor claims because principal-to-API-key identity binding is not implemented. It rejects future-effective/backdated/correction events and refuses activation after expiry.

The new route tests exercise a full synthetic sequence: create DPR, validate authority using a distinct key, append administrator activation, evaluate an action with matching delegate identity and action-bound confirmation, and persist an ALLOW decision. Negative tests cover self-validation, principal impersonation, missing authority attestation, expiry, body size, and Worker route/CORS dispatch.

**Critical boundary:** This increment does not issue an opaque permit token and does not invoke a provider. The decision response explicitly returns `execution_authority: NOT_ISSUED`. A persisted ALLOW is a governance evaluation record only. It must not be treated as permission to execute an external action.

### Verification

A previous workflow run on commit `9a80e88bdb4adc68a43e1129ec9912d1cbb51eef` completed configuration validation, OpenAPI validation, Node tests, clean-local D1 migrations, and the synthetic demo successfully; Worker dry-run bundling was still in progress at the last check. Subsequent changes added delegate-identity binding and expiry transition checks, so a fresh green run on the latest branch head remains required before treating the increment as fully verified.


## 8. Runtime API integration status

The Worker now dispatches the Trajectory Governance routes documented in the OpenAPI contract:

- `POST /v1/trajectory/delegations` — create pending DPR in the authenticated organization.
- `GET /v1/trajectory/delegations/{record_id}` — retrieve DPR and persisted governance evidence.
- `POST /v1/trajectory/delegations/{record_id}/authority-validation` — append one independent organizational attestation.
- `POST /v1/trajectory/delegations/{record_id}/lifecycle-events` — append administrator-authenticated lifecycle event.
- `POST /v1/trajectory/authorize` — load persisted evidence, evaluate, and persist an immutable decision.

The authorization endpoint issues a short-lived opaque permit only for ALLOW. The separate claim endpoint revalidates current state and consumes the permit once. A successful claim is a pre-provider control only: this service does not invoke the external provider or record provider outcome.


## 9. Principal confirmation and one-use permit workflow

The runtime now supports the following authenticated sequence:

1. Submit a DPR with authority status `pending`.
2. A distinct scoped validator records one append-only authority attestation.
3. An explicitly scoped administrator activates the DPR through a lifecycle event.
4. A delegate-bound API credential requests authorization. If the DPR requires human confirmation, the first decision is `REQUIRE_CONFIRMATION`.
5. A principal-bound credential (subject type and subject ID must match the DPR principal) confirms that exact decision. The server generates the confirmation timestamp; the client cannot submit a trusted confirmation object.
6. The delegate submits the same action and references the confirmation decision. The action digest includes delegate identity, action, target, recipient, purpose, consequence, and parameters.
7. An `ALLOW` decision persists with a short-lived opaque permit. Only its hash is stored. A single-use confirmation consumption record is committed with issuance.
8. The delegate-bound claim endpoint revalidates current persisted state and atomically consumes the permit. Replay, digest mismatch, expired permits, and revoked authority are rejected.

**No provider call is performed.** The API claim response reports `provider_execution: NOT_PERFORMED`. An integration must bind the claimed digest to the exact provider request and record provider submission and outcome in a separately verified execution adapter before this can be considered end-to-end execution governance.

### Latest branch-head CI evidence

Operational-service workflow run [47428967390](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47428967390) completed successfully on commit `0cca0e202d7d8a7d83c520bc9944507b8ed0f8d7`. Configuration validation, OpenAPI validation, all service tests, clean-local application of all D1 migrations, the synthetic sales demonstration, and Worker dry-run bundling all passed. A subsequent documentation-only update triggered fresh workflows; their final results are pending.

This verifies the candidate code and local D1 migration only. It does not mean the production database was migrated or the Worker was deployed. Production deployment remains gated on Cloudflare credentials, actual D1 database resolution, runtime issuer secrets, deployment variables, and a successful public smoke test.


## 9. Latest verified release checks

On commit `0cca0e202d7d8a7d83c520bc9944507b8ed0f8d7`:

- Operational-service workflow [47428967390](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47428967390) passed.
- Candidate-implementation workflow [47428967384](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47428967384) completed Python 3.12 successfully; Python 3.10 was cancelled during matrix execution and has been queued for a separate rerun.
- All 51 Node tests passed.
- Candidate configuration and OpenAPI validation passed.
- All committed D1 migrations applied to a clean local database.
- The synthetic sales demonstration passed.
- Wrangler dry-run bundling passed.

This is CI evidence for the repository commit. It is not production deployment evidence.

## 10. Remaining release blockers

1. **Lifecycle race safety:** lifecycle transition validation reads history and then appends an event. A concurrent revocation can race with permit claim revalidation. Add a transaction-safe lifecycle version/head mechanism and a true concurrent race test before consequential execution use.
2. **Provider mediation:** the service claims a permit but does not call or verify an external provider. The integrating executor must be constrained to the claimed digest, and provider outcomes must be recorded separately.
3. **Policy governance:** policy ID/version are caller-declared. A centrally administered, versioned policy registry is not implemented.
4. **Context constraints:** any DPR with context constraints is rejected because no trusted context-evidence registry exists.
5. **Independent assurance:** no external security review, full adversarial catalog execution, independent pilot, or conformance assessment has been completed.
6. **Production environment:** no production D1 migration, Worker deployment, issuer/key configuration verification, live smoke test, or operational incident/restore drill has been evidenced.
