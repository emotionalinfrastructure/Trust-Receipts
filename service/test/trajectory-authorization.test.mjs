import test from "node:test";
import assert from "node:assert/strict";
import { evaluateTrajectoryAuthorization } from "../src/trajectory-authorization.mjs";

const NOW = "2026-12-04T12:00:00.000Z";
const policy = { policy_id: "eii.trajectory.authorization", policy_version: "0.1.0" };

function dpr(overrides = {}) {
  return {
    record_type: "delegation_provenance_record",
    schema_version: "0.1",
    record_id: "dpr-1",
    issued_at: "2026-12-01T00:00:00.000Z",
    principal: { principal_id: "principal-1", principal_type: "human" },
    authority_source: {
      source_type: "direct_instruction",
      source_reference: "instruction-1",
      validation_status: "validated",
    },
    delegate: { delegate_id: "agent-1", delegate_type: "ai_agent" },
    purpose: { purpose_code: "records.prepare", description: "Prepare an internal record" },
    scope: {
      allowed_actions: ["record.prepare"],
      denied_actions: [],
      allowed_resources: ["record:123"],
      denied_resources: [],
      allowed_recipients: ["internal:records"],
      denied_recipients: [],
      max_consequence_class: "C1",
      context_constraints: [],
    },
    constraints: {
      human_confirmation_required: false,
      data_reuse_allowed: false,
      onward_disclosure_allowed: false,
    },
    temporal: {
      effective_at: "2026-12-01T00:00:00.000Z",
      expires_at: "2026-12-05T00:00:00.000Z",
    },
    subdelegation: { allowed: false, max_depth: 0 },
    ...overrides,
  };
}

function activeEvent(recordId = "dpr-1") {
  return [{
    record_type: "delegation_lifecycle_event",
    schema_version: "0.1",
    event_id: "event-activate-1",
    event_type: "ACTIVATED",
    delegation_record_id: recordId,
    occurred_at: "2026-12-01T00:00:00.000Z",
    effective_at: "2026-12-01T00:00:00.000Z",
    actor: { actor_id: "principal-1", actor_type: "principal" },
    authority_reference: "authority-1",
    reason_code: "GRANT_ACTIVATED",
    evidence_references: ["evidence-1"],
  }];
}

function action(overrides = {}) {
  return {
    delegate_id: "agent-1",
    action_id: "action-1",
    action_type: "record.prepare",
    target: "record:123",
    recipient: "internal:records",
    purpose_code: "records.prepare",
    consequence_class: "C1",
    parameters: { document_version: "v3" },
    ...overrides,
  };
}

async function evaluate(overrides = {}) {
  const record = overrides.record ?? dpr();
  const ancestors = overrides.ancestors ?? [];
  const authorityValidationStatuses = {
    [record.record_id]: "validated",
    ...Object.fromEntries(ancestors.map((ancestor) => [ancestor.record_id, "validated"])),
    ...(overrides.authorityValidationStatuses ?? {}),
  };
  return evaluateTrajectoryAuthorization({
    record,
    ancestors,
    authorityValidationStatuses,
    lifecycleEvents: activeEvent(record.record_id),
    action: action(),
    policy,
    now: NOW,
    decisionId: "decision-1",
    permitId: "permit-1",
    ...overrides,
  });
}

test("does not trust a submitter-supplied validated status without a separate authority attestation", async () => {
  const record = dpr();
  const result = await evaluate({
    record,
    authorityValidationStatuses: {},
  });
  assert.equal(result.decision.decision, "INDETERMINATE");
  assert.ok(result.decision.reason_codes.includes("AUTHORITY_SOURCE_NOT_VALIDATED"));
  assert.equal(result.decision.permit, null);
});

test("denies when the independent authority attestation marks the source invalid", async () => {
  const record = dpr();
  const result = await evaluate({
    record,
    authorityValidationStatuses: { [record.record_id]: "invalid" },
  });
  assert.equal(result.decision.decision, "DENY");
  assert.ok(result.decision.reason_codes.includes("AUTHORITY_SOURCE_INVALID"));
});

