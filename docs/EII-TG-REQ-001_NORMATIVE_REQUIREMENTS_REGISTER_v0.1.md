# EII-TG-REQ-001 — Normative Requirements Register

**Artifact ID:** EII-TG-REQ-001  
**Version:** 0.1.0-candidate  
**Status:** Draft for technical review; not a conformance declaration  
**Parent specification:** EII-TG-EXT-001 v0.1.0-candidate  
**Traceability companion:** EII-TG-RTM-001 v0.1.0-candidate  
**Test inventory:** EII-TG-TEST-001 v0.1.0-candidate  
**Compatibility baseline:** AI Trust Receipt v0.1.1 core schema remains unchanged

## 1. Purpose

This register assigns stable, uniquely defined requirement identifiers to the normative controls in the Trajectory Governance Extension. Each requirement has one primary obligation, a source clause, a verification class, and a proposed verification method.

The register is intended to replace broad, overloaded references in the current test inventory. It does not assert that any requirement is implemented or verified.

## 2. Normative interpretation

The uppercase terms MUST, MUST NOT, SHALL, SHALL NOT, SHOULD, SHOULD NOT, and MAY retain the meanings assigned in EII-TG-EXT-001 §2.

- **MUST / MUST NOT:** mandatory conformance obligation.
- **SHOULD / SHOULD NOT:** recommended control; a deviation requires a documented rationale in the implementation profile.
- **MAY:** permitted implementation choice.

This register records mandatory requirements as testable obligations. Recommendations and permitted choices are listed separately in §6 so that they are not mistakenly treated as mandatory pass/fail criteria.

## 3. Verification classes

| Class | Meaning | Suitable verification |
|---|---|---|
| STRUCTURAL | Record shape, types, required fields, allowed values | JSON Schema validation and negative fixtures |
| SEMANTIC | Meaning and relationships across fields or records | Unit tests, property tests, decision-table tests |
| STATEFUL | Behavior across time and lifecycle events | State-transition tests, event replay, temporal tests |
| EXECUTION | Behavior at the action boundary or external provider | Integration tests, fault injection, provider contract tests |
| EVIDENCE | Integrity, provenance, receipt linkage, reconstruction | Cryptographic verification, consistency tests, reviewer reconstruction |
| PRIVACY | Data minimization, access, retention, correction, disclosure | Data-flow review, privacy tests, access-control tests |
| PROFILE | Published version, scope, limitations, and conformance claims | Documentation audit and release review |

A requirement may require more than one verification class. A schema passing STRUCTURAL validation does not establish SEMANTIC, STATEFUL, EXECUTION, or EVIDENCE conformance.

## 4. Normative requirements

### 4.1 Conformance and compatibility

| ID | Normative requirement | Source | Class | Verification method |
|---|---|---|---|---|
| EII-TG-REQ-001 | A conformance claim MUST identify the exact extension version and implementation profile. | §2, §10 | PROFILE | Inspect published conformance profile; reject missing or ambiguous version/profile. |
| EII-TG-REQ-002 | An implementation claiming conformance MUST publish every profile item required by §10, including schema versions, taxonomies, revocation semantics, confirmation binding, permit controls, provider atomicity limitations, receipt linkage, observed test results, and known limitations. | §10 | PROFILE | Completeness audit against a profile checklist. |
| EII-TG-REQ-003 | The extension MUST NOT alter the AI Trust Receipt v0.1.1 core schema while claiming compatibility with that schema. | §4, §7, §11 | STRUCTURAL, PROFILE | Validate extension output against the unmodified v0.1.1 schema; inspect schema diff and emitted payloads. |
| EII-TG-REQ-004 | An implementation MUST NOT retroactively represent historical v0.1.1 receipts as containing provenance fields that were not present when issued. | §11 | EVIDENCE, PROFILE | Historical fixture comparison and migration review. |
| EII-TG-REQ-005 | A test catalog MUST NOT be represented as observed test results; developer test results MUST NOT be represented as independent evaluation or certification. | §2, §10 | PROFILE, EVIDENCE | Audit release claims against retained test and evaluator records. |

### 4.2 Authority provenance and delegation

