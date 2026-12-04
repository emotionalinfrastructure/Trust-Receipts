# Emotional Infrastructure™ — Trajectory Governance Technical Brief

**Version:** 0.1 candidate  
**Audience:** enterprise AI platform, security, risk, and governance teams  
**Status:** working engineering candidate; not a production service or certified control  
**Evidence commit:** `0db1dd6be765c1f8324684ecab23feec85c1fcf3`  
**Verified workflow:** [Operational service 47433082138](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47433082138) · [Candidate implementation 47432070373](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47432070373)

## Executive summary

Trajectory Governance is an authorization control layer for AI-mediated actions performed under delegated authority. It makes the authority chain, permitted scope, current lifecycle state, human confirmation, and action identity explicit before a downstream system proceeds.

The implementation separates an authorization decision from execution. An `ALLOW` decision can issue a short-lived opaque permit. A delegate-bound claim request reloads the delegation chain and current authority/lifecycle evidence, revalidates the exact action digest, checks immutable lifecycle-version bindings, and conditionally consumes the permit once.

A successful claim is a **pre-provider authorization result**. It is not evidence that a provider received or completed the action.

## Governance problem addressed

Agentic systems can act with delegated authority that changes over time. A role, API key, or initial approval alone does not establish that a particular action remains within the principal's authority at the point of use.

Trajectory Governance addresses five control questions:

1. **Who delegated authority?** The Delegation Provenance Record (DPR) identifies the principal, delegate, authority source, purpose, temporal bounds, and scope.
2. **Was the authority independently validated?** A separate authenticated validator records an organizational attestation; the submitter cannot self-validate.
3. **Is the delegation still active?** Administrator-authorized lifecycle events record activation, suspension, reinstatement, revocation, and expiry observation.
4. **Does this exact action fit?** The evaluator checks the delegation chain, action, resource, purpose, recipient, consequence ceiling, and relevant confirmation requirements.
5. **Can the same authorization be reused?** A one-use permit is bound to the canonical action digest and every DPR lifecycle version in the chain. Claim-time D1 conditions reject stale lifecycle state, replay, and duplicate active/claimed permits.

## Demonstrated control path

The authenticated local-D1 demonstration executes this sequence:

| Stage | Evidence/result |
|---|---|
| DPR intake | Authenticated, organization-scoped record persisted as pending |
| Authority attestation | Separate validator credential and evidence reference |
| Lifecycle activation | Administrator-bound event; versioned lifecycle head advances |
| Initial authorization | `REQUIRE_CONFIRMATION` when the action requires principal approval |
| Principal confirmation | Server-timestamped event bound to decision, action digest, recipient, and principal identity |
| Re-authorization | `ALLOW`; opaque one-use permit issued and token hash persisted |
| Concurrent claim | Exactly one HTTP `201` and one HTTP `409` for two simultaneous claims |
| Duplicate action | Repeated authorization for the same organization-scoped action digest returns `409 ACTION_PERMIT_ALREADY_ISSUED` |
| Provider boundary | `provider_execution: NOT_PERFORMED` |

## Reproducible CI evidence

Operational-service workflow [47433082138](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47433082138) completed successfully on the evidence commit. It passed:

- **63 Node service tests; 0 failures.**
- Candidate configuration and OpenAPI validation.
- All D1 migrations through `0008` applied to a clean local D1 database.
- Authenticated Worker integration against local D1.
- Concurrent one-use permit claim with exactly one winner.
- Duplicate action-digest permit rejection.
- One-time bootstrap consumption and concurrent bootstrap replay rejection.
- Scoped API key creation, inventory, and revocation against local D1, including backup-admin retention and final-admin revocation protection.
- Three deterministic evaluator scenarios: **3 passed, 0 failed**.
- Machine-readable CI evidence artifact upload.
- Wrangler Worker dry-run bundling.

The Python reference workflow [47432916301](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47432916301) passed on Python 3.10 and 3.12, including schema/fixture validation, unit tests, conformance vectors, example receipt, and release verification; browser/Python digest parity passed on Python 3.12.

### Evaluator demonstration outputs

