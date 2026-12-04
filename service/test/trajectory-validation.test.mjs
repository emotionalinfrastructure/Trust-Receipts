import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  validateDelegationLifecycleEvent,
  validateDelegationProvenanceRecord,
} from "../src/trajectory-validation.mjs";

const demo = JSON.parse(await readFile(new URL("../examples/trajectory-sales-demo.json", import.meta.url), "utf8"));

test("accepts a structurally valid DPR submitted as pending authority validation", () => {
  const record = structuredClone(demo.delegation);
  record.authority_source.validation_status = "pending";
  assert.deepEqual(validateDelegationProvenanceRecord(record), []);
});

test("rejects a DPR that self-asserts validated authority", () => {
  const record = structuredClone(demo.delegation);
  record.authority_source.validation_status = "validated";
  assert.ok(validateDelegationProvenanceRecord(record).some((error) => error.field === "authority_source"));
});

test("rejects unsupported DPR fields instead of silently accepting them", () => {
  const record = structuredClone(demo.delegation);
  record.unreviewed_authority = true;
  assert.ok(validateDelegationProvenanceRecord(record).some((error) => error.field === "$"));
});

test("accepts a well-formed lifecycle activation event", () => {
  assert.deepEqual(validateDelegationLifecycleEvent(demo.lifecycle_events[0]), []);
});

test("requires evidence references on lifecycle events", () => {
  const event = structuredClone(demo.lifecycle_events[0]);
  event.evidence_references = [];
  assert.ok(validateDelegationLifecycleEvent(event).some((error) => error.field === "evidence_references"));
});

test("restricts revocation to an authorized actor class", () => {
  const event = structuredClone(demo.lifecycle_events[0]);
  event.event_type = "REVOKED";
  event.actor.actor_type = "system";
  assert.ok(validateDelegationLifecycleEvent(event).some((error) => error.field === "actor.actor_type"));
});