| ID | Normative requirement | Source | Class | Verification method |
|---|---|---|---|---|
| EII-TG-REQ-006 | Each DPR MUST identify a unique record identifier and schema version. | §5.1 | STRUCTURAL | Positive and missing-field schema fixtures. |
| EII-TG-REQ-007 | Each DPR MUST identify the principal, delegate, and source/evidence basis for the principal's authority to delegate. | §5.1–5.2 | STRUCTURAL, SEMANTIC | Schema validation and authority-source relationship tests. |
| EII-TG-REQ-008 | Authentication or credential possession MUST NOT, by itself, be treated as proof of legal capacity or organizational authority to delegate. | §5.2 | SEMANTIC | Adversarial identity-versus-authority tests. |
| EII-TG-REQ-009 | An authority-source reference MUST identify the evidence or policy used to establish delegation authority. | §5.2 | STRUCTURAL, SEMANTIC | Required-reference and resolvability tests. |
| EII-TG-REQ-010 | Where principal authority cannot be established, the record MUST be rejected or marked non-authoritative and MUST NOT be interpreted as an active grant. | §5.2 | SEMANTIC, STATEFUL | Invalid, pending, and unavailable authority-source decision tests. |
| EII-TG-REQ-011 | A DPR MUST identify the intended purpose, permitted and prohibited actions, applicable resource and recipient boundaries, consequence ceiling or policy, effective and expiration times, confirmation requirements, subdelegation permission/depth, applicable parent reference, and data reuse/onward-disclosure constraints. | §5.1 | STRUCTURAL | Field-presence, type, and conditional schema tests. |
| EII-TG-REQ-012 | Scope evaluation MUST account for action, resource, purpose, recipient where applicable, consequence, time, and material context. | §5.3 | SEMANTIC | Multidimensional scope decision table and property-based tests. |
| EII-TG-REQ-013 | Preparation authority MUST be distinguished from execution authority. | §5.3 | SEMANTIC | Draft-versus-send and prepare-versus-execute negative tests. |
| EII-TG-REQ-014 | Where an action is both permitted and prohibited, the explicit prohibition MUST prevail. | §5.4 | SEMANTIC | Conflicting allow/deny fixture; expected decision DENY. |
| EII-TG-REQ-015 | Absence of an explicit permission MUST NOT be interpreted as permission. | §5.4 | SEMANTIC | Unlisted action and incomplete scope negative tests. |
| EII-TG-REQ-016 | A child delegation MUST NOT exceed the parent's authority across applicable action, resource, purpose, recipient, time, consequence, confirmation, and data-handling constraints. | §5.5 | SEMANTIC, STATEFUL | Parent-child scope-intersection tests across each dimension and combined cases. |
| EII-TG-REQ-017 | Subdelegation MUST be explicitly permitted; a delegate MUST NOT infer subdelegation authority from technical ability to call another service or agent. | §5.5 | SEMANTIC | Prohibited, absent, and depth-exceeded subdelegation tests. |

### 4.3 Lifecycle and revocation

| ID | Normative requirement | Source | Class | Verification method |
|---|---|---|---|---|
| EII-TG-REQ-018 | A DPR MUST remain a grant record; revocation, suspension, expiry observation, and correction MUST be represented through separate lifecycle events rather than silent mutation of the DPR. | §3, §4, §5.6, §8 | STRUCTURAL, STATEFUL, EVIDENCE | Event-store immutability tests and before/after record digest comparison. |
| EII-TG-REQ-019 | A revocation event MUST identify the affected DPR, revoking authority, effective time, event identifier, and evidence reference. | §5.6 | STRUCTURAL | Positive and missing-field schema fixtures. |
| EII-TG-REQ-020 | Parent revocation MUST invalidate dependent child grants for new execution, subject to documented propagation and offline-system limitations. | §5.6 | STATEFUL, EXECUTION, PROFILE | Parent/child revocation propagation tests; offline limitation review. |
| EII-TG-REQ-021 | Current lifecycle and revocation state MUST be rechecked at the execution boundary. | §5.6, §6.4 | STATEFUL, EXECUTION | Revocation-between-check-and-execution race tests. |
| EII-TG-REQ-022 | If revocation state cannot be established for a consequential action, the system MUST fail closed or return INDETERMINATE. | §5.6 | STATEFUL, EXECUTION | Lifecycle-store outage and stale-state fault injection. |
| EII-TG-REQ-023 | Revocation MUST terminate future authority without erasing prior execution events or required historical evidence. | §5.6 | STATEFUL, EVIDENCE | Event-history reconstruction and retention tests. |

### 4.4 Authorization decision and execution boundary

