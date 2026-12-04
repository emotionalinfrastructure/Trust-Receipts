# EII-TG-SCHEMA-AUDIT-001 — Trajectory Governance Schema Contract Audit

**Artifact ID:** EII-TG-SCHEMA-AUDIT-001  
**Version:** 0.1.0-candidate  
**Status:** Engineering audit; review and executable validation outstanding  
**Branch:** feature/trajectory-governance-extension-v0.1  
**Parent specification:** EII-TG-EXT-001 v0.1.0-candidate  
**Normative register:** EII-TG-REQ-001 v0.1.0-candidate  
**Test inventory:** EII-TG-TEST-001 v0.1.0-candidate (62 scenarios; none executed)

## 1. Purpose and boundary

This audit compares the four extension JSON Schema contracts with the parent specification and the current scenario inventory. It identifies structural gaps, semantic controls that cannot be established by JSON Schema alone, and test-oracle inconsistencies corrected during this work.

This is a source-level review. No JSON Schema validator, runtime, integration harness, or independent evaluator has been executed as part of this audit. The changes described below are committed candidate edits, not passing validation results.

## 2. Changes made during this audit

### 2.1 Lifecycle activation event

**Finding:** EII-TG-EXT-001 §4 defines lifecycle events as including activation. The lifecycle schema event_type enum previously allowed SUSPENDED, SUSPENSION_LIFTED, REVOKED, EXPIRY_OBSERVED, and CORRECTION_RECORDED, but omitted ACTIVATED.

**Disposition:** Added ACTIVATED to the event_type enum.

**Verification still required:** Confirm that activation is a valid state transition for the implementation, identify who may activate a grant, define whether issuance itself activates the grant or an explicit event is required, and test duplicate or out-of-order activation events.

### 2.2 Explicit context constraints in the DPR

**Finding:** EII-TG-EXT-001 §5.3 requires scope evaluation across action, resource, purpose, recipient, consequence, time, and material context. The DPR scope schema represented action, resource, recipient, and consequence, while purpose and time were represented elsewhere. It had no explicit structured representation for material context constraints.

**Disposition:** Added `scope.context_constraints` as a required array of versioned constraint references. An empty array explicitly declares that no additional context constraints are attached to the grant. Each entry is a stable reference token; the referenced constraint definition and evaluator remain outside this schema.

**Compatibility note:** This changes the candidate v0.1 DPR schema contract. Existing candidate fixtures or consumers that omit `context_constraints` must be updated before any controlled baseline is declared. This is not a change to the AI Trust Receipt v0.1.1 core schema.

**Verification still required:** Define the context-constraint reference namespace, versioning and resolution rules, evaluation semantics, missing-reference behavior, and adversarial tests for satisfied, unsatisfied, unavailable, and contradictory context.

## 3. Cross-contract findings requiring design decisions

