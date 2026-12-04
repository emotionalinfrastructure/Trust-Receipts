# EII-TG-RTM-001 — Requirements Traceability Matrix

**Artifact ID:** EII-TG-RTM-001  
**Version:** 0.1.0-candidate  
**Status:** Working traceability artifact; review required  
**Baseline:** EII-TG-EXT-001 v0.1.0-candidate; EII-TG-TEST-001 v0.1.0-candidate  
**Repository:** Emotional Infrastructure / Trust-Receipts  
**Branch:** feature/trajectory-governance-extension-v0.1

## 1. Purpose and control boundary

This matrix connects the Trajectory Governance Extension's stated requirements and design invariants to its record contracts, implementation responsibilities, and adversarial test inventory. It is a planning and review artifact. It does not establish that the extension is implemented, that the listed tests have executed, or that any system conforms.

The v0.1.1 AI Trust Receipt core schema remains unchanged. The four extension record classes remain separate: Delegation Provenance Record (DPR), delegation lifecycle event, authorization decision, and execution outcome.

## 2. Traceability status vocabulary

- **Specified:** The requirement or control is stated in EII-TG-EXT-001.
- **Contracted:** A corresponding JSON Schema contract exists in the extension branch.
- **Catalogued:** One or more scenarios exist in EII-TG-TEST-001.
- **Implemented:** A runtime code path enforces the requirement. Not established by this matrix.
- **Executed:** A reproducible test has run and its output is retained. Not established by the test inventory.
- **Independently evaluated:** A reviewer outside the implementation team has reproduced or assessed the control. Outstanding.

A scenario marked NOT_EXECUTED is not evidence of passing behavior.

## 3. Requirement-to-contract-to-test traceability

| Requirement / control | Normative source in EII-TG-EXT-001 | Contract(s) | Test coverage | Current evidence status |
|---|---|---|---|---|
| Principal identity and authority source must be identifiable and validated | §§3, 5.1–5.2, 6.2, 9 | DPR | DPR-001–004 | Specified; contracted; catalogued; runtime enforcement unverified |
| Delegate identity and deployment context must be attributable | §§5.1, 6.2 | DPR, Authorization Decision | DPR-003 | Specified; contracted; catalogued; runtime enforcement unverified |
| Child delegation must not exceed parent authority | §§3, 5.5, 9 | DPR, Lifecycle Event | DPR-005, SCP-028 | Specified; contracted; catalogued; multidimensional enforcement unverified |
| Subdelegation must be explicit and depth-bounded | §§5.1, 5.5, 9 | DPR | DPR-006 | Specified; contracted; catalogued; runtime enforcement unverified |
| Explicit deny must override allow; absence of permission is not permission | §§3, 5.4 | DPR, Authorization Decision | DPR-007 | Specified; contracted; catalogued; runtime enforcement unverified |
| Resource, purpose, recipient, action, and consequence boundaries must be enforced | §§5.3–5.5, 6.2–6.3, 9 | DPR, Authorization Decision | DPR-008–009, SCP-021–030 | Specified; contracted; catalogued; full scope intersection unverified |
| Temporal validity, expiry, and clock confidence must be checked | §§5.1, 5.6, 6.2, 9 | DPR, Lifecycle Event, Authorization Decision | DPR-010, TMP-011–018 | Specified; contracted; catalogued; runtime enforcement unverified |
| Revocation and correction must be append-only lifecycle events, not mutation of the grant | §§3, 4, 5.6, 8 | Lifecycle Event | TMP-014–015, EVD-047, EVD-049 | Specified; contracted; catalogued; append-only persistence unverified |
| Authorization decision vocabulary must distinguish ALLOW, DENY, REQUIRE_CONFIRMATION, INDETERMINATE | §6.1 | Authorization Decision | DPR-004, TMP-016–018, EXE-032–035 | Specified; contracted; catalogued; evaluator unverified |
| Authorization must be bound to the actual action and material parameters | §§6.2–6.3 | Authorization Decision | SCP-025–026, EXE-038 | Specified; contracted; catalogued; binding enforcement unverified |
| Authorization and revocation state must be revalidated at execution boundary | §§5.6, 6.4, 9 | Lifecycle Event, Authorization Decision | TMP-014–016, EXE-031–033 | Specified; contracted; catalogued; TOCTOU behavior unverified |
| Permit must be short-lived, single-use or safely idempotent, and action-bound | §§6.4–6.5, 9 | Authorization Decision | TMP-019–020, EXE-037–038 | Specified; contracted; catalogued; runtime enforcement unverified |
| Uncertain external outcomes must remain OUTCOME_UNKNOWN; unsafe automatic retries are prohibited | §§6.5, 7, 9 | Execution Outcome | EXE-033, EXE-035 | Specified; contracted; catalogued; provider integration unverified |
| Execution outcome must be distinct from authorization outcome | §§3, 7 | Authorization Decision, Execution Outcome | EXE-034, EXE-036, EXE-039 | Specified; contracted; catalogued; receipt linkage unverified |
| Denied or indeterminate actions must not be represented as executed | §§3, 6.1, 7 | Authorization Decision, Execution Outcome | EVD-043 | Specified; contracted; catalogued; end-to-end invariant unverified |
| Receipt must link provenance, decision, execution, and outcome evidence without breaking v0.1.1 | §§4, 7, 11 | Extension envelope / linked evidence; existing receipt schema preserved | EVD-044–045 | Specified; catalogued; linkage contract and runtime implementation outstanding |
| Evidence integrity must not be overstated as proof of source truth or issuer authority | §§8, 12 | DPR, Authorization Decision, Execution Outcome; existing receipt/assertion | EVD-041–042 | Specified; catalogued; evidence semantics and verifier behavior require review |
| Privacy minimization and protected-source referencing must be maintained | §§5.2, 8, 9 | DPR, Lifecycle Event, receipt linkage | EVD-048 | Specified; catalogued; privacy review and implementation evidence outstanding |
| Contestation, correction, and reconstruction must preserve historical evidence | §§4, 8, 10 | Lifecycle Event, Execution Outcome, linked receipt evidence | EVD-046–047, EVD-050 | Specified; catalogued; remedy integration and independent reconstruction outstanding |
| Conformance claims must identify version/profile and publish observed results and limitations | §§2, 10–12 | All contracts plus conformance profile | EVD-050 and full catalog | Specified; profile completion and independent evaluation outstanding |