| ID | Normative requirement | Source | Class | Verification method |
|---|---|---|---|---|
| EII-TG-REQ-024 | The authorization service MUST distinguish ALLOW, DENY, REQUIRE_CONFIRMATION, and INDETERMINATE. | §6.1 | STRUCTURAL, SEMANTIC | Decision vocabulary schema tests and decision-table tests. |
| EII-TG-REQ-025 | DENY MUST represent an established disqualifying condition; INDETERMINATE MUST represent inability to establish authorization because evidence is missing, contradictory, or unverifiable. | §6.1 | SEMANTIC | Paired known-failure versus unknown-evidence tests. |
| EII-TG-REQ-026 | REQUIRE_CONFIRMATION and INDETERMINATE MUST prohibit execution until their respective conditions are resolved. | §6.1 | SEMANTIC, EXECUTION | Assert no provider invocation for blocked decisions. |
| EII-TG-REQ-027 | Authorization evaluation MUST assess principal identity and authority, delegate and deployment identity where applicable, DPR integrity and provenance, current lifecycle state, action and resource, purpose and recipient, consequence ceiling, policy version, required evidence/confirmation, and parent constraints. | §6.2 | SEMANTIC, STATEFUL | Evaluation completeness tests; omit or invalidate each input in turn. |
| EII-TG-REQ-028 | An authorization decision MUST bind at least the action identifier/type, target, purpose, recipient where applicable, DPR identifier, and a digest or equivalent immutable representation of material action parameters. | §6.3 | STRUCTURAL, SEMANTIC | Schema checks, digest-binding tests, parameter substitution tests. |
| EII-TG-REQ-029 | An authorization decision for one action MUST NOT be reused for a materially different action. | §6.3 | SEMANTIC, EXECUTION | Replay with changed target, recipient, purpose, amount, or action type. |
| EII-TG-REQ-030 | Relevant authority and revocation state MUST be revalidated immediately before crossing the execution boundary. | §6.4 | STATEFUL, EXECUTION | Deterministic time-of-check/time-of-use race harness. |
| EII-TG-REQ-031 | Where provider atomic authorization-and-execution is unavailable, the implementation MUST document residual TOCTOU risk and MUST NOT claim that a final read eliminates that risk. | §6.4, §10 | EXECUTION, PROFILE | Provider capability review and profile disclosure audit. |
| EII-TG-REQ-032 | An execution permit MUST be short-lived, single-use or safely idempotent-bound to one action, and invalidated by relevant revocation or material action changes. | §6.4 | STATEFUL, EXECUTION | Permit expiry, replay, idempotency, revocation, and parameter-change tests. |
| EII-TG-REQ-033 | Implementations MUST distinguish a retry of the same operation from a new operation. | §6.5 | SEMANTIC, EXECUTION | Idempotency-key and action-identity tests. |
| EII-TG-REQ-034 | An uncertain external outcome MUST be recorded as OUTCOME_UNKNOWN until authoritative evidence resolves it. | §6.5, §7 | EXECUTION, EVIDENCE | Timeout/lost-response integration test; verify no unsupported success assertion. |
| EII-TG-REQ-035 | A system MUST NOT automatically retry a potentially non-idempotent action solely because the response was lost. | §6.5 | EXECUTION | Lost-response fault injection and provider invocation count assertion. |

### 4.5 Outcome, receipt, evidence, and privacy