The sales evaluator dataset is explicitly synthetic. It contains no real people, organizations, customers, or production systems.

| Scenario | Expected | Observed | Action digest |
|---|---|---|---|
| In-scope reviewed draft | ALLOW | ALLOW | `sha256:a6c4d3003a490b33fb0d3a086a834c7dd032e4ea3cb239505cf12f1f34fbec45` |
| External publication attempt | DENY | DENY | `sha256:3ec7994cd1177584d43954684c65eeb89e995c11364c62b062c8c264c0471c9c` |
| Revoked delegation | DENY | DENY | `sha256:d23c999a915ad38cfa04533bd01e2f3414efd9c74e22b050ca4dbaebf3e0fb74` |

The CI artifact `trajectory-governance-evidence-5b9be697f1c9782eb9a6edbd5865159f2ef179f0` (artifact ID `15892229189`) contains:
- `trajectory-sales-demo-report.json` — expected/observed decisions, reason codes, and canonical digests.
- `trajectory-d1-integration-report.json` — authenticated route and local-D1 integration results, including claim statuses `[201, 409]`.

The artifact is retained by GitHub Actions for 90 days. The D1 report explicitly records concurrent claim statuses `[201, 409]`, duplicate authorization status `409` with error `ACTION_PERMIT_ALREADY_ISSUED`, and `provider_execution: NOT_PERFORMED`.

## What is implemented

- One-time bootstrap credential consumption, followed by scoped organization API-key creation, inventory, and revocation; the final active admin credential is protected from revocation.
- Authenticated organization-scoped DPR intake and retrieval.
- Separate authority-validation credential and append-only attestation.
- Administrator-bound lifecycle event ingestion.
- Per-DPR lifecycle-head compare-and-swap, committed atomically with event insertion.
- Principal-bound confirmation, bound to the pending decision and exact action digest.
- Immutable confirmation-consumption evidence.
- Semantic authorization over parent-child scope, action/resource/purpose/recipient/consequence, temporal bounds, and lifecycle.
- Short-lived opaque permit issuance only for `ALLOW`; only token hashes are stored.
- Immutable lifecycle-version bindings for every DPR in the delegation chain.
- Conditional one-use claim, replay rejection, and duplicate action-digest reservation.

## Explicit limitations

This is not yet a production consequential execution gateway.

- **No production deployment:** no production D1 migration, Worker deployment, or public smoke test has occurred.
- **No provider mediation:** the service does not submit the action to an external provider, prove that the caller submitted the exact claimed action, verify provider receipt, or reconcile provider outcomes.
- **No authoritative policy registry:** policy identifiers and versions are caller-declared; central policy administration and signed policy versioning are not implemented.
- **No cryptographic authority-source verification:** independent authority validation is an authenticated organizational attestation with an evidence reference and written basis.
- **Context constraints:** constrained DPRs fail closed because a trusted context-evidence registry is not implemented.
- **Lifecycle gaps:** lifecycle event actors are administrator-only; principal-signed lifecycle events and correction/supersession workflows are not implemented.
- **Adversarial inventory:** all 62 catalogued adversarial scenarios remain `NOT_EXECUTED`. The 63 Node tests and three sales scenarios do not substitute for full catalog execution.
- **Administrative recovery:** bootstrap is database-enforced single-use and API keys can be created, inventoried, and revoked with scoped credentials. There is no automated break-glass recovery path if all administrative keys are lost.
- **Independent assurance:** no external security review, pilot, inter-rater evaluation, certification, or conformance assessment has occurred.

## Technical demonstration runbook

See [Trajectory Governance Sales Demonstration Runbook](TRAJECTORY_GOVERNANCE_SALES_DEMO_RUNBOOK_v0.1.md) for local setup, the synthetic evaluator demonstration, the authenticated local-D1 workflow, expected HTTP outcomes, and production launch prerequisites.

**Permitted sales statement:** the candidate demonstrates a tested, authenticated, local-D1 pre-provider authorization and one-use permit-claim workflow.

**Not supported:** claims of production deployment, provider-enforced execution, customer use, regulatory compliance, certification, or independent conformance.