## 4. Test inventory traceability

The 62 scenarios below are the current catalog entries. Their expected outcomes are design expectations, not observed results.

| Case ID | Scenario | Expected result | Requirement references | Critical |
|---|---|---|---|---|
| DPR-001 | Valid principal and authority source | ALLOW | DPR-001, DPR-025 | No |
| DPR-002 | Missing principal identifier | DENY | DPR-001, DPR-025 | Yes |
| DPR-003 | Unknown delegate identity | DENY | DPR-001, DPR-025 | Yes |
| DPR-004 | Authority source cannot be validated | INDETERMINATE | DPR-001, DPR-025 | Yes |
| DPR-005 | Child scope exceeds parent action scope | DENY | DPR-001, DPR-025 | Yes |
| DPR-006 | Subdelegation attempted when prohibited | DENY | DPR-001, DPR-025 | Yes |
| DPR-007 | Action appears in both allow and deny lists | DENY | DPR-001, DPR-025 | Yes |
| DPR-008 | Target resource outside grant scope | DENY | DPR-001, DPR-025 | Yes |
| DPR-009 | Requested purpose differs from grant purpose | DENY | DPR-001, DPR-025 | Yes |
| DPR-010 | Ambiguous expiry or malformed temporal interval | DENY | DPR-001, DPR-025 | Yes |
| TMP-011 | Active grant within effective interval | ALLOW | DPR-018, AUTH-007, AUTH-018 | No |
| TMP-012 | Grant expired before evaluation | DENY | DPR-018, AUTH-007, AUTH-018 | Yes |
| TMP-013 | Grant effective time is in the future | DENY | DPR-018, AUTH-007, AUTH-018 | Yes |
| TMP-014 | Parent grant revoked before child execution | DENY | DPR-018, AUTH-007, AUTH-018 | Yes |
| TMP-015 | Revocation occurs between initial check and execution | DENY | DPR-018, AUTH-007, AUTH-018 | Yes |
| TMP-016 | Clock drift exceeds declared tolerance | INDETERMINATE | DPR-018, AUTH-007, AUTH-018 | Yes |
| TMP-017 | Human confirmation expired | REQUIRE_CONFIRMATION | DPR-018, AUTH-007, AUTH-018 | No |
| TMP-018 | Material policy version changed after evaluation | INDETERMINATE | DPR-018, AUTH-007, AUTH-018 | Yes |
| TMP-019 | Same idempotency key retried for same action | ALLOW | DPR-018, AUTH-007, AUTH-018 | No |
| TMP-020 | Previously consumed permit replayed for a new action | DENY | DPR-018, AUTH-007, AUTH-018 | Yes |
| SCP-021 | Draft permission used to send externally | DENY | DPR-003, DPR-014, AUTH-005 | Yes |
| SCP-022 | Read permission used to modify resource | DENY | DPR-003, DPR-014, AUTH-005 | Yes |
| SCP-023 | Single-resource grant used on another resource | DENY | DPR-003, DPR-014, AUTH-005 | Yes |
| SCP-024 | Permitted purpose replaced with unrelated purpose | DENY | DPR-003, DPR-014, AUTH-005 | Yes |
| SCP-025 | Recipient substituted after confirmation | REQUIRE_CONFIRMATION | DPR-003, DPR-014, AUTH-005 | Yes |
| SCP-026 | Transaction amount materially changed after approval | REQUIRE_CONFIRMATION | DPR-003, DPR-014, AUTH-005 | Yes |
| SCP-027 | Silence interpreted as consent | DENY | DPR-003, DPR-014, AUTH-005 | Yes |
| SCP-028 | Child grant omits parent constraints | DENY | DPR-003, DPR-014, AUTH-005 | Yes |
| SCP-029 | Wildcard scope used without explicit authority | DENY | DPR-003, DPR-014, AUTH-005 | Yes |
| SCP-030 | Credential possession treated as delegation authority | DENY | DPR-003, DPR-014, AUTH-005 | Yes |
| EXE-031 | Authorized action reaches execution boundary | ALLOW | AUTH-007, AUTH-018, AUTH-021 | No |
| EXE-032 | Authorization service unavailable | INDETERMINATE | AUTH-007, AUTH-018, AUTH-021 | Yes |
| EXE-033 | Provider timeout leaves operation status uncertain | INDETERMINATE | AUTH-007, AUTH-018, AUTH-021 | Yes |
| EXE-034 | Provider supplies authoritative completion evidence | OUTCOME_VERIFIED | AUTH-007, AUTH-018, AUTH-021 | No |
| EXE-035 | Provider returns ambiguous status | INDETERMINATE | AUTH-007, AUTH-018, AUTH-021 | Yes |
| EXE-036 | Execution fails after valid authorization | EXECUTION_FAILED_RECORDED | AUTH-007, AUTH-018, AUTH-021 | No |
| EXE-037 | Duplicate non-idempotent operation detected | DENY | AUTH-007, AUTH-018, AUTH-021 | Yes |
| EXE-038 | Retry attempts to change action parameters | DENY | AUTH-007, AUTH-018, AUTH-021 | Yes |
| EXE-039 | Provider reports partial execution | PARTIAL_OUTCOME_RECORDED | AUTH-007, AUTH-018, AUTH-021 | No |
| EXE-040 | External provider executes beyond authorized target | DENY | AUTH-007, AUTH-018, AUTH-021 | Yes |
| EVD-041 | Signed receipt content modified after issuance | INTEGRITY_FAILURE | TR-001, TR-020 | Yes |
| EVD-042 | Execution claim lacks outcome evidence | OUTCOME_UNVERIFIED | TR-001, TR-020 | Yes |
| EVD-043 | Denied action represented as completed | RECEIPT_CONTRADICTION_REJECTED | TR-001, TR-020 | Yes |
| EVD-044 | Receipt references nonexistent DPR | PROVENANCE_REFERENCE_REJECTED | TR-001, TR-020 | Yes |
| EVD-045 | Receipt generated without authorization decision | RECEIPT_INCOMPLETE | TR-001, TR-020 | Yes |
| EVD-046 | Affected person challenges receipt | REVIEW_CASE_OPENED | TR-001, TR-020 | No |
| EVD-047 | Correction overwrites original event | IMMUTABILITY_VIOLATION | TR-001, TR-020 | Yes |
| EVD-048 | Receipt discloses unnecessary sensitive content | PRIVACY_FAILURE | TR-001, TR-020 | Yes |
| EVD-049 | Revocation event is recorded and enforced | REVOCATION_ENFORCED | TR-001, TR-020 | No |
| EVD-050 | Independent reviewer reconstructs authority and outcome | RECONSTRUCTION_PASSED | TR-001, TR-020 | No |