test("permits an in-scope action with a short-lived, single-use, action-bound permit", async () => {
  const result = await evaluate();
  assert.equal(result.decision.decision, "ALLOW");
  assert.equal(result.permit_issuance_eligible, true);
  assert.equal(result.decision.permit.single_use, true);
  assert.equal(result.decision.action_binding.request_digest, result.request_digest);
  assert.equal(Date.parse(result.decision.permit.expires_at) - Date.parse(NOW), 60_000);
});

test("denies an action explicitly listed in both allowed and denied sets", async () => {
  const record = dpr({ scope: { ...dpr().scope, denied_actions: ["record.prepare"] } });
  const result = await evaluate({ record });
  assert.equal(result.decision.decision, "DENY");
  assert.ok(result.decision.reason_codes.includes("ACTION_EXPLICITLY_DENIED"));
  assert.equal(result.decision.permit, null);
});

test("denies an action attributed to a different delegate identity", async () => {
  const result = await evaluate({ action: action({ delegate_id: "agent-spoofed" }) });
  assert.equal(result.decision.decision, "DENY");
  assert.ok(result.decision.reason_codes.includes("DELEGATE_IDENTITY_MISMATCH"));
});

test("denies an action outside the resource boundary", async () => {
  const result = await evaluate({ action: action({ target: "record:999" }) });
  assert.equal(result.decision.decision, "DENY");
  assert.ok(result.decision.reason_codes.includes("RESOURCE_NOT_PERMITTED"));
});

test("denies an action above the consequence ceiling", async () => {
  const result = await evaluate({ action: action({ consequence_class: "C2" }) });
  assert.equal(result.decision.decision, "DENY");
  assert.ok(result.decision.reason_codes.includes("CONSEQUENCE_EXCEEDS_CEILING"));
});

test("returns indeterminate when the lifecycle has no activation event", async () => {
  const result = await evaluate({ lifecycleEvents: [] });
  assert.equal(result.decision.decision, "INDETERMINATE");
  assert.ok(result.decision.reason_codes.includes("DELEGATION_LIFECYCLE_UNESTABLISHED"));
});

test("denies a revoked delegation even when it was previously activated", async () => {
  const revoked = [...activeEvent(), {
    ...activeEvent()[0],
    event_id: "event-revoke-1",
    event_type: "REVOKED",
    occurred_at: "2026-12-04T11:00:00.000Z",
    effective_at: "2026-12-04T11:00:00.000Z",
    reason_code: "PRINCIPAL_REVOKED",
  }];
  const result = await evaluate({ lifecycleEvents: revoked });
  assert.equal(result.decision.decision, "DENY");
  assert.ok(result.decision.reason_codes.includes("DELEGATION_REVOKED"));
});

test("returns indeterminate when a required context constraint cannot be evaluated", async () => {
  const record = dpr({ scope: { ...dpr().scope, context_constraints: ["context.office-hours.v1"] } });
  const result = await evaluate({ record });
  assert.equal(result.decision.decision, "INDETERMINATE");
  assert.ok(result.decision.reason_codes.includes("CONTEXT_CONSTRAINT_UNVERIFIABLE"));
});

test("denies when a required context constraint is unsatisfied", async () => {
  const record = dpr({ scope: { ...dpr().scope, context_constraints: ["context.office-hours.v1"] } });
  const result = await evaluate({
    record,
    contextConstraintResults: { "context.office-hours.v1": { status: "unsatisfied" } },
  });
  assert.equal(result.decision.decision, "DENY");
  assert.ok(result.decision.reason_codes.includes("CONTEXT_CONSTRAINT_UNSATISFIED"));
});