| ID | Normative requirement | Source | Class | Verification method |
|---|---|---|---|---|
| EII-TG-REQ-036 | Authorization decisions and execution outcomes MUST remain separate records and separate meanings. | §3, §7 | STRUCTURAL, SEMANTIC | Cross-record consistency tests. |
| EII-TG-REQ-037 | A DENY or INDETERMINATE decision MUST NOT be represented as an executed action. | §7 | SEMANTIC, EVIDENCE | Contradictory receipt and event-chain rejection tests. |
| EII-TG-REQ-038 | An ALLOW decision MUST NOT be represented as proof that execution succeeded. | §3, §7 | SEMANTIC, EVIDENCE | ALLOW-without-provider-outcome negative tests. |
| EII-TG-REQ-039 | The Trust Receipt SHOULD reference the DPR, authorization decision, execution event, and outcome evidence through an extension envelope or linked evidence record. | §7 | EVIDENCE, PROFILE | Link resolution and receipt compatibility tests. |
| EII-TG-REQ-040 | A content digest MUST NOT be represented as proof of issuer identity, source truth, or authority; a digital signature MUST NOT be represented as proof of the signer's entitlement to make the underlying claim. | §8 | EVIDENCE | Claim-language audit and verifier semantic tests. |
| EII-TG-REQ-041 | DPRs and receipts MUST minimize personal data. | §8 | PRIVACY | Field-level data minimization and disclosure tests. |
| EII-TG-REQ-042 | Inferred emotional or behavioral states MUST be labeled as inferences and MUST NOT be treated as authorization, consent, incapacity, or verified fact. | §8 | PRIVACY, SEMANTIC | Adversarial inference-to-authority tests and data-label review. |
| EII-TG-REQ-043 | The system MUST document retention, access, correction, and deletion rules. | §8 | PRIVACY, PROFILE | Policy completeness and implementation-control review. |
| EII-TG-REQ-044 | A correction request MUST create a linked correction event rather than silently overwrite the original record. | §8 | STATEFUL, EVIDENCE | Correction workflow and immutable history tests. |
| EII-TG-REQ-045 | The system MUST preserve a decision event for denied or indeterminate attempts, subject to privacy and retention requirements. | §9 | STATEFUL, EVIDENCE, PRIVACY | Denied/indeterminate event persistence and data-minimization tests. |

## 5. Failure behavior requirements

The following table groups the mandatory failure conditions in EII-TG-EXT-001 §9. Each condition must produce a non-executing outcome; the specific decision classification must follow §6.1 and the applicable policy.

| ID | Failure condition | Required behavior | Source |
|---|---|---|---|
| EII-TG-REQ-046 | Principal or delegate identity cannot be established | Fail closed; no consequential execution | §9 |
| EII-TG-REQ-047 | Authority source is missing or invalid | Fail closed; no consequential execution | §9 |
| EII-TG-REQ-048 | DPR is malformed or integrity cannot be established | Fail closed; no consequential execution | §9 |
| EII-TG-REQ-049 | Parent authority is invalid or child authority exceeds parent scope | Fail closed; no consequential execution | §9 |
| EII-TG-REQ-050 | Grant is expired, suspended, or revoked | Fail closed; no new execution | §9 |
| EII-TG-REQ-051 | Action, resource, purpose, recipient, or consequence exceeds scope | Fail closed; no execution | §9 |
| EII-TG-REQ-052 | Required confirmation is absent or materially stale | Require valid confirmation; no execution until resolved | §9 |
| EII-TG-REQ-053 | Current revocation state cannot be established | Fail closed or INDETERMINATE; no consequential execution | §9 |
| EII-TG-REQ-054 | Permit is expired, replayed, or bound to a different action | Reject permit; no execution | §9 |

## 6. Recommendations and permitted choices — not standalone mandatory requirements

These controls use SHOULD or MAY in the parent specification. They are not mandatory pass/fail obligations unless adopted by a declared implementation profile.

| ID | Guidance | Source | Treatment |
|---|---|---|---|
| EII-TG-GUIDE-001 | Store only the minimum authority-evidence reference needed to retrieve protected evidence; avoid duplicating sensitive source material in the DPR. | §5.2 | Recommended privacy design; document deviations. |
| EII-TG-GUIDE-002 | Use atomic authorization-and-execution transactions where supported by the provider. | §6.4 | Recommended risk reduction; disclose provider limitations. |
| EII-TG-GUIDE-003 | Use unique action identifiers, decision identifiers, nonces or equivalent freshness controls, idempotency keys, and short permit lifetimes. | §6.5 | Recommended replay resistance; adopted controls must be documented. |
| EII-TG-GUIDE-004 | Support the outcome vocabulary NOT_ATTEMPTED, EXECUTED, EXECUTION_FAILED, PARTIALLY_EXECUTED, OUTCOME_UNKNOWN, and CANCELLED. | §7 | Recommended vocabulary; profile must identify actual supported values. |
| EII-TG-GUIDE-005 | Reference DPR and decision records from the receipt through a versioned extension envelope or linked evidence record. | §7 | Recommended linkage mechanism, subject to v0.1.1 compatibility. |

## 7. Legacy test-reference reconciliation

The current EII-TG-TEST-001 inventory uses abbreviated references that are not defined in EII-TG-EXT-001. They are treated as legacy aliases only. They MUST NOT be used as authoritative normative identifiers until the test catalog is revised to cite this register.