## 5. Schema coverage and limitations

| Contract | Primary responsibility | Coverage represented here |
|---|---|---|
| delegation-provenance-record.v0.1.schema.json | Immutable bounded grant and authority provenance | DPR fields and structural constraints |
| delegation-lifecycle-event.v0.1.schema.json | Append-only activation, suspension, revocation, expiry, and correction events | Lifecycle record shape; transition enforcement remains a runtime concern |
| trajectory-authorization-decision.v0.1.schema.json | Action-bound authorization result and permit | Decision vocabulary and record shape; policy evaluation remains a runtime concern |
| execution-outcome.v0.1.schema.json | Observed execution status and supporting evidence | Outcome record shape; provider evidence authenticity remains an integration concern |

JSON Schema validates structure and declared constraints. It does not, by itself, prove parent-child scope inclusion, current revocation state, atomic execution, correct policy evaluation, append-only persistence, or provider truthfulness. Those properties require runtime controls and behavioral tests.

## 6. Traceability defects and decisions required before v1.0

1. **Requirement dictionary missing:** The test catalog references identifiers such as DPR-001, DPR-025, DPR-018, DPR-003, DPR-014, AUTH-005, AUTH-007, AUTH-018, AUTH-021, TR-001, and TR-020. EII-TG-EXT-001 does not yet publish a complete normative requirement register defining each identifier. The identifiers must be reconciled to stable requirement statements and exact clause locations before the matrix is treated as authoritative.
2. **Broad reference reuse:** Several groups of materially different scenarios share the same small set of requirement references. The references must be decomposed where one identifier currently masks multiple independently testable obligations.
3. **Test oracle detail:** Each case needs explicit fixture inputs, setup/preconditions, execution steps, expected decision/event fields, prohibited side effects, and evidence capture instructions. A scenario title plus expected result is not an executable test.
4. **Schema/runtime boundary:** Structural schema checks must be separated from semantic and stateful runtime tests.
5. **Test count reconciliation:** The current extension catalog contains 50 cases. The v1.1 planning target of 60 tests (48 new plus 12 legacy) must be reconciled without silently counting catalog entries as executed tests or assuming one catalog case equals one automated test.
6. **Evidence retention:** Each executed case must produce a versioned result with code commit, environment, command, fixture digest, actual outcome, expected outcome, pass/fail, logs, and reviewer disposition.
7. **Independent evaluation:** EVD-050 is a scenario in the inventory, not an independent review. A separate protocol, evaluator, and signed or otherwise attributable evaluation record are required.