test("requires confirmation bound to the exact action digest and recipient", async () => {
  const record = dpr({ constraints: { ...dpr().constraints, human_confirmation_required: true } });
  const pending = await evaluate({ record });
  assert.equal(pending.decision.decision, "REQUIRE_CONFIRMATION");
  const confirmation = {
    status: "confirmed",
    action_digest: pending.request_digest,
    recipient: "internal:records",
    confirmation_reference: "confirmation-1",
    confirmed_at: NOW,
  };
  const confirmed = await evaluate({ record, confirmation });
  assert.equal(confirmed.decision.decision, "ALLOW");
  assert.equal(confirmed.decision.confirmation_reference, "confirmation-1");
});

test("does not allow a child DPR when its parent is absent", async () => {
  const child = dpr({
    record_id: "dpr-child",
    principal: { principal_id: "agent-parent", principal_type: "service_identity" },
    parent_delegation: {
      parent_record_id: "dpr-parent",
      delegator_id: "agent-parent",
      delegation_depth: 1,
    },
  });
  const result = await evaluate({ record: child, lifecycleEvents: activeEvent("dpr-child") });
  assert.equal(result.decision.decision, "INDETERMINATE");
  assert.ok(result.decision.reason_codes.includes("PARENT_DPR_NOT_SUPPLIED"));
});

test("denies a child whose scope exceeds its parent", async () => {
  const parent = dpr({
    record_id: "dpr-parent",
    delegate: { delegate_id: "agent-parent", delegate_type: "ai_agent" },
    scope: { ...dpr().scope, allowed_resources: ["record:123"], max_consequence_class: "C0" },
    subdelegation: { allowed: true, max_depth: 2 },
  });
  const child = dpr({
    record_id: "dpr-child",
    principal: { principal_id: "agent-parent", principal_type: "service_identity" },
    parent_delegation: {
      parent_record_id: "dpr-parent",
      delegator_id: "agent-parent",
      delegation_depth: 1,
    },
  });
  const result = await evaluate({
    record: child,
    ancestors: [parent],
    lifecycleEvents: [...activeEvent("dpr-parent"), ...activeEvent("dpr-child")],
  });
  assert.equal(result.decision.decision, "DENY");
  assert.ok(result.decision.reason_codes.includes("CHILD_SCOPE_EXCEEDS_PARENT"));
});


test("does not allow confirmation for a different recipient", async () => {
  const record = dpr({ constraints: { ...dpr().constraints, human_confirmation_required: true } });
  const pending = await evaluate({ record });
  const confirmation = {
    status: "confirmed",
    action_digest: pending.request_digest,
    recipient: "external:recipient",
    confirmation_reference: "confirmation-2",
    confirmed_at: NOW,
  };
  const result = await evaluate({ record, confirmation });
  assert.equal(result.decision.decision, "REQUIRE_CONFIRMATION");
});

test("does not allow a child to weaken inherited human-confirmation requirements", async () => {
  const parent = dpr({
    record_id: "dpr-parent",
    delegate: { delegate_id: "agent-parent", delegate_type: "ai_agent" },
    constraints: { ...dpr().constraints, human_confirmation_required: true },
    subdelegation: { allowed: true, max_depth: 2 },
  });
  const child = dpr({
    record_id: "dpr-child",
    principal: { principal_id: "agent-parent", principal_type: "service_identity" },
    parent_delegation: {
      parent_record_id: "dpr-parent",
      delegator_id: "agent-parent",
      delegation_depth: 1,
    },
  });
  const result = await evaluate({
    record: child,
    ancestors: [parent],
    lifecycleEvents: [...activeEvent("dpr-parent"), ...activeEvent("dpr-child")],
  });
  assert.equal(result.decision.decision, "DENY");
  assert.ok(result.decision.reason_codes.includes("CHILD_CONFIRMATION_REQUIREMENT_WEAKENED"));
});


test("rejects a confirmation timestamp that is in the future", async () => {
  const record = dpr({ constraints: { ...dpr().constraints, human_confirmation_required: true } });
  const pending = await evaluate({ record });
  const confirmation = {
    status: "confirmed",
    action_digest: pending.request_digest,
    recipient: "internal:records",
    confirmation_reference: "confirmation-future",
    confirmed_at: "2026-12-04T12:00:01.000Z",
  };
  const result = await evaluate({ record, confirmation });
  assert.equal(result.decision.decision, "REQUIRE_CONFIRMATION");
});

