import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { evaluateTrajectoryAuthorization } from "../src/trajectory-authorization.mjs";

const fixtureUrl = new URL("../examples/trajectory-sales-demo.json", import.meta.url);
const fixture = JSON.parse(await readFile(fixtureUrl, "utf8"));
const now = fixture.evaluated_at;

function revokedEvents(events, recordId) {
  const activation = events.find((event) => event.delegation_record_id === recordId);
  return [
    ...events,
    {
      ...activation,
      event_id: "evt-sales-demo-revoke-001",
      event_type: "REVOKED",
      occurred_at: "2026-12-04T11:59:00.000Z",
      effective_at: "2026-12-04T11:59:00.000Z",
      reason_code: "DEMO_DELEGATION_REVOKED",
      evidence_references: ["demo:evidence:revocation-001"],
    },
  ];
}

const results = [];
for (const scenario of fixture.scenarios) {
  const events = scenario.revoked
    ? revokedEvents(fixture.lifecycle_events, fixture.delegation.record_id)
    : fixture.lifecycle_events;
  const base = {
    record: fixture.delegation,
    authorityValidationStatuses: { [fixture.delegation.record_id]: "validated" },
    lifecycleEvents: events,
    action: scenario.action,
    policy: fixture.policy,
    now,
    decisionId: `decision-${scenario.id}`,
    permitId: `permit-${scenario.id}`,
  };

  let result = await evaluateTrajectoryAuthorization(base);
  let confirmation;
  if (scenario.confirmation) {
    confirmation = {
      ...fixture.confirmation,
      action_digest: result.request_digest,
    };
    result = await evaluateTrajectoryAuthorization({ ...base, confirmation });
  }

  assert.equal(
    result.decision.decision,
    scenario.expected,
    `Scenario ${scenario.id} returned ${result.decision.decision}; expected ${scenario.expected}. Reasons: ${result.decision.reason_codes.join(", ")}`,
  );
  if (scenario.expected !== "ALLOW") {
    assert.equal(result.decision.permit, null, `Scenario ${scenario.id} must not issue permit metadata.`);
  }
  if (scenario.expected === "ALLOW") {
    assert.equal(result.permit_issuance_eligible, true);
    assert.equal(result.decision.permit.single_use, true);
    assert.equal(result.decision.action_binding.request_digest, result.request_digest);
  }

  results.push({
    scenario_id: scenario.id,
    expected: scenario.expected,
    actual: result.decision.decision,
    reason_codes: result.decision.reason_codes,
    permit_issuance_eligible: result.permit_issuance_eligible,
    request_digest: result.request_digest,
  });
}

console.log(JSON.stringify({
  result: "pass",
  dataset: "trajectory-sales-demo",
  data_classification: fixture.demo_notice,
  policy: fixture.policy,
  scenario_count: results.length,
  passed: results.length,
  failed: 0,
  results,
  claim_boundary: "This is a deterministic semantic-evaluator demonstration using synthetic records. It does not call a provider, persist a permit, or demonstrate production execution enforcement.",
}, null, 2));