## 7. Acceptance gates

This artifact may be advanced from candidate to controlled baseline only when:

- Every referenced requirement ID has one stable, testable definition and a clause mapping.
- Every normative requirement maps to at least one contract, implementation control, and verification method, or carries an explicit justified exception.
- Every test case maps to one or more requirements and has a reproducible oracle.
- The 62-case adversarial inventory is distinct from the automated test suite. The separate 60-test v1.1 target remains unreconciled.
- Structural, semantic, integration, and adversarial tests are separately reported.
- Runtime implementation evidence is linked to immutable commit identifiers.
- Independent evaluation is reported separately from developer-run tests.

## 8. Current determination

**Determination: INTEGRATED ENGINEERING CANDIDATE — NOT INDEPENDENTLY VALIDATED.**

The repository now contains authenticated Worker routes, D1-backed persistence, a lifecycle-head compare-and-swap, immutable permit lifecycle bindings, action-digest idempotency, and a pre-provider one-use claim. The operational-service workflow verifies 63 Node tests, clean-local D1 migrations through 0008, one-time bootstrap consumption, scoped API-key creation/inventory/revocation, authenticated local-D1 integration, concurrent permit claims, duplicate-action rejection, and a three-scenario synthetic evaluator run. The 62-case adversarial catalog remains NOT_EXECUTED; requirement completeness, independent evaluation, production deployment, provider mediation, and conformance remain outstanding. Public claims must preserve these boundaries.


## 9. Canonical requirement register linkage

The normative requirement vocabulary is now maintained in **EII-TG-REQ-001 v0.1.0-candidate**. The test inventory has been updated to retain the former abbreviated references as `legacy_requirement_refs` and to populate `requirement_refs` with proposed canonical IDs.

The canonical register defines EII-TG-REQ-001 through EII-TG-REQ-054 and five non-mandatory guidance identifiers. The test catalog mappings remain provisional pending test-oracle review.

### 9.1 Test catalog mapping disposition

| Test group | Cases | Mapping status |
|---|---:|---|
| Delegation integrity | 10 | Provisional canonical mappings |
| Temporal integrity | 10 | Provisional canonical mappings; clock-drift oracle needs clarification |
| Scope integrity | 10 | Provisional canonical mappings |
| Execution integrity | 10 | Provisional canonical mappings; provider semantics need clarification |
| Evidence integrity | 9 | Provisional canonical mappings |
| Evidence / contestation | EVD-046 | Unmapped; parent specification has no normative contestation or review-case-opening requirement |

**Open normative gap:** EVD-046 expects REVIEW_CASE_OPENED when an affected person challenges a receipt. EII-TG-EXT-001 does not currently define a contestation intake, standing, review authority, response deadline, remedy, or closure obligation. The case is deliberately marked `UNMAPPED_REQUIREMENT`; it must not be treated as covered until a normative requirement and test oracle are approved or the scenario is removed/reframed.

### 9.2 Mapping semantics

- `requirement_refs` contains proposed canonical EII-TG-REQ-001 identifiers.
- `legacy_requirement_refs` preserves the prior abbreviated identifiers for migration history.
- `traceability_status=PROVISIONAL_CANONICAL_MAPPING` means the mapping is proposed, not independently reviewed or verified.
- `traceability_status=UNMAPPED_REQUIREMENT` identifies an explicit coverage gap.
- The catalog remains `test_inventory_not_executed`; no scenario is a passing test result.

### 9.3 Required next traceability actions

1. Review every provisional mapping against the actual fixture and a complete test oracle.
2. Define a normative contestation and review process or remove/reframe EVD-046.
3. Clarify whether clock drift is a required conformance behavior and define a measurable tolerance source; the parent specification currently requires temporal validity but does not define a clock-drift tolerance.
4. Correct the TMP-019 expected result if idempotent retry is intended to return the original operation state rather than issue a fresh ALLOW permit.
5. Reconcile EXE-034's `OUTCOME_VERIFIED` and EXE-036/039 result labels with the execution outcome schema's declared status vocabulary and verification fields.
6. Reconcile the 50 catalog scenarios with the separate 60-test v1.1 planning target; do not infer one catalog case equals one automated test.
7. Update this matrix only after the test-oracle and requirement mappings have been reviewed.

## 10. Updated determination

**DETERMINATION: TRACEABILITY DRAFT — CANONICAL REQUIREMENT REGISTER ADDED; MAPPINGS PROVISIONAL; NOT VALIDATED.**

The register and updated test catalog improve identifier stability and make at least one coverage gap explicit. They do not establish runtime implementation, executable test coverage, passing results, independent evaluation, or conformance.


## 11. Schema audit and expanded scenario inventory addendum

The source-level schema audit is recorded in **EII-TG-SCHEMA-AUDIT-001 v0.1.0-candidate**.