test("returns indeterminate when an ancestor's own parent is missing", async () => {
  const root = dpr({
    record_id: "dpr-root",
    delegate: { delegate_id: "agent-root", delegate_type: "ai_agent" },
    subdelegation: { allowed: true, max_depth: 3 },
  });
  const parent = dpr({
    record_id: "dpr-parent",
    principal: { principal_id: "agent-root", principal_type: "service_identity" },
    delegate: { delegate_id: "agent-parent", delegate_type: "ai_agent" },
    parent_delegation: {
      parent_record_id: "dpr-root",
      delegator_id: "agent-root",
      delegation_depth: 1,
    },
    subdelegation: { allowed: true, max_depth: 3 },
  });
  const child = dpr({
    record_id: "dpr-child",
    principal: { principal_id: "agent-parent", principal_type: "service_identity" },
    parent_delegation: {
      parent_record_id: "dpr-parent",
      delegator_id: "agent-parent",
      delegation_depth: 2,
    },
  });
  const result = await evaluate({
    record: child,
    ancestors: [parent],
    lifecycleEvents: [...activeEvent("dpr-parent"), ...activeEvent("dpr-child")],
  });
  assert.equal(result.decision.decision, "INDETERMINATE");
  assert.ok(result.decision.reason_codes.includes("PARENT_CHAIN_INCOMPLETE"));
});


test("allows a child to add further restrictive context constraints", async () => {
  const parent = dpr({
    record_id: "dpr-parent",
    delegate: { delegate_id: "agent-parent", delegate_type: "ai_agent" },
    scope: { ...dpr().scope, context_constraints: ["context.parent.v1"] },
    subdelegation: { allowed: true, max_depth: 2 },
  });
  const child = dpr({
    record_id: "dpr-child",
    principal: { principal_id: "agent-parent", principal_type: "service_identity" },
    scope: { ...dpr().scope, context_constraints: ["context.parent.v1", "context.child.v1"] },
    parent_delegation: {
      parent_record_id: "dpr-parent",
      delegator_id: "agent-parent",
      delegation_depth: 1,
    },
  });
  const result = await evaluate({
    record: child,
    ancestors: [parent],
    lifecycleEvents: [...activeEvent("dpr-parent"), ...activeEvent("dpr-child")],
    contextConstraintResults: {
      "context.parent.v1": { status: "satisfied" },
      "context.child.v1": { status: "satisfied" },
    },
  });
  assert.equal(result.decision.decision, "ALLOW");
});

test("marks revocation state as revoked when a parent delegation is revoked", async () => {
  const parent = dpr({
    record_id: "dpr-parent",
    delegate: { delegate_id: "agent-parent", delegate_type: "ai_agent" },
    subdelegation: { allowed: true, max_depth: 2 },
  });
  const child = dpr({
    record_id: "dpr-child",
    principal: { principal_id: "agent-parent", principal_type: "service_identity" },
    parent_delegation: {
      parent_record_id: "dpr-parent",
      delegator_id: "agent-parent",
      delegation_depth: 1,
    },
  });
  const parentEvents = [
    ...activeEvent("dpr-parent"),
    {
      ...activeEvent("dpr-parent")[0],
      event_id: "parent-revoked",
      event_type: "REVOKED",
      occurred_at: "2026-12-04T11:00:00.000Z",
      effective_at: "2026-12-04T11:00:00.000Z",
      reason_code: "PARENT_REVOKED",
    },
  ];
  const result = await evaluate({
    record: child,
    ancestors: [parent],
    lifecycleEvents: [...parentEvents, ...activeEvent("dpr-child")],
  });
  assert.equal(result.decision.decision, "DENY");
  assert.equal(result.decision.revalidation.revocation_state, "revoked");
});