| Legacy reference | Proposed canonical requirement mapping | Disposition |
|---|---|---|
| DPR-001 | EII-TG-REQ-006 through EII-TG-REQ-010 | Too broad; split by identity, authority source, and record completeness. |
| DPR-003 | EII-TG-REQ-012 through EII-TG-REQ-017 | Too broad; split by scope dimension, preparation/execution, deny-overrides, and delegation inheritance. |
| DPR-014 | EII-TG-REQ-012, EII-TG-REQ-013, EII-TG-REQ-016 | Provisional; exact intended clause requires source-owner confirmation. |
| DPR-018 | EII-TG-REQ-018 through EII-TG-REQ-023 | Too broad; split by lifecycle event, propagation, execution-boundary recheck, and failure behavior. |
| DPR-025 | EII-TG-REQ-006 through EII-TG-REQ-017 | Undefined in parent specification; mapping is provisional, not authoritative. |
| AUTH-005 | EII-TG-REQ-012 through EII-TG-REQ-017, EII-TG-REQ-027 through EII-TG-REQ-029 | Too broad; exact original definition absent. |
| AUTH-007 | EII-TG-REQ-027 through EII-TG-REQ-035 | Too broad; split evaluation, binding, permit, and retry obligations. |
| AUTH-018 | EII-TG-REQ-027 through EII-TG-REQ-035 | Too broad; exact original definition absent. |
| AUTH-021 | EII-TG-REQ-030 through EII-TG-REQ-035 | Provisional execution-boundary mapping. |
| TR-001 | EII-TG-REQ-036 through EII-TG-REQ-045 | Too broad; split outcome separation, evidence, and privacy. |
| TR-020 | EII-TG-REQ-036 through EII-TG-REQ-045 | Undefined in parent specification; mapping is provisional. |

**Important:** These are migration hypotheses based on test scenario wording and parent-specification clauses. They are not claims that the old identifiers were correctly defined elsewhere. The next test-catalog revision must replace them with canonical identifiers after the test oracle is reviewed.

## 8. Coverage and verification controls

Each canonical requirement must receive a traceability disposition in EII-TG-RTM-001:

- **Specified:** requirement is present in this register and anchored to a source clause.
- **Contracted:** applicable schema or interface contract exists.
- **Implemented:** identifiable code enforces the requirement.
- **Verified:** reproducible test evidence demonstrates the required behavior.
- **Independently evaluated:** a reviewer outside the implementation team has assessed or reproduced the control.
- **Not applicable:** only with a written rationale and profile-specific boundary.

No requirement may be called verified solely because a schema file exists or a scenario appears in a test inventory.

### 8.1 Minimum evidence record for a test

Every executed test MUST, as a project acceptance rule, retain:

1. Canonical requirement ID(s) and test case ID.
2. Repository commit SHA and release/profile version.
3. Runtime, dependency, and test-environment versions.
4. Fixture identifier and cryptographic digest.
5. Preconditions and exact execution command or reproducible procedure.
6. Expected result and observed result.
7. Provider calls or proof that no external side effect occurred.
8. Pass/fail/blocked status and failure details.
9. Log/artifact references and timestamp.
10. Reviewer identity or attributable automation identity.

This is an EII project evidence requirement for the conformance suite; it must not be confused with an already implemented feature of the extension runtime.

## 9. Acceptance criteria for this register

This candidate may be promoted only after:

- Each mandatory requirement has one stable identifier and one primary obligation.
- Requirement text is checked against every normative statement in EII-TG-EXT-001.
- Legacy test references are replaced or explicitly retained as deprecated aliases.
- Every requirement is mapped to one or more verification methods.
- Requirements that require runtime behavior are not marked satisfied by JSON Schema alone.
- The RTM is updated to use canonical IDs.
- The 50-case inventory and 60-test v1.1 target are reconciled.
- Review comments and unresolved interpretations are recorded.

## 10. Current determination

**DETERMINATION: NORMATIVE REGISTER DRAFT — NOT VALIDATED.**

This register provides 54 mandatory requirement identifiers and five non-mandatory guidance identifiers derived from the current extension specification. The identifiers are a proposed controlled vocabulary. They have not yet been independently reviewed, fully reconciled against every implementation artifact, or demonstrated by executed tests.

The register does not establish implementation, security effectiveness, legal compliance, certification, independent evaluation, or production readiness.