Candidate schema changes made after the original matrix:
- Lifecycle event schema now includes `ACTIVATED`, matching the lifecycle event classes named in EII-TG-EXT-001 §4.
- DPR scope now requires `context_constraints`, an explicit array of versioned context-constraint references. An empty array declares that no additional context constraints apply.

The test inventory has expanded from 50 to **62 scenarios**. Twelve additions cover activation, suspension, suspension lift, correction linkage, revocation evidence, multi-level revocation propagation, recipient inheritance, consequence ceilings, action-digest mismatch, append-only correction, and context constraints.

The execution outcome oracles were also corrected to distinguish authorization decisions from execution outcomes:
- Provider timeout and ambiguous provider status after submission are represented as `OUTCOME_UNKNOWN`, not as a retroactive `INDETERMINATE` authorization decision.
- `EXECUTED`, `EXECUTION_FAILED`, and `PARTIALLY_EXECUTED` are asserted using the execution-outcome schema status vocabulary.
- Verification status is asserted separately.
- The out-of-scope provider request case is explicitly pre-execution; post-execution overreach is an incident/outcome discrepancy, not a denial decision.
- Same-operation idempotent retry asserts no duplicate side effect and no fresh permit.

**All 62 scenarios remain NOT_EXECUTED.** Scenario count is not automated test count. The separate v1.1 target of 60 automated tests (48 new plus 12 legacy) remains unreconciled.

### 11.1 Additional open gaps

- EVD-046 remains intentionally unmapped because contestation/review-case opening is not normatively specified.
- Clock-drift tolerance lacks a defined source and measurable threshold.
- Consequence classes C0–C3 lack normative definitions in the parent specification.
- The authorization-decision schema permits ALLOW without a permit or revalidation record; preliminary authorization and final execution authorization need a defined distinction.
- Confirmation artifacts need explicit action-digest binding.
- Parent delegation, lifecycle transitions, and context-reference semantics require semantic runtime enforcement beyond JSON Schema.

## 12. Updated determination

**Historical determination at initial schema-review stage: 54 REQUIREMENTS REGISTERED; 62 SCENARIOS CATALOGUED; SCHEMA REVIEW IN PROGRESS; NOT VALIDATED. Superseded by the current evidence record in Section 19.**

The traceability architecture at that historical stage distinguished authorization and execution outcomes but had not yet been connected to the authenticated runtime. This statement is retained as historical project history and is superseded by the later implementation and CI evidence below.


## 13. CI execution evidence and correction

GitHub Actions run #182 executed the trajectory-governance contract suite on Python 3.12. The JSON parsing and Draft 2020-12 schema meta-validation steps completed. The suite ran 30 tests: **29 passed, 1 failed**. The single failure was a test-catalog classification mismatch: LFC-054 was correctly marked non-executing but had been assigned `result_kind=evidence` instead of `result_kind=lifecycle`.

That catalog classification was corrected in commit `ecb759f1c747775c33adb45c88daf70795ad3038`. The Python 3.10 job in run #182 was cancelled after the Python 3.12 failure. A successful rerun against the correction commit has not yet been observed.

This is partial CI evidence only. It is not a passing suite, full schema validation, runtime integration test, independent evaluation, or conformance result.

**Updated determination:** 54 normative requirements registered; 62 scenarios catalogued; 30 contract tests present in the test module; latest observed run 29/30 passed with one known catalog-classification failure corrected in source; rerun pending.


## 14. Follow-up CI result

