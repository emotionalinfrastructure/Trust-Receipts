import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateTrajectoryAuthorization } from "../src/trajectory-authorization.mjs";

const fixture = JSON.parse(await readFile(new URL("../examples/trajectory-sales-demo.json", import.meta.url), "utf8"));

function withRevocation(events, recordId) {
  const activation = events.find((event) => event.delegation_record_id === recordId);
  return [...events, {
    ...activation,
    event_id: "evt-sales-demo-test-revoke",
    event_type: "REVOKED",
    occurred_at: "2026-12-04T11:59:00.000Z",
    effective_at: "2026-12-04T11:59:00.000Z",
    reason_code: "DEMO_DELEGATION_REVOKED",
    evidence_references: ["demo:evidence:revocation-test"],
  }];
}

for (const scenario of fixture.scenarios) {
  test(`sales demo: ${scenario.id} produces ${scenario.expected}`, async () => {
    const events = scenario.revoked
      ? withRevocation(fixture.lifecycle_events, fixture.delegation.record_id)
      : fixture.lifecycle_events;
    const input = {
      record: fixture.delegation,
      authorityValidationStatuses: { [fixture.delegation.record_id]: "validated" },
      lifecycleEvents: events,
      action: scenario.action,
      policy: fixture.policy,
      now: fixture.evaluated_at,
      decisionId: `test-decision-${scenario.id}`,
      permitId: `test-permit-${scenario.id}`,
    };
    let result = await evaluateTrajectoryAuthorization(input);
    if (scenario.confirmation) {
      result = await evaluateTrajectoryAuthorization({
        ...input,
        confirmation: {
          ...fixture.confirmation,
          action_digest: result.request_digest,
        },
      });
    }
    assert.equal(result.decision.decision, scenario.expected);
    assert.equal(result.permit_issuance_eligible, scenario.expected === "ALLOW");
    if (scenario.expected !== "ALLOW") assert.equal(result.decision.permit, null);
  });
}
