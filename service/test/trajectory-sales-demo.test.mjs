import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateTrajectoryAuthorization } from "../src/trajectory-authorization.mjs";

const fixture = JSON.parse(await readFile(new URL("../examples/trajectory-sales-demo.json", import.meta.url), "utf8"));

function authorityStatusMap(record, data) {
  const events = data.authority_validation_events
    .filter((event) => event.delegation_record_id === record.record_id)
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
  const latest = events.at(-1);
  if (!latest) return { [record.record_id]: "pending" };
  if (latest.validator_key_prefix === data.submitted_by_key_prefix) {
    throw new Error("DPR submitter cannot validate their own authority source.");
  }
  if (!["validated", "invalid"].includes(latest.outcome)) {
    throw new Error("Authority validation event has an unsupported outcome.");
  }
  return { [record.record_id]: latest.outcome };
}

test("sales fixture derives authority validation from a distinct validator event", () => {
  const statuses = authorityStatusMap(fixture.delegation, fixture);
  assert.equal(fixture.delegation.authority_source.validation_status, "pending");
  assert.equal(statuses[fixture.delegation.record_id], "validated");
  assert.notEqual(
    fixture.authority_validation_events[0].validator_key_prefix,
    fixture.submitted_by_key_prefix,
  );
});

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
      authorityValidationStatuses: authorityStatusMap(fixture.delegation, fixture),
      lifecycleEvents: events,
      action: { ...scenario.action, delegate_id: fixture.delegation.delegate.delegate_id },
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
