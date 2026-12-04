# EII-TG-RUNTIME-001 — Semantic Authorization Evaluator

**Artifact ID:** EII-TG-RUNTIME-001  
**Version:** 0.1.0-candidate  
**Status:** Implementation candidate; not yet runtime-integrated  
**Implementation:** `service/src/trajectory-authorization.mjs`  
**Tests:** `service/test/trajectory-authorization.test.mjs`

## 1. Purpose and boundary

This module is the first executable semantic layer for the Trajectory Governance extension. It evaluates a proposed action against an immutable Delegation Provenance Record (DPR), supplied lifecycle events, supplied parent DPRs, scope restrictions, context-constraint results, confirmation evidence, and an identified policy version.

The module is deliberately not described as an execution gateway. It does not retrieve authoritative records from D1, authenticate event issuers, verify DPR signatures, persist lifecycle events through application routes, issue an opaque bearer capability, atomically reserve a one-use permit, or call an external provider. A candidate D1 migration now defines append-only DPR, lifecycle-event, and decision tables plus constrained permit state and permit-event tables; the migration has not yet been applied or exercised against a D1 database. Its `permit_id` is an identifier, not a credential. An ALLOW result is eligible for a subsequent permit-issuance step only after the calling runtime has completed authoritative revalidation and persistence.

The module therefore MUST NOT be used as the sole control preventing an external action until the runtime integration described in Section 8 is implemented.

## 2. Evaluator contract

The exported function is:

`evaluateTrajectoryAuthorization({ record, ancestors, lifecycleEvents, action, contextConstraintResults, confirmation, policy, now, permitTtlSeconds, decisionId, permitId })`

### Inputs

- `record`: the DPR under evaluation.
- `ancestors`: parent DPRs ordered from root to immediate parent.
- `lifecycleEvents`: append-only lifecycle events available to the evaluator.
- `action`: action identifier, action type, target, recipient, purpose code, consequence class, and material parameters.
- `contextConstraintResults`: results keyed by the exact context-constraint reference in the DPR.
- `confirmation`: optional confirmation evidence bound to the computed action digest and recipient.
- `policy`: required policy identifier and version.
- `now`: evaluation timestamp; injectable for deterministic tests.
- `permitTtlSeconds`: requested permit metadata lifetime, capped by the evaluator at 300 seconds and by DPR expiry.

### Output

The result contains:
- A schema-shaped authorization-decision record.
- A SHA-256 request digest over the DPR identifier and material action descriptor.
- A permit identifier when the decision is ALLOW.
- `permit_issuance_eligible`, which indicates only that the semantic checks passed and permit metadata was constructed.

It does not assert that an external action is executable, that a permit has been durably reserved, or that execution occurred.

## 3. Implemented semantic checks

The current evaluator implements:

1. DPR type/version, principal/delegate presence, and validated authority-source status.
2. Lifecycle state evaluation for activation, suspension, reinstatement, revocation, expiry observation, and effective/expiry timestamps.
3. Parent-chain reference and delegator continuity.
4. Explicit subdelegation permission and maximum depth.
5. Child scope narrowing across actions, resources, recipients, consequence ceiling, and inherited deny restrictions.
6. Inheritance of purpose, temporal bounds, permitted delegate types, human-confirmation requirements, and data-reuse/onward-disclosure restrictions.
7. Exact action, resource, purpose, recipient, and consequence checks, with explicit deny-overrides.
8. Context-constraint handling: unsatisfied constraints deny; missing, unavailable, or unknown results produce INDETERMINATE unless a separate known disqualifying condition requires DENY.
9. Human confirmation binding to the computed action digest, recipient, confirmation reference, and a parseable confirmation timestamp.
10. Policy identifier/version presence.
11. Action-bound request digest and short-lived, single-use permit metadata.

## 4. Decision precedence

The evaluator applies these principles:

- A known disqualifying condition produces DENY even when other evidence is unavailable.
- Missing or unverifiable evidence without a known disqualifying condition produces INDETERMINATE.
- Missing action-bound confirmation produces REQUIRE_CONFIRMATION only when the other evaluated conditions would otherwise permit the action.
- ALLOW is emitted only when the checks pass and permit metadata has a non-empty validity interval.
- Non-ALLOW decisions contain no permit.

The evaluator distinguishes a revoked delegation from other lifecycle failures in its reason codes. The authorization-decision schema's `revalidation.revocation_state` is `clear` only for an active supplied lifecycle state, `revoked` only for an observed revocation, and `unknown` for other non-active or unestablished states.

## 5. Parent-child semantics

The current implementation treats the supplied ancestor list as root-to-immediate-parent order. Each parent must be active in the supplied lifecycle event set, and the child's parent reference and delegator identity must match the adjacent parent record.

The child must not:
- Add actions, resources, or recipients outside the parent's allowed sets; it may add further restrictive context constraints but may not remove parent constraints.
- Exceed the parent's consequence ceiling.
- Remove parent-denied actions, resources, or recipients from its own deny set.
- Change the inherited purpose code.
- Begin before the parent becomes effective or outlive a finite parent expiry.
- Use a delegate type excluded by the parent's subdelegation profile.
- Weaken human-confirmation, data-reuse, or onward-disclosure restrictions.

This is a deliberately strict exact-match profile. Wildcard resource semantics, policy-expression languages, and purpose hierarchies are not implemented.

## 6. Candidate regression tests