| ID | Finding | Risk | Required disposition |
|---|---|---|---|
| SA-001 | Authorization Decision schema previously permitted ALLOW without a permit. | A consumer could confuse an evaluation result with a final execution permit. | **Addressed in candidate schema:** ALLOW now requires a non-null permit object. Runtime permit validation remains outstanding. |
| SA-002 | Authorization Decision schema previously permitted ALLOW without execution-boundary revalidation. | The contract did not structurally demonstrate the §6.4 revocation check. | **Addressed in candidate schema:** ALLOW now requires revalidation with required=true, performed=true, and revocation_state=clear. Runtime truth of that assertion remains unverified. |
| SA-003 | Authorization Decision schema previously duplicated single-use semantics at the root and permit level. | Duplicate fields could diverge. | **Addressed in candidate schema:** removed the root single_use field; the permit object is the authoritative single-use declaration. |
| SA-004 | `confirmation_reference` is optional and is not structurally bound to an action digest. | The schema alone cannot demonstrate action-bound human confirmation. | Define a confirmation artifact containing action digest, confirmer identity/reference, timestamp, expiry, and relevant policy reference; enforce linkage at runtime. |
| SA-005 | DPR `parent_delegation` is optional without a conditional requirement when the grant is delegated. | A delegated grant may be structurally accepted without a parent reference. | Add a discriminator or semantic validator that requires parent provenance when the authority source is parent_delegation. |
| SA-006 | DPR allows `authority_source.validation_status` values pending, invalid, and not_applicable. | Schema validity may be mistaken for an active, authoritative grant. | Runtime must reject or mark non-authoritative pending/invalid records; define permitted not_applicable use by source type. |
| SA-007 | DPR permits a null `expires_at`. | An indefinite grant may have no bounded temporal end. | Define whether indefinite grants are permitted, which profiles may issue them, and what additional review or revocation controls apply. |
| SA-008 | Consequence classes C0–C3 appear in the DPR schema but are not defined in the parent specification. | Implementations may assign incompatible meanings to consequence ceilings. | Publish a normative taxonomy or require each profile to define and version its taxonomy. |
| SA-009 | The context constraint array contains references, but the referenced constraint language and evaluator are not standardized. | Different implementations may interpret the same reference differently or fail open on unresolved references. | Define namespace, version, resolution, evaluation, and fail-closed behavior. |
| SA-010 | Lifecycle schema supports event shape but cannot enforce append-only storage, legal event ordering, or revocation propagation. | Structurally valid events may be replayed, reordered, overwritten, or ignored. | Implement immutable persistence, sequence/chain integrity, transition validation, and parent-child propagation tests. |
| SA-011 | Execution Outcome schema correctly separates status from verification_status, but earlier catalog expected-result labels mixed these concepts. | Tests could pass against non-existent enum values or conflate authorization with execution. | Test catalog updated to assert schema status and verification_status separately for the affected execution cases. |
| SA-012 | JSON Schema date-time format checks may be annotation-only unless validator format assertion is enabled. | Invalid timestamps may pass a validator configured only for format annotation. | Pin validator behavior and explicitly enable format assertion; add invalid date-time fixtures. |

## 4. Test-oracle corrections made

The following catalog corrections are committed:

- **EXE-033:** Provider timeout after submission now expects execution status OUTCOME_UNKNOWN with verification_status pending, rather than retroactively changing authorization to INDETERMINATE.
- **EXE-034:** Authoritative completion evidence now expects status EXECUTED and verification_status verified.
- **EXE-035:** Ambiguous provider status after submission now expects OUTCOME_UNKNOWN and verification_status unverified.
- **EXE-036:** Failed execution now uses the schema status EXECUTION_FAILED.
- **EXE-039:** Partial execution now uses the schema status PARTIALLY_EXECUTED.
- **EXE-040:** Reframed as a pre-execution provider request targeting a resource outside scope. If a provider has already executed beyond scope, that is an incident/outcome discrepancy, not a DENY decision.
- **TMP-019:** Same-operation idempotent retry now asserts preservation of operation identity and no duplicate side effect or fresh permit; it no longer treats the retry as an ordinary new ALLOW.

These are expected test oracles only. All catalog entries remain NOT_EXECUTED.

## 5. Scenario inventory status

The catalog now contains 62 scenarios:

| Group | Scenario count |
|---|---:|
| Delegation integrity | 10 |
| Temporal integrity | 10 |
| Scope integrity | 12 |
| Execution integrity | 10 |
| Evidence integrity | 10 |
| Lifecycle integrity | 6 |
| Other evidence / contestation | 4 |
| **Total** | **62** |

The group labels above are a planning classification; case IDs and domains remain the authoritative catalog fields. The count of scenarios is not the count of automated tests. A single scenario may require multiple structural, semantic, stateful, or integration tests.

Every case remains `NOT_EXECUTED`. The separate v1.1 target of 60 tests (48 new plus 12 legacy) still requires a formal reconciliation plan.

## 6. Verification plan

The next validation work must be performed in this order:

1. Pin a JSON Schema Draft 2020-12 validator and enable format assertions.
2. Validate all four schema files against the Draft 2020-12 meta-schema.
3. Create at least one valid positive fixture for each record type.
4. Create negative fixtures for missing required fields, unknown properties, invalid enums, invalid timestamps, malformed digests, and conditional constraints.
5. Add semantic validators for parent-child scope intersection, authority-source validity, context-reference resolution, consequence taxonomies, temporal ordering, lifecycle state, and action-bound confirmation.
6. Add authorization decision tests proving that final execution cannot proceed without current revalidation and an action-bound permit.
7. Add execution-provider tests for timeout, idempotency, partial execution, and outcome reconciliation.
8. Retain reproducible results with commit SHA, validator/runtime versions, fixture digests, command, expected/observed result, and artifacts.
9. Conduct independent reproduction separately from developer-run tests.

