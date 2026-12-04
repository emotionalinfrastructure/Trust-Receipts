import { evaluateTrajectoryAuthorization } from "./trajectory-authorization.mjs";
import {
  validateDelegationLifecycleEvent,
  validateDelegationProvenanceRecord,
} from "./trajectory-validation.mjs";
import { digestCanonicalValue } from "./canonical.mjs";
import { randomId, randomToken, sha256Text } from "./crypto.mjs";

function fail(status, code, message, details) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.details = details;
  throw error;
}
function isoNow() { return new Date().toISOString(); }
function parseScopes(value) {
  try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; }
  catch { return []; }
}
async function auth(request, env, scope) {
  const token = /^Bearer\s+(.+)$/iu.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) fail(401, "AUTHENTICATION_REQUIRED", "A bearer API key is required.");
  const hash = await sha256Text(token);
  const row = await env.DB.prepare("SELECT key_hash, organization_id, scopes_json, status, key_prefix, subject_id, subject_type FROM api_keys WHERE key_hash = ?").bind(hash).first();
  if (!row || row.status !== "active") fail(401, "INVALID_API_KEY", "The API key is invalid or inactive.");
  const scopes = parseScopes(row.scopes_json);
  if (!scopes.includes(scope) && !scopes.includes("admin:*")) fail(403, "INSUFFICIENT_SCOPE", "The API key lacks " + scope + ".");
  await env.DB.prepare("UPDATE api_keys SET last_used_at = ? WHERE key_hash = ?").bind(isoNow(), hash).run();
  return { organization_id: row.organization_id, key_prefix: row.key_prefix, subject_id: row.subject_id ?? null, subject_type: row.subject_type ?? null, scopes };
}
async function json(request) {
  const maxBytes = 256 * 1024;
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > maxBytes) fail(413, "BODY_TOO_LARGE", "Request body exceeds 256 KiB.");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) fail(413, "BODY_TOO_LARGE", "Request body exceeds 256 KiB.");
  let value;
  try { value = JSON.parse(text || "{}"); } catch { fail(400, "INVALID_JSON", "Request body must be valid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(422, "INVALID_BODY", "Request body must be a JSON object.");
  return value;
}
function response(request, env, body, status=200) {
  const origin = request.headers.get("origin");
  const allowed = String(env.ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()).filter(Boolean);
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", vary: "Origin" };
  if (origin && (allowed.includes(origin) || allowed.includes("*"))) headers["access-control-allow-origin"] = allowed.includes("*") ? "*" : origin;
  return new Response(JSON.stringify(body, null, 2), { status, headers });
}
async function getRecord(env, org, id) {
  const row = await env.DB.prepare("SELECT record_id, record_json, created_by_key_prefix FROM trajectory_dprs WHERE organization_id = ? AND record_id = ?").bind(org,id).first();
  if (!row) return null;
  return { ...row, record: JSON.parse(row.record_json) };
}
async function getAuthorityStatus(env, org, id) {
  const row = await env.DB.prepare("SELECT outcome FROM trajectory_authority_validation_events WHERE organization_id = ? AND delegation_record_id = ? ORDER BY occurred_at DESC, event_id DESC LIMIT 1").bind(org,id).first();
  return row?.outcome ?? null;
}
async function getLifecycle(env, org, id) {
  const result = await env.DB.prepare("SELECT event_json FROM trajectory_lifecycle_events WHERE organization_id = ? AND delegation_record_id = ? ORDER BY effective_at ASC, occurred_at ASC, event_id ASC").bind(org,id).all();
  return (result.results ?? []).map(row => JSON.parse(row.event_json));
}
async function getChain(env, org, record) {
  const ancestors = [];
  const seen = new Set([record.record_id]);
  let cursor = record;
  while (cursor.parent_delegation?.parent_record_id) {
    if (ancestors.length >= 32) fail(422, "PARENT_CHAIN_TOO_DEEP", "Delegation ancestry exceeds the supported depth.");
    const id = cursor.parent_delegation.parent_record_id;
    if (seen.has(id)) fail(422, "PARENT_CHAIN_CYCLE", "Delegation ancestry contains a cycle.");
    seen.add(id);
    const parent = await getRecord(env, org, id);
    if (!parent) return { ancestors: [], complete: false };
    ancestors.push(parent.record);
    cursor = parent.record;
  }
  ancestors.reverse();
  return { ancestors, complete: true };
}
async function getEventsForChain(env, org, records) {
  const all = [];
  for (const record of records) all.push(...await getLifecycle(env, org, record.record_id));
  return all;
}

export async function createDelegation(request, env) {
  const actor = await auth(request, env, "trajectory:dprs:write");
  const body = await json(request);
  const record = body.record;
  const errors = validateDelegationProvenanceRecord(record);
  if (errors.length) fail(422, "DPR_VALIDATION_FAILED", "Delegation provenance record is structurally invalid.", errors);
  if (record.authority_source.validation_status !== "pending") fail(422, "AUTHORITY_STATUS_MUST_BE_PENDING", "Submitted DPRs must begin pending independent authority validation.");
  if (record.parent_delegation) {
    const parent = await getRecord(env, actor.organization_id, record.parent_delegation.parent_record_id);
    if (!parent) fail(422, "PARENT_DPR_NOT_FOUND", "The referenced parent DPR does not exist in this organization.");
    if (parent.record.delegate.delegate_id !== record.principal.principal_id) fail(422, "PARENT_DELEGATOR_MISMATCH", "The parent delegate must be the child principal.");
  }
  const digest = await digestCanonicalValue(record);
  const createdAt = isoNow();
  await env.DB.prepare(
    "INSERT INTO trajectory_dprs (record_id, organization_id, schema_version, principal_id, delegate_id, parent_record_id, authority_validation_status, issued_at, effective_at, expires_at, record_digest, record_json, created_by_key_prefix, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)"
  ).bind(
    record.record_id, actor.organization_id, record.schema_version, record.principal.principal_id,
    record.delegate.delegate_id, record.parent_delegation?.parent_record_id ?? null,
    record.issued_at, record.temporal.effective_at, record.temporal.expires_at,
    digest, JSON.stringify(record), actor.key_prefix, createdAt
  ).run();
  return response(request, env, { record_id: record.record_id, organization_id: actor.organization_id, record_digest: digest, authority_validation: "pending", created_at: createdAt }, 201);
}

export async function validateDelegationAuthority(request, env, recordId) {
  const actor = await auth(request, env, "trajectory:authority:validate");
  const stored = await getRecord(env, actor.organization_id, recordId);
  if (!stored) fail(404, "DPR_NOT_FOUND", "The delegation record does not exist.");
  if (stored.created_by_key_prefix === actor.key_prefix) fail(403, "INDEPENDENT_VALIDATOR_REQUIRED", "The DPR submitter cannot validate their own authority.");
  const body = await json(request);
  if (!["validated","invalid"].includes(body.outcome) ||
      typeof body.evidence_reference !== "string" || !body.evidence_reference.trim() ||
      typeof body.validation_basis !== "string" || !body.validation_basis.trim() ||
      body.evidence_reference.length > 512 || body.validation_basis.length > 2000) {
    fail(422, "INVALID_AUTHORITY_ATTESTATION", "outcome, evidence_reference, and validation_basis are required and bounded.");
  }
  const existing = await env.DB.prepare("SELECT outcome FROM trajectory_authority_validation_events WHERE organization_id = ? AND delegation_record_id = ? LIMIT 1").bind(actor.organization_id,recordId).first();
  if (existing) fail(409, "AUTHORITY_ALREADY_ATTESTED", "Authority has already been attested. Corrections require a separately governed correction workflow.");
  const occurredAt = isoNow();
  const eventId = randomId("tg_auth");
  const event = { event_id:eventId, delegation_record_id:recordId, outcome:body.outcome, validator_key_prefix:actor.key_prefix, evidence_reference:body.evidence_reference, validation_basis:body.validation_basis, occurred_at:occurredAt };
  try {
    await env.DB.prepare("INSERT INTO trajectory_authority_validation_events (event_id, organization_id, delegation_record_id, outcome, validator_key_prefix, evidence_reference, validation_basis, occurred_at, event_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(eventId,actor.organization_id,recordId,body.outcome,actor.key_prefix,body.evidence_reference,body.validation_basis,occurredAt,JSON.stringify(event)).run();
  } catch (error) {
    if (String(error?.message ?? "").includes("UNIQUE constraint failed")) {
      fail(409, "AUTHORITY_ALREADY_ATTESTED", "Authority has already been attested. Corrections require a separately governed correction workflow.");
    }
    throw error;
  }
  return response(request, env, { record_id:recordId, authority_validation:body.outcome, event_id:eventId, occurred_at:occurredAt },201);
}

export async function appendDelegationLifecycleEvent(request, env, recordId) {
  const actor = await auth(request, env, "trajectory:lifecycle:write");
  const stored = await getRecord(env, actor.organization_id, recordId);
  if (!stored) fail(404, "DPR_NOT_FOUND", "The delegation record does not exist.");
  const event = await json(request);
  const errors = validateDelegationLifecycleEvent(event);
  if (errors.length) fail(422, "LIFECYCLE_EVENT_INVALID", "Lifecycle event is structurally invalid.", errors);
  if (event.delegation_record_id !== recordId) fail(422, "LIFECYCLE_RECORD_MISMATCH", "Event record ID does not match the route.");
  if (event.actor.actor_type !== "authorized_administrator") {
    fail(403, "LIFECYCLE_ACTOR_NOT_AUTHORIZED", "This endpoint currently accepts only explicitly scoped administrator events. Principal identity binding is not implemented.");
  }
  if (!actor.scopes.includes("trajectory:lifecycle:admin") && !actor.scopes.includes("admin:*")) fail(403, "ADMIN_LIFECYCLE_SCOPE_REQUIRED", "Administrative lifecycle changes require the separate admin scope.");
  if (event.actor.actor_id !== actor.key_prefix) fail(403, "LIFECYCLE_ACTOR_MISMATCH", "Administrative actor ID must match the authenticated API key prefix.");
  const now = Date.now();
  if (Date.parse(event.occurred_at) > now + 30000) fail(422, "EVENT_FROM_FUTURE", "Lifecycle event occurred_at cannot be in the future.");
  if (Date.parse(event.effective_at) > now + 30000) fail(422, "FUTURE_EFFECTIVE_EVENT_UNSUPPORTED", "Future-effective lifecycle events require a separately scheduled activation workflow.");
  if (Date.parse(event.effective_at) < Date.parse(stored.record.issued_at)) fail(422, "EVENT_PREDATES_DPR", "Lifecycle event cannot predate the DPR issuance.");
  const previous = await getLifecycle(env, actor.organization_id, recordId);
  if (previous.some(item => item.event_id === event.event_id)) fail(409, "DUPLICATE_LIFECYCLE_EVENT", "Lifecycle event ID already exists.");
  if (previous.some(item => item.event_type === "CORRECTION_RECORDED" || event.event_type === "CORRECTION_RECORDED")) fail(409, "CORRECTION_WORKFLOW_REQUIRED", "Correction events require a supersession workflow and are not accepted by this endpoint.");
  const latestEffective = previous.reduce((max,item) => Math.max(max,Date.parse(item.effective_at)), Date.parse(stored.record.issued_at));
  if (Date.parse(event.effective_at) < latestEffective) fail(409, "BACKDATED_LIFECYCLE_EVENT", "Backdated lifecycle events require a governed correction workflow.");
  let state = "pending";
  const recordExpiry = stored.record.temporal.expires_at ? Date.parse(stored.record.temporal.expires_at) : null;
  if (recordExpiry !== null && Date.now() >= recordExpiry) state = "expired";
  for (const item of previous) {
    if (item.event_type === "ACTIVATED" && state === "pending") state = "active";
    else if (item.event_type === "SUSPENDED" && state === "active") state = "suspended";
    else if (item.event_type === "SUSPENSION_LIFTED" && state === "suspended") state = "active";
    else if (item.event_type === "REVOKED") state = "revoked";
    else if (item.event_type === "EXPIRY_OBSERVED") state = "expired";
  }
  if (event.event_type === "ACTIVATED" && recordExpiry !== null && Date.parse(event.effective_at) >= recordExpiry) fail(409, "ACTIVATION_AFTER_EXPIRY", "An expired delegation cannot be activated.");
  if (event.event_type === "EXPIRY_OBSERVED" && (recordExpiry === null || Date.now() < recordExpiry || Date.parse(event.effective_at) < recordExpiry)) fail(409, "EXPIRY_NOT_ESTABLISHED", "Expiry observation requires a reached DPR expiry timestamp.");
  const transitions = { ACTIVATED: ["pending"], SUSPENDED: ["active"], SUSPENSION_LIFTED: ["suspended"], REVOKED: ["active","suspended"], EXPIRY_OBSERVED: ["active","suspended"] };
  if (!transitions[event.event_type]?.includes(state)) fail(409, "INVALID_LIFECYCLE_TRANSITION", "Event is not valid from lifecycle state " + state + ".");
  const digest = await digestCanonicalValue(event);
  const createdAt = isoNow();
  await env.DB.prepare("INSERT INTO trajectory_lifecycle_events (event_id, organization_id, delegation_record_id, event_type, occurred_at, effective_at, actor_id, actor_type, authority_reference, reason_code, evidence_references_json, event_digest, event_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
    event.event_id,actor.organization_id,recordId,event.event_type,event.occurred_at,event.effective_at,event.actor.actor_id,event.actor.actor_type,event.authority_reference,event.reason_code,JSON.stringify(event.evidence_references),digest,JSON.stringify(event),createdAt
  ).run();
  return response(request, env, { record_id:recordId, event_id:event.event_id, event_type:event.event_type, event_digest:digest, created_at:createdAt },201);
}

export async function authorizeTrajectoryAction(request, env) {
  const actor = await auth(request, env, "trajectory:authorize");
  const body = await json(request);
  const recordId = body.delegation_record_id;
  if (typeof recordId !== "string" || !recordId) fail(422, "DPR_ID_REQUIRED", "delegation_record_id is required.");
  const stored = await getRecord(env, actor.organization_id, recordId);
  if (!stored) fail(404, "DPR_NOT_FOUND", "The delegation record does not exist.");
  if (actor.subject_type !== "delegate" || actor.subject_id !== stored.record.delegate.delegate_id) fail(403, "DELEGATE_IDENTITY_NOT_BOUND", "The API credential is not bound to the delegate identified by this DPR.");
  if ((stored.record.scope.context_constraints ?? []).length > 0) fail(409, "CONTEXT_CONSTRAINT_EVIDENCE_UNAVAILABLE", "This deployment has no trusted context-evidence registry; constrained actions remain unavailable.");
  if (body.confirmation !== undefined) fail(422, "UNTRUSTED_CONFIRMATION_INPUT", "Human confirmation must be recorded through the principal-bound confirmation endpoint.");
  const chain = await getChain(env, actor.organization_id, stored.record);
  const records = [stored.record, ...chain.ancestors];
  const events = await getEventsForChain(env, actor.organization_id, records);
  const statuses = {};
  for (const item of records) statuses[item.record_id] = await getAuthorityStatus(env, actor.organization_id, item.record_id);
  const policy = body.policy;
  if (!policy || typeof policy.policy_id !== "string" || !policy.policy_id || typeof policy.policy_version !== "string" || !policy.policy_version) fail(422, "POLICY_ID_REQUIRED", "A policy_id and policy_version are required for traceable evaluation.");
  const action = body.action ?? {};
  const requestDigest = await digestCanonicalValue({
    delegation_record_id:recordId,
    delegate_id:action.delegate_id ?? null,
    action_id:action.action_id ?? null,
    action_type:action.action_type ?? null,
    target:action.target ?? null,
    recipient:action.recipient ?? null,
    purpose_code:action.purpose_code ?? null,
    consequence_class:action.consequence_class ?? null,
    parameters:action.parameters ?? {}
  });
  const confirmationRow = await env.DB.prepare(
    "SELECT event_id, action_digest, recipient, confirmation_reference, confirmed_at FROM trajectory_human_confirmation_events WHERE organization_id = ? AND delegation_record_id = ? AND action_digest = ? AND recipient IS ? ORDER BY confirmed_at DESC LIMIT 1"
  ).bind(actor.organization_id,recordId,requestDigest,action.recipient ?? null).first();
  const confirmation = confirmationRow ? {
    status:"confirmed",
    action_digest:confirmationRow.action_digest,
    recipient:confirmationRow.recipient,
    confirmation_reference:confirmationRow.confirmation_reference,
    confirmed_at:confirmationRow.confirmed_at
  } : null;
  const decisionId = randomId("tg_decision");
  const evaluated = await evaluateTrajectoryAuthorization({
    record:stored.record,
    ancestors:chain.ancestors,
    lifecycleEvents:events,
    authorityValidationStatuses:statuses,
    action,
    contextConstraintResults:{},
    confirmation,
    policy,
    now:isoNow(),
    decisionId
  });
  const decision = evaluated.decision;
  const snapshot = {
    decision,
    evaluation_snapshot:{
      action,
      policy,
      context_constraint_results:{},
      confirmation_event_id:confirmationRow?.event_id ?? null
    }
  };
  const createdAt = isoNow();
  let executionPermit = null;
  if (evaluated.permit_issuance_eligible && decision.permit) {
    executionPermit = randomToken("tg_permit");
    const tokenHash = await sha256Text(executionPermit);
    const permitId = decision.permit.permit_id;
    const permitEventId = randomId("tg_permit_event");
    const permitEvent = {
      event_id:permitEventId,permit_id:permitId,event_type:"ISSUED",
      actor_id:actor.key_prefix,occurred_at:createdAt,reason_code:"AUTHORIZATION_ALLOW",
      decision_id:decisionId,request_digest:evaluated.request_digest
    };
    await env.DB.batch([
      env.DB.prepare("INSERT INTO trajectory_authorization_decisions (decision_id, organization_id, delegation_record_id, action_id, request_digest, decision, decision_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
        decisionId,actor.organization_id,recordId,decision.action_binding.action_id,evaluated.request_digest,decision.decision,JSON.stringify(snapshot),createdAt
      ),
      env.DB.prepare("INSERT INTO trajectory_permits (permit_id, organization_id, decision_id, token_hash, request_digest, state, issued_at, expires_at, claimed_at) VALUES (?, ?, ?, ?, ?, 'ISSUED', ?, ?, NULL)").bind(
        permitId,actor.organization_id,decisionId,tokenHash,evaluated.request_digest,createdAt,decision.permit.expires_at
      ),
      env.DB.prepare("INSERT INTO trajectory_permit_events (event_id, permit_id, event_type, actor_id, occurred_at, reason_code, event_json) VALUES (?, ?, 'ISSUED', ?, ?, 'AUTHORIZATION_ALLOW', ?)").bind(
        permitEventId,permitId,actor.key_prefix,createdAt,JSON.stringify(permitEvent)
      )
    ]);
  } else {
    await env.DB.prepare("INSERT INTO trajectory_authorization_decisions (decision_id, organization_id, delegation_record_id, action_id, request_digest, decision, decision_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
      decisionId,actor.organization_id,recordId,decision.action_binding.action_id,evaluated.request_digest ?? "sha256:"+"0".repeat(64),decision.decision,JSON.stringify(snapshot),createdAt
    ).run();
  }
  return response(request, env, {
    decision,
    request_digest:evaluated.request_digest,
    permit_issuance_eligible:evaluated.permit_issuance_eligible,
    execution_authority:executionPermit ? "ISSUED_UNCLAIMED" : "NOT_ISSUED",
    execution_permit:executionPermit,
    permit_warning:executionPermit ? "This opaque permit is returned once. It is short-lived, action-bound, and one-use. Claim it immediately before provider submission; it is not proof that a provider executed the action." : null,
    confirmation_required:decision.decision === "REQUIRE_CONFIRMATION",
    confirmation_endpoint:decision.decision === "REQUIRE_CONFIRMATION" ? "/v1/trajectory/decisions/"+decisionId+"/confirm" : null,
    claim_endpoint:executionPermit ? "/v1/trajectory/permits/claim" : null,
    execution_boundary:"A permit claim is a pre-provider control only. This service does not invoke or verify an external provider."
  },201);
}

export async function confirmTrajectoryDecision(request, env, decisionId) {
  const actor = await auth(request, env, "trajectory:confirm");
  const row = await env.DB.prepare("SELECT decision_id, delegation_record_id, decision, decision_json FROM trajectory_authorization_decisions WHERE organization_id = ? AND decision_id = ?").bind(actor.organization_id,decisionId).first();
  if (!row) fail(404, "DECISION_NOT_FOUND", "The authorization decision does not exist.");
  const snapshot = JSON.parse(row.decision_json);
  const decision = snapshot.decision ?? snapshot;
  if (decision.decision !== "REQUIRE_CONFIRMATION") fail(409, "CONFIRMATION_NOT_REQUIRED", "Only a decision currently requiring confirmation can receive a confirmation attestation.");
  const stored = await getRecord(env,actor.organization_id,row.delegation_record_id);
  if (!stored) fail(404, "DPR_NOT_FOUND", "The delegation record does not exist.");
  const principalType = stored.record.principal.principal_type === "human" ? "human"
    : stored.record.principal.principal_type === "organization" ? "organization" : null;
  if (!principalType || actor.subject_type !== principalType || actor.subject_id !== stored.record.principal.principal_id) {
    fail(403, "PRINCIPAL_CONFIRMATION_IDENTITY_MISMATCH", "The confirming credential must be bound to the DPR principal identity and type.");
  }
  const body = await json(request);
  if (typeof body.confirmation_reference !== "string" || !body.confirmation_reference.trim() || body.confirmation_reference.length > 512) {
    fail(422, "CONFIRMATION_REFERENCE_REQUIRED", "confirmation_reference must be a non-empty bounded reference.");
  }
  const confirmedAt = isoNow();
  const eventId = randomId("tg_confirmation");
  const event = {
    event_id:eventId,
    decision_id:decisionId,
    delegation_record_id:row.delegation_record_id,
    action_digest:decision.action_binding.request_digest,
    recipient:decision.action_binding.recipient ?? null,
    confirmer_subject_id:actor.subject_id,
    confirmer_key_prefix:actor.key_prefix,
    confirmation_reference:body.confirmation_reference,
    confirmed_at:confirmedAt
  };
  await env.DB.prepare("INSERT INTO trajectory_human_confirmation_events (event_id, organization_id, decision_id, delegation_record_id, action_digest, recipient, confirmer_subject_id, confirmer_key_prefix, confirmation_reference, confirmed_at, event_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
    eventId,actor.organization_id,decisionId,row.delegation_record_id,event.action_digest,event.recipient,actor.subject_id,actor.key_prefix,event.confirmation_reference,confirmedAt,JSON.stringify(event)
  ).run();
  return response(request,env,{decision_id:decisionId,confirmation_event_id:eventId,status:"confirmed",action_digest:event.action_digest,recipient:event.recipient,confirmed_at:confirmedAt},201);
}

export async function getDelegation(request, env, recordId) {
  const actor = await auth(request, env, "trajectory:dprs:read");
  const stored = await getRecord(env, actor.organization_id, recordId);
  if (!stored) fail(404, "DPR_NOT_FOUND", "The delegation record does not exist.");
  const events = await getLifecycle(env, actor.organization_id, recordId);
  const authority = await getAuthorityStatus(env, actor.organization_id, recordId);
  return response(request, env, { record:stored.record, record_digest:(await digestCanonicalValue(stored.record)), authority_validation:authority ?? "pending", lifecycle_events:events });
}