The test file contains 17 deterministic cases covering:
- An in-scope ALLOW and permit metadata.
- Explicit deny-overrides.
- Resource-scope denial.
- Consequence-ceiling denial.
- Missing activation evidence.
- Revocation.
- Unverifiable and unsatisfied context constraints.
- Action-digest and recipient-bound confirmation.
- Missing parent DPR.
- Child scope expansion.
- Inherited confirmation restriction.

These tests are authored but have not yet been executed in CI. They MUST NOT be counted as passing tests until a workflow run reports success.

## 7. Known limitations

The module does not yet establish:
- Cryptographic authenticity or trusted provenance of DPRs and lifecycle events.
- Schema validation of every supplied object at this function boundary.
- Completeness or freshness of the supplied lifecycle-event set.
- Atomicity between the last revocation check and an external provider operation.
- Durable single-use permit reservation or replay prevention.
- D1 append-only storage or database-enforced immutability.
- Distributed revocation propagation or offline-system behavior.
- A normative C0–C3 consequence taxonomy.
- A standard context-constraint registry or evaluator.
- A trusted time source or clock-drift tolerance.

A caller must not translate a module result directly into an external side effect.

## 8. Required runtime integration sequence

The next implementation increment must integrate this evaluator into the existing service without creating a parallel authorization stack:

1. Apply and verify the candidate D1 migration `service/migrations/0002_trajectory_governance.sql`; confirm the append-only triggers and permit state-transition constraints on the target D1/SQLite runtime.
2. Add authenticated write/read routes and schema validation for DPR and lifecycle event ingestion.
3. Load the DPR chain and all relevant lifecycle events from D1 at decision time; verify authority provenance and event authenticity according to a declared trust profile.
4. Invoke the semantic evaluator and persist the immutable authorization decision.
5. For ALLOW only, create a high-entropy opaque permit token, store only its hash, bind it to the decision ID and request digest, and atomically claim the one-use state before any provider operation.
6. Add a pre-provider execution authorization endpoint or adapter that re-reads current lifecycle/revocation state and atomically claims the permit before the provider call.
7. Make the provider adapter record execution outcomes separately. A timeout after submission must become OUTCOME_UNKNOWN until reconciled; it must not be rewritten as an authorization denial.
8. Add concurrency, replay, revocation-race, and provider-timeout integration tests before claiming runtime enforcement.

Where the external provider does not support an atomic authorization-and-execution operation, the remaining TOCTOU window must be documented. A finalization endpoint that receives a result after execution is not a substitute for the pre-provider execution boundary.

## 9. Claim boundary

At this version, the repository contains a semantic evaluator implementation candidate and an authored regression-test suite. It does not yet contain a complete Trajectory Governance runtime. No extension-conformance, certification, independent-evaluation, or production-enforcement claim is supported by this artifact alone.


## 10. Persistence migration addendum

A candidate D1 migration, `service/migrations/0002_trajectory_governance.sql`, now defines:
- `trajectory_dprs` with immutable-record triggers and a parent-record foreign key.
- `trajectory_lifecycle_events` with append-only update/delete protection.
- `trajectory_authorization_decisions` with append-only update/delete protection.
- `trajectory_permits` storing only a token hash, action digest, expiry, and constrained one-way state.
- `trajectory_permit_events` with append-only update/delete protection.

The permit state is intentionally operational rather than append-only: an ISSUED permit can transition once to CLAIMED, REVOKED, or EXPIRED. A CLAIMED permit cannot return to ISSUED. The schema also prevents mutation of permit identity, token hash, action binding, issue time, expiry, and claimed timestamp except for the one allowed claim transition.

**Migration status:** committed but not yet applied to a D1 database or tested against the production Cloudflare D1 runtime. SQL triggers are defense-in-depth; application authorization, transaction boundaries, and provider mediation remain necessary.


### Additional regression coverage

The suite now also covers future-dated confirmation rejection, incomplete multi-level parent chains, additive child context restrictions, and propagation of parent revocation into the decision's revocation-state field.

## Engineering addendum — trusted authority validation input (2026-12-04)

The evaluator no longer treats the submitted DPR's own `authority_source.validation_status` field as sufficient proof of authority. It accepts a separate `authorityValidationStatuses` map keyed by DPR record ID. The caller must derive this map from independently authenticated and persisted authority-validation evidence. Missing or pending status yields `INDETERMINATE`; an independently established invalid status yields `DENY`.

A runtime structural validator was added for DPR and lifecycle-event submissions. It rejects submitter-supplied `validated` status and requires pending or invalid at intake. Tests cover the synthetic sales fixture, unsupported properties, required evidence references, and revocation actor class.

**Important limitation:** The separate map is only a function input in this candidate. There is no authenticated API route, trusted D1 read path, or role-separated authority-validation workflow yet. A caller that can directly invoke the evaluator and fabricate the map can still influence the result. This module is not an authorization boundary until integrated behind authenticated service code that loads the map from trusted persistence.

A synthetic sales demonstration dataset and executable runner were added. It covers an in-scope action after action-bound confirmation, an external-recipient denial, and a revoked-delegation denial. It does not call the Worker API, write D1 records, issue a bearer token, or call a provider.

The service CI workflow now includes:
- Node service tests;
- local D1 migration application to a clean database;
- the synthetic Trajectory Governance demo;
- Wrangler dry-run bundling.

The latest completed workflow before the RFC 3339 validator correction exposed two validator fixture failures. The correction is committed, but the resulting CI run must pass before these new checks can be reported as green.