## 7. Acceptance gate

No schema package may be called validated until all four schemas pass the selected validator, positive and negative fixtures are retained, cross-record semantics are tested, and the candidate changes are reviewed for compatibility. No runtime conformance claim may be made solely from schema validation.

## 8. Current determination

**DETERMINATION: CANDIDATE SCHEMA AND CATALOG CONTRACT SUITE PASSES CI; RUNTIME CONFORMANCE NOT ESTABLISHED.**

Two direct specification-to-schema omissions have been corrected in the candidate branch: activation event representation and explicit context-constraint references. The 30-test contract suite passed on Python 3.10 and 3.12 in run #189. The 62 adversarial scenarios remain NOT_EXECUTED. Remaining cross-contract findings require design decisions or runtime controls; no independent evaluation or extension conformance claim is supported.


## 9. Authorization decision contract tightening

The authorization-decision schema has been revised so that:
- An ALLOW decision MUST include a non-null permit object.
- An ALLOW decision MUST include revalidation with `required=true`, `performed=true`, and `revocation_state=clear`.
- DENY, REQUIRE_CONFIRMATION, and INDETERMINATE decisions cannot carry an execution permit.
- The redundant root-level `single_use` field has been removed; single-use is expressed by the permit object.

This adopts a strict interpretation: **ALLOW in this record means execution-bound authorization, not merely a preliminary eligibility assessment.** If the implementation needs a preflight result, it must represent that as a distinct stage or record rather than a final ALLOW permit.

The Python contract suite has been revised to include negative tests for missing permits, missing revalidation, unperformed revalidation, unknown revocation state, and permits attached to non-ALLOW decisions. It also checks the new context_constraints requirement, activation event, 62-scenario catalog integrity, canonical mappings, and execution-outcome vocabulary. The first two CI executions each ran 30 tests with 29 passing and one catalog result-kind classification failure. Both classification defects were corrected. Run #189 then completed successfully on Python 3.10 and Python 3.12; the schema validation, contract suite, conformance-vector, example-receipt, and release-verification steps passed. Browser/Python digest parity was skipped in the Python 3.10 job and passed in the Python 3.12 job.

**Observed CI evidence:** GitHub Actions run #182 executed the updated contract suite on Python 3.12. JSON parsing and schema meta-validation steps completed successfully. The suite ran 30 tests: 29 passed and one failed because LFC-054 was classified as an evidence case while its execution flag was intentionally false. The scenario is a lifecycle correction event; its catalog classification was corrected to `result_kind=lifecycle` in commit `ecb759f1c747775c33adb45c88daf70795ad3038`. A second run (#184) on that correction then exposed the same classification defect in EVD-060, which was also incorrectly categorized as an evidence result despite being a non-executing lifecycle-correction test. It was reclassified as `result_kind=lifecycle` in commit `d67bdd957cd8103a07fe71133606cab91d256de3`. Run #185 was cancelled before test execution while subsequent PR updates were being processed. The corrected catalog was subsequently validated in run #189, which completed successfully on Python 3.10 and Python 3.12. Those earlier classification failures were corrected in the branch; run #189 is the successful verification checkpoint.


## 10. Verified CI checkpoint

**GitHub Actions run:** #189  
**Run ID:** 47417663832  
**Result:** SUCCESS  
**Test matrix:** Python 3.10 and Python 3.12

Observed completed steps:
- Reference implementation installation: passed on both versions.
- Machine-readable contract parsing: passed on both versions.
- Trajectory Governance schema and fixture validation: passed on both versions.
- Contract test module: passed on both versions.
- Conformance vectors: passed on both versions.
- Example receipt verification: passed on both versions.
- Release verification reproduction: passed on both versions.
- Browser/Python digest parity: skipped in Python 3.10 job; passed in Python 3.12 job.

The suite contains 30 contract tests. These tests validate schema contracts, selected positive/negative record fixtures, and catalog integrity. They do **not** execute all 62 adversarial scenarios, which remain an inventory marked NOT_EXECUTED.

**Updated determination:** Candidate schema and catalog contract suite passes CI on Python 3.10 and 3.12. Runtime extension implementation, full adversarial scenario execution, independent evaluation, and conformance remain outstanding.