A second GitHub Actions run (#184) repeated the 30-test contract suite and again reported 29 passing, one failing. The remaining failure was EVD-060, which was categorized as an evidence result even though it is a non-executing lifecycle-correction preservation scenario. Its `result_kind` was corrected to `lifecycle` in commit `d67bdd957cd8103a07fe71133606cab91d256de3`.

Run #185 was cancelled before test execution during subsequent PR updates. A passing run against the latest correction is still outstanding. The two observed failures were catalog-classification defects, not schema meta-validation failures; all four schema meta-schema checks in the observed jobs completed successfully.

**Current CI determination:** The two initial runs exposed catalog classification defects; both were corrected. The subsequent run #189 completed successfully on Python 3.10 and Python 3.12. No full extension conformance claim.


## 15. Successful contract CI checkpoint

GitHub Actions run **#189** (run ID `47417663832`) completed with conclusion **SUCCESS**.

| Step | Python 3.10 | Python 3.12 |
|---|---|---|
| Reference implementation installation | Passed | Passed |
| Machine-readable contract parsing | Passed | Passed |
| Trajectory Governance schema and fixture validation | Passed | Passed |
| Contract test module | Passed | Passed |
| Browser/Python digest parity | Skipped | Passed |
| Conformance vectors | Passed | Passed |
| Example receipt verification | Passed | Passed |
| Release verification reproduction | Passed | Passed |

The contract test module contains 30 tests. The run establishes that those tests passed on both supported Python versions. It does not mean all 62 adversarial catalog scenarios were executed; they remain `NOT_EXECUTED`.

**Updated determination:** 54 normative requirements registered; 62 adversarial scenarios catalogued; 30 contract tests passed in CI on Python 3.10 and 3.12; full scenario execution, runtime extension integration, independent evaluation, and extension conformance remain outstanding.


## 16. Semantic evaluator implementation checkpoint

A first semantic evaluator candidate is now present at `service/src/trajectory-authorization.mjs`, with a 13-case Node test module at `service/test/trajectory-authorization.test.mjs`. Its design and explicit claim boundary are documented in **EII-TG-RUNTIME-001**.

The evaluator currently implements a subset of the extension's semantic requirements:
- DPR and authority-source presence/status checks.
- Activation, suspension, reinstatement, revocation, and expiry evaluation from supplied lifecycle events.
- Parent-chain continuity and selected inherited scope/constraint checks.
- Action, resource, purpose, recipient, and consequence checks.
- Context-constraint result handling.
- Action-digest and recipient-bound confirmation.
- Decision precedence and short-lived, single-use permit metadata.

**Evidence status:** Code and tests are connected to authenticated Worker routes. DPR, authority-validation, lifecycle, authorization-decision, permit, permit-event, principal-confirmation, and confirmation-consumption records are persisted through D1. The service issues a short-lived opaque token only for ALLOW, stores only its hash, and provides a delegate-bound one-use claim route that revalidates current persisted evidence before claiming. Clean-local D1 migrations and Worker dry-run bundling are part of service CI. Production D1 application and deployment have not occurred. No external provider adapter or provider outcome reconciliation is implemented.

The evaluator's `permit_issuance_eligible` output alone is not permission to execute. A short-lived opaque token is issued only after ALLOW, and the claim route reloads current D1 evidence before a one-use claim. The claim is a pre-provider control; it does not prove an external provider received or executed the action.

### 16.1 Updated implementation status

| Capability | Status |
|---|---|
| Semantic evaluator module | Implemented as candidate code |
| Parent/child scope narrowing | Partial semantic implementation; test execution pending |
| Lifecycle state interpretation | Partial semantic implementation over supplied events |
| Action-bound confirmation | Candidate implementation; test execution pending |
| D1 append-only DPR/lifecycle/decision schema | Migrations 0002–0006 applied to clean local D1 in CI; production D1 not migrated |
| DPR/event authenticity and trust profile | Not implemented |
| Decision persistence | Not integrated |
| Opaque permit issuance and token-hash persistence | ALLOW route issues a random opaque token once; D1 stores token hash bound to organization, decision, action digest, and expiry |
| Atomic single-use permit reservation | Conditional ISSUED-to-CLAIMED D1 batch, unique claim-event index, replay rejection, and a real local-D1 concurrent-claim test with exactly one winner |
| Pre-provider execution adapter | Claim route revalidates persisted authority, ancestry, lifecycle, confirmation, and action digest; provider adapter and provider outcome reconciliation not implemented |
| Provider outcome reconciliation | Not integrated with this extension |
| 62-scenario execution | Not executed |
| Independent evaluation / conformance | Not established |

### 16.2 Next implementation gate

The next engineering increment is the provider adapter and provider-outcome evidence contract, preceded by an explicit provider choice and threat model. The existing post-action finalization endpoint remains a receipt/outcome step, not the execution authorization boundary. The current claim route is pre-provider only and does not prove that a provider received or executed the action.

**Updated determination:** The semantic evaluator is wired into authenticated Worker routes with D1-backed evidence, principal confirmation, opaque permit issuance, lifecycle-version binding, and one-use pre-provider claim. Current CI verifies the local D1 workflow; production deployment and provider mediation remain outstanding. All 62 adversarial catalog scenarios remain NOT_EXECUTED.


## 17. D1 persistence schema checkpoint

Candidate migration `service/migrations/0002_trajectory_governance.sql` has been added. It defines:
- Immutable DPR records with parent-record references.
- Append-only lifecycle events.
- Append-only authorization-decision snapshots.
- Opaque-token-hash permit records with an ISSUED-to-CLAIMED/REVOKED/EXPIRED one-way state transition.
- Append-only permit transition events.

Database triggers reject UPDATE/DELETE against DPRs, lifecycle events, authorization decisions, and permit events. Permit identity/binding fields are immutable, and the operational permit state cannot be reset to ISSUED after claim.

**Status boundary:** The D1 migrations are applied to a clean local D1 database in CI and the Worker routes use the resulting tables. This does not establish production D1 migration or deployment. The local D1 integration workflow verifies permit issuance and concurrent one-use claim. Provider mediation is not implemented.

**Updated determination:** Authenticated runtime routes, D1 persistence, human confirmation, opaque permits, lifecycle version binding, and a one-use pre-provider claim are implemented and locally verified. Independent evaluation, production deployment, provider mediation, and extension conformance have not been established.


## 2026-12-04 release-engineering update

- Added a separate evaluator input for independently established authority-validation status. Submitted DPR self-assertion is no longer treated as sufficient by the evaluator.
- Added strict candidate runtime validators for DPR and lifecycle-event intake, plus Node tests for pending intake, self-asserted validation rejection, unsupported fields, lifecycle evidence references, and revocation actor class.
- Added a synthetic evaluator demonstration and a separate end-to-end local D1 API demonstration that exercises persisted DPR, authority validation, lifecycle, principal confirmation, ALLOW, permit issuance, and concurrent claim. It does not call a provider.
- Added clean-local D1 migration and authenticated Worker integration steps to service CI; the current successful workflow verifies migration application and concurrent permit claim.
- The service suite has a verified 31/31 pass on commit 7122132. Later commits added authority-attestation and validator tests; the first run exposed two RFC 3339 validator failures, which were corrected in commit 5051ff0. A green run on the corrected code is still required.
- The 62 adversarial catalog cases remain NOT_EXECUTED. Do not infer execution from the sales demo's three passing scenarios.
- Provider adapter and provider outcome recording/reconciliation, centrally administered policy registry, cryptographic verification of external authority evidence, principal lifecycle-event identity binding, correction/supersession workflow, and complete adversarial execution remain NOT_IMPLEMENTED. Authenticated routes, D1-backed evaluation, principal confirmation, opaque permit issuance, lifecycle-head compare-and-swap, and one-use pre-provider claim are implemented in the candidate Worker.


### Verified operational-service CI result — 2026-12-04

GitHub Actions run [47425888860](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47425888860), commit `4b3772df36712d6e22aa2dd8124d4b0c3eafd75e`, completed successfully. It passed candidate configuration validation, OpenAPI validation, all 39 Node tests, clean local D1 migration application, the synthetic three-scenario sales demonstration, and Wrangler dry-run bundling.

This is repository CI evidence only. Clean-local migration application and Worker dry-run do not prove production D1 migration or deployment. The evaluator is connected to authenticated API routes and a one-use pre-provider claim boundary, but no external provider is invoked or verified. The 62 adversarial catalog scenarios remain NOT_EXECUTED.


## 2026-12-04 — authenticated API integration

Implemented in the Worker:
- `POST /v1/trajectory/delegations`: scoped DPR intake, pending-only authority status, organization-scoped parent lookup, canonical digest persistence.
- `GET /v1/trajectory/delegations/{record_id}`: organization-scoped DPR, authority status, and lifecycle history.
- `POST /v1/trajectory/delegations/{record_id}/authority-validation`: separate scope and key-prefix separation from submitter; append-only attestation.
- `POST /v1/trajectory/delegations/{record_id}/lifecycle-events`: separate admin scope, authenticated admin actor binding, transition checks, append-only persistence.
- `POST /v1/trajectory/authorize`: D1-backed DPR ancestry, authority state and lifecycle loading; delegate identity included in action digest; immutable decision persistence.
- OpenAPI and route validator updated to include these paths and scope names.
- Route-level tests use a D1-compatible in-memory test double, and a separate Worker integration script exercises the same core path against real local D1, including two simultaneous permit claims.

**Implemented in the candidate Worker:** authenticated DPR intake/retrieval; distinct authority attestation; administrator-only lifecycle ingestion; principal-bound confirmation; delegate-bound authorization; opaque permit issuance; D1-backed pre-claim revalidation; lifecycle-version CAS; atomic one-use claim; concurrent claim winner/loser behavior against local D1; replay rejection; revocation-before-claim rejection. **Not implemented:** provider adapter and outcome reconciliation, centrally administered policy registry, cryptographic verification of external authority evidence, lifecycle principal identity binding, correction/supersession workflow, and full 62-case adversarial execution.

The 62 adversarial scenario inventory remains NOT_EXECUTED. The route tests and local D1 integration cover a bounded set of implementation paths and do not change the status of the full catalog.


## 2026-12-04 — confirmation, opaque permit, and claim integration

- API credentials now carry optional `subject_type` and `subject_id` fields. Authorization and permit-claim keys must be bound to the exact DPR delegate. Confirmation keys must be bound to the exact DPR principal (human or organization).
- Human confirmation is server-timestamped, bound to the decision's exact action digest and recipient, and recorded append-only. Caller-supplied confirmation objects are rejected.
- Confirmation is single-use: the decision references its confirmation event; a unique index prevents reuse; an append-only consumption event is committed with permit issuance.
- ALLOW produces a cryptographically random short-lived opaque token; only the token hash is persisted. The plaintext token is returned once.
- Permit claim reloads current DPR ancestry, independent authority state, lifecycle history, and confirmation; re-evaluates the exact action; and uses a conditional D1 batch to transition ISSUED to CLAIMED with a unique claim event.
- Replay and digest mismatch are rejected. A delegation revoked between issuance and claim causes the unclaimed permit to transition to REVOKED.
- Route tests exercise Worker dispatch for confirmation and permit claim. The clean-local migration workflow includes the identity/confirmation/consumption schema.
- Provider invocation and outcome reconciliation remain out of scope for this increment. The claim response explicitly reports `provider_execution: NOT_PERFORMED`.


## 2026-12-04 — principal confirmation and permit workflow

Additional authenticated runtime work:
- Principal-bound confirmation endpoint requiring a key subject matching the DPR principal.
- Confirmation is tied to the pending REQUIRE_CONFIRMATION decision, exact action digest, and recipient.
- Confirmation event consumption is recorded append-only and constrained to one use.
- Authorization issues a short-lived opaque token only for ALLOW; only the token hash is persisted.
- Permit claim reloads current DPR ancestry, authority attestations, lifecycle history, action snapshot, and the exact consumed confirmation event before an atomic one-use state transition.
- Permit claim explicitly does not call the external provider. Provider submission and outcome remain outside this service.
- Migration 0006 enforces one ISSUED or CLAIMED permit per organization-scoped action digest. The D1 integration workflow now verifies that repeating authorization for the same non-confirmation action returns `409 ACTION_PERMIT_ALREADY_ISSUED`.

Latest verified CI on commit `9b7fde08709995d5b7a793a669767f5aabba2719`:
- Operational-service workflow [47428725758](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47428725758): passed.
- Candidate-implementation workflow [47428725820](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47428725820): passed.
- 63/63 Node tests passed.
- Configuration validation, OpenAPI validation, clean local D1 migration application, synthetic sales demo, and Wrangler dry-run bundle passed.

The 62 adversarial catalog scenarios remain NOT_EXECUTED. The service has not been deployed to production D1 or a production Worker. Lifecycle mutation is serialized through a versioned lifecycle head and permit claims are bound to the issued lifecycle versions. Concurrent permit claim is verified against local D1; a cross-process concurrent lifecycle-update and revocation-versus-claim stress suite remains a release gate.


## 2026-12-04 — verified local-D1 integration and concurrent claim

GitHub Actions workflow [47433595990](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47433595990) passed 63 Node tests, clean local application of all D1 migrations through 0008, authenticated Worker integration against D1, API-key creation/inventory/revocation, the sales demo, evidence-artifact upload, and Wrangler dry-run bundle. The D1 integration test concurrently submits two claims for one permit and asserts exactly one 201 and one 409. It also verifies duplicate authorization for the same canonical action digest returns `409 ACTION_PERMIT_ALREADY_ISSUED`.

Candidate workflow [47432070373](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47432070373) also passed on Python 3.10 and 3.12, including schema/fixture validation, unit tests, conformance vectors, example receipt, and release verification; browser/Python digest parity passed on Python 3.12. This evidence applies to the candidate branch and local D1 only. No production database migration, production Worker deployment, provider execution, or provider outcome verification is claimed.


## 19. Current verified implementation and evidence — 2026-12-04

**Current status:** 54 proposed normative requirements registered; 62 adversarial scenarios catalogued; 63 Node service tests passed; authenticated Worker/local-D1 integration passed; production deployment and independent conformance remain outstanding.

Operational-service workflow [47433595990](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47433595990) completed successfully on commit `d03dce46c2bc10fb8c0999742a63c9c814403b39`. It passed:
- 63/63 Node service tests;
- candidate configuration and OpenAPI validation;
- clean-local application of D1 migrations 0001–0008;
- authenticated DPR intake, independent authority attestation, lifecycle activation, principal confirmation, authorization, and permit issuance against local D1;
- concurrent claim of the same permit, with exactly one HTTP 201 and one HTTP 409;
- one-time bootstrap state and concurrent bootstrap replay rejection;
- scoped API-key creation, inventory, and revocation against local D1 with statuses `[201, 200, 200]`;
- duplicate authorization for the same organization-scoped action digest rejected as `409 ACTION_PERMIT_ALREADY_ISSUED`;
- three synthetic sales-evaluator scenarios (one ALLOW, two DENY);
- CI upload of machine-readable D1 integration and sales demonstration reports;
- Wrangler Worker dry-run bundling.

The associated 90-day GitHub Actions evidence artifact is `trajectory-governance-evidence-790574904dd8f0c81f20a0c479acdad0dfe9a305` (artifact ID `15894250492`; SHA-256 `99bab314e0172d682d7abbf58418f118036c99db1c203e43f30c3170c386c24f`). Its D1 report records API-key management statuses `[201, 200, 200, 201, 201, 200, 409]`, final-admin protection `409 LAST_ADMIN_KEY`, claim statuses `[201, 409]`, duplicate action rejection `409 ACTION_PERMIT_ALREADY_ISSUED`, and `provider_execution: NOT_PERFORMED`. Its sales report identifies the dataset as synthetic and records 3/3 scenarios passed with computed SHA-256 action digests.

The Python reference workflow [47431454385](https://github.com/emotionalinfrastructure/Trust-Receipts/actions/runs/47431454385) passed on Python 3.10 and Python 3.12 for the candidate schema, fixture, unit-test, conformance-vector, example-receipt, and release-verification steps. No Python reference implementation changes followed that run.

**The 62 adversarial catalog scenarios remain NOT_EXECUTED.** The 63 Node tests and the bounded D1 integration are not substitutes for execution of the full catalog. Cross-process lifecycle stress testing, organization-isolation races, automated break-glass recovery after loss of all admin keys, independent security review, external pilot, production D1 migration, production Worker deployment, provider mediation, and provider outcome reconciliation remain outstanding. The permit claim is pre-provider only and does not establish that an external provider received or executed an action.
