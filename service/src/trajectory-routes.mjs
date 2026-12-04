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
function requireFreshConfirmationDecision(createdAt, env) {
  const ttlSeconds = Number(env.DECISION_TTL_SECONDS ?? 600);
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 3600) {
    fail(500, "CONFIRMATION_TTL_CONFIGURATION_INVALID", "DECISION_TTL_SECONDS must be an integer between 60 and 3600.");
  }
  const createdMs = Date.parse(createdAt);
  const ageMs = Date.now() - createdMs;
  if (!Number.isFinite(createdMs) || ageMs < 0 || ageMs > ttlSeconds * 1000) {
    fail(410, "CONFIRMATION_WINDOW_EXPIRED", "The confirmation decision is outside its permitted confirmation window. Create a new authorization decision.");
  }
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

  const head = await env.DB.prepare(
    "SELECT version, state, last_effective_at, last_event_id FROM trajectory_lifecycle_heads WHERE organization_id = ? AND delegation_record_id = ?"
  ).bind(actor.organization_id,recordId).first();
  if (!head) fail(409, "LIFECYCLE_HEAD_UNAVAILABLE", "The lifecycle concurrency-control head is missing; this DPR cannot be changed.");
  if (Date.parse(event.effective_at) < Date.parse(head.last_effective_at)) {
    fail(409, "BACKDATED_LIFECYCLE_EVENT", "Backdated lifecycle events require a governed correction workflow.");
  }

  const recordExpiry = stored.record.temporal.expires_at ? Date.parse(stored.record.temporal.expires_at) : null;
  if (event.event_type === "ACTIVATED" && recordExpiry !== null && Date.parse(event.effective_at) >= recordExpiry) {
    fail(409, "ACTIVATION_AFTER_EXPIRY", "An expired delegation cannot be activated.");
  }
  if (event.event_type === "EXPIRY_OBSERVED" &&
      (recordExpiry === null || Date.now() < recordExpiry || Date.parse(event.effective_at) < recordExpiry)) {
    fail(409, "EXPIRY_NOT_ESTABLISHED", "Expiry observation requires a reached DPR expiry timestamp.");
  }

  const transitions = {
    ACTIVATED:["pending"],
    SUSPENDED:["active"],
    SUSPENSION_LIFTED:["suspended"],
    REVOKED:["active","suspended"],
    EXPIRY_OBSERVED:["active","suspended"]
  };
  if (!transitions[event.event_type]?.includes(head.state)) {
    fail(409, "INVALID_LIFECYCLE_TRANSITION", "Event is not valid from lifecycle state " + head.state + ".");
  }
  const nextVersion = head.version + 1;
  const nextState = {
    ACTIVATED:"active",
    SUSPENDED:"suspended",
    SUSPENSION_LIFTED:"active",
    REVOKED:"revoked",
    EXPIRY_OBSERVED:"expired"
  }[event.event_type];
  const digest = await digestCanonicalValue(event);
  const createdAt = isoNow();
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE trajectory_lifecycle_heads SET version = version + 1, state = ?, last_effective_at = ?, last_event_id = ?, updated_at = ? WHERE organization_id = ? AND delegation_record_id = ? AND version = ? AND state = ? AND last_effective_at = ?"
    ).bind(nextState,event.effective_at,event.event_id,createdAt,actor.organization_id,recordId,head.version,head.state,head.last_effective_at),
    env.DB.prepare(
      "INSERT INTO trajectory_lifecycle_events (event_id, organization_id, delegation_record_id, event_type, occurred_at, effective_at, actor_id, actor_type, authority_reference, reason_code, evidence_references_json, event_digest, event_json, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM trajectory_lifecycle_heads WHERE organization_id = ? AND delegation_record_id = ? AND version = ? AND last_event_id = ?)"
    ).bind(
      event.event_id,actor.organization_id,recordId,event.event_type,event.occurred_at,event.effective_at,
      event.actor.actor_id,event.actor.actor_type,event.authority_reference,event.reason_code,
      JSON.stringify(event.evidence_references),digest,JSON.stringify(event),createdAt,
      actor.organization_id,recordId,head.version+1,event.event_id
    )
  ]);
  const headChanged = results?.[0]?.meta?.changes ?? 0;
  const eventInserted = results?.[1]?.meta?.changes ?? 0;
  if (headChanged !== 1 || eventInserted !== 1) {
    fail(409, "LIFECYCLE_CONCURRENT_MODIFICATION", "Another lifecycle transition changed the delegation head. Reload the current lifecycle and retry only after re-evaluation.");
  }
  return response(request, env, { record_id:recordId, event_id:event.event_id, event_type:event.event_type, event_digest:digest, state_version:nextVersion, created_at:createdAt },201);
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
  const lifecycleVersions = {};
  for (const item of records) {
    const versionRow = await env.DB.prepare("SELECT version FROM trajectory_lifecycle_heads WHERE organization_id = ? AND delegation_record_id = ?").bind(actor.organization_id,item.record_id).first();
    if (!versionRow) fail(409, "LIFECYCLE_VERSION_UNAVAILABLE", "A delegation in the parent chain has no lifecycle version.");
    lifecycleVersions[item.record_id] = Number(versionRow.version ?? 0);
  }
  const statuses = {};
  for (const item of records) statuses[item.record_id] = await getAuthorityStatus(env, actor.organization_id, item.record_id);
  const policy = body.policy;
  if (!policy || typeof policy.policy_id !== "string" || !policy.policy_id || typeof policy.policy_version !== "string" || !policy.policy_version) fail(422, "POLICY_ID_REQUIRED", "A policy_id and policy_version are required for traceable evaluation.");
  const action = body.action ?? {};
  const requestDigest = await digestCanonicalValue({
    delegation_record_id:recordId,
    policy_id:policy.policy_id,
    policy_version:policy.policy_version,
    delegate_id:action.delegate_id ?? null,
    action_id:action.action_id ?? null,
    action_type:action.action_type ?? null,
    target:action.target ?? null,
    recipient:action.recipient ?? null,
    purpose_code:action.purpose_code ?? null,
    consequence_class:action.consequence_class ?? null,
    parameters:action.parameters ?? {}
  });

  let confirmation = null;
  let confirmationEventId = null;
  if (body.confirmation_decision_id !== undefined) {
    if (typeof body.confirmation_decision_id !== "string" || !body.confirmation_decision_id) {
      fail(422, "INVALID_CONFIRMATION_DECISION_ID", "confirmation_decision_id must be a non-empty decision identifier.");
    }
    const pendingRow = await env.DB.prepare(
      "SELECT decision_id, delegation_record_id, decision_json, created_at FROM trajectory_authorization_decisions WHERE organization_id = ? AND decision_id = ?"
    ).bind(actor.organization_id,body.confirmation_decision_id).first();
    if (!pendingRow || pendingRow.delegation_record_id !== recordId) {
      fail(404, "CONFIRMATION_DECISION_NOT_FOUND", "The referenced confirmation decision does not exist for this DPR.");
    }
    requireFreshConfirmationDecision(pendingRow.created_at,env);
    const pendingSnapshot = JSON.parse(pendingRow.decision_json);
    const pendingDecision = pendingSnapshot.decision ?? pendingSnapshot;
    if (pendingDecision.decision !== "REQUIRE_CONFIRMATION" ||
        pendingDecision.action_binding?.request_digest !== requestDigest ||
        (pendingDecision.action_binding?.recipient ?? null) !== (action.recipient ?? null)) {
      fail(409, "CONFIRMATION_DECISION_MISMATCH", "The confirmation decision does not match this action, recipient, or required-confirmation state.");
    }
    const confirmationRow = await env.DB.prepare(
      "SELECT event_id, action_digest, recipient, confirmation_reference, confirmed_at FROM trajectory_human_confirmation_events WHERE organization_id = ? AND delegation_record_id = ? AND decision_id = ? AND action_digest = ? AND recipient IS ? LIMIT 1"
    ).bind(actor.organization_id,recordId,body.confirmation_decision_id,requestDigest,action.recipient ?? null).first();
    if (!confirmationRow) fail(409, "PRINCIPAL_CONFIRMATION_NOT_FOUND", "No principal-bound confirmation exists for this decision and exact action.");
    confirmationEventId = confirmationRow.event_id;
    confirmation = {
      status:"confirmed",
      action_digest:confirmationRow.action_digest,
      recipient:confirmationRow.recipient,
      confirmation_reference:confirmationRow.confirmation_reference,
      confirmed_at:confirmationRow.confirmed_at
    };
  }

  const decisionId = randomId("tg_decision");
  const permitId = randomId("tg_permit");
  const evaluatedAt = isoNow();
  const evaluated = await evaluateTrajectoryAuthorization({
    record:stored.record,
    ancestors:chain.ancestors,
    lifecycleEvents:events,
    authorityValidationStatuses:statuses,
    action,
    contextConstraintResults:{},
    confirmation,
    policy,
    now:evaluatedAt,
    decisionId,
    permitId
  });
  const decision = evaluated.decision;
  const snapshot = {
    decision,
    evaluation_snapshot:{
      action,
      policy,
      context_constraint_results:{},
      confirmation_event_id:confirmationEventId,
      confirmation_decision_id:body.confirmation_decision_id ?? null,
      lifecycle_versions:lifecycleVersions
    }
  };
  const token = decision.decision === "ALLOW" && evaluated.permit_issuance_eligible
    ? randomToken("tg_exec")
    : null;
  const tokenHash = token ? await sha256Text(token) : null;
  const createdAt = isoNow();
  const statements = [
    env.DB.prepare("INSERT INTO trajectory_authorization_decisions (decision_id, organization_id, delegation_record_id, action_id, request_digest, decision, decision_json, created_at, confirmation_event_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
      decisionId,actor.organization_id,recordId,decision.action_binding.action_id,evaluated.request_digest ?? "sha256:"+"0".repeat(64),decision.decision,JSON.stringify(snapshot),createdAt,confirmationEventId
    )
  ];
  let permitEvent = null;
  if (token && decision.permit) {
    permitEvent = {
      event_id:randomId("tg_permit_event"),
      permit_id:decision.permit.permit_id,
      event_type:"ISSUED",
      actor_id:actor.key_prefix,
      occurred_at:createdAt,
      reason_code:"AUTHORIZATION_ALLOW",
      event_json:null
    };
    permitEvent.event_json = JSON.stringify(permitEvent);
    statements.push(
      env.DB.prepare("INSERT INTO trajectory_permits (permit_id, organization_id, decision_id, token_hash, request_digest, state, issued_at, expires_at) VALUES (?, ?, ?, ?, ?, 'ISSUED', ?, ?)").bind(
        decision.permit.permit_id,actor.organization_id,decisionId,tokenHash,evaluated.request_digest,createdAt,decision.permit.expires_at
      ),
      env.DB.prepare("INSERT INTO trajectory_permit_events (event_id, permit_id, event_type, actor_id, occurred_at, reason_code, event_json) VALUES (?, ?, 'ISSUED', ?, ?, 'AUTHORIZATION_ALLOW', ?)").bind(
        permitEvent.event_id,decision.permit.permit_id,actor.key_prefix,createdAt,permitEvent.event_json
      )
    );
    for (const [delegationRecordId, lifecycleVersion] of Object.entries(lifecycleVersions)) {
      statements.push(
        env.DB.prepare("INSERT INTO trajectory_permit_lifecycle_bindings (permit_id, organization_id, delegation_record_id, lifecycle_version) VALUES (?, ?, ?, ?)").bind(
          decision.permit.permit_id,actor.organization_id,delegationRecordId,lifecycleVersion
        )
      );
    }
    if (confirmationEventId) {
      const consumptionId = randomId("tg_confirmation_consumed");
      const consumption = {
        event_id:consumptionId,
        confirmation_event_id:confirmationEventId,
        decision_id:decisionId,
        permit_id:decision.permit.permit_id,
        consumed_at:createdAt
      };
      statements.push(env.DB.prepare("INSERT INTO trajectory_confirmation_consumption_events (event_id, organization_id, confirmation_event_id, decision_id, permit_id, consumed_at, event_json) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
        consumptionId,actor.organization_id,confirmationEventId,decisionId,decision.permit.permit_id,createdAt,JSON.stringify(consumption)
      ));
    }
  }
  try {
    await env.DB.batch(statements);
  } catch (error) {
    const message = String(error?.message ?? "");
    if (confirmationEventId && message.includes("trajectory_authorization_decisions.confirmation_event_id")) {
      fail(409, "CONFIRMATION_ALREADY_CONSUMED", "This principal confirmation has already been used for an authorization decision.");
    }
    if (message.includes("trajectory_permits.organization_id") && message.includes("trajectory_permits.request_digest")) {
      fail(409, "ACTION_PERMIT_ALREADY_ISSUED", "A permit for this exact action digest is already issued or has been claimed. Use a new action ID for a distinct operation.");
    }
    throw error;
  }
  return response(request, env, {
    decision,
    request_digest:evaluated.request_digest,
    permit_issuance_eligible:evaluated.permit_issuance_eligible,
    execution_authority:token ? "ISSUED_UNCLAIMED" : "NOT_ISSUED",
    execution_permit:token,
    permit_id:decision.permit?.permit_id ?? null,
    confirmation_required:decision.decision === "REQUIRE_CONFIRMATION",
    confirmation_endpoint:decision.decision === "REQUIRE_CONFIRMATION" ? "/v1/trajectory/decisions/"+decisionId+"/confirm" : null,
    claim_endpoint:token ? "/v1/trajectory/permits/claim" : null,
    execution_boundary:"A short-lived one-use opaque permit is issued only for ALLOW. The claim endpoint revalidates current state and atomically consumes it before provider submission. This service does not call an external provider."
  },201);
}

export async function confirmTrajectoryDecision(request, env, decisionId) {
  const actor = await auth(request, env, "trajectory:confirm");
  const row = await env.DB.prepare("SELECT decision_id, delegation_record_id, decision, decision_json, created_at FROM trajectory_authorization_decisions WHERE organization_id = ? AND decision_id = ?").bind(actor.organization_id,decisionId).first();
  if (!row) fail(404, "DECISION_NOT_FOUND", "The authorization decision does not exist.");
  const snapshot = JSON.parse(row.decision_json);
  const decision = snapshot.decision ?? snapshot;
  if (decision.decision !== "REQUIRE_CONFIRMATION") fail(409, "CONFIRMATION_NOT_REQUIRED", "Only a decision currently requiring confirmation can receive a confirmation attestation.");
  requireFreshConfirmationDecision(row.created_at,env);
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

export async function claimTrajectoryPermit(request, env) {
  const actor = await auth(request, env, "trajectory:permits:claim");
  const body = await json(request);
  if (typeof body.execution_permit !== "string" || body.execution_permit.length < 20 ||
      typeof body.request_digest !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(body.request_digest)) {
    fail(422, "PERMIT_CLAIM_INPUT_INVALID", "execution_permit and a SHA-256 request_digest are required.");
  }
  const tokenHash = await sha256Text(body.execution_permit);
  const permit = await env.DB.prepare("SELECT permit_id, organization_id, decision_id, token_hash, request_digest, state, issued_at, expires_at, claimed_at FROM trajectory_permits WHERE organization_id = ? AND token_hash = ?").bind(actor.organization_id,tokenHash).first();
  if (!permit) fail(404, "PERMIT_NOT_FOUND", "The execution permit does not exist.");
  if (permit.state !== "ISSUED") fail(409, "PERMIT_ALREADY_CONSUMED", "The execution permit is not in the ISSUED state.");
  if (permit.request_digest !== body.request_digest) fail(409, "PERMIT_DIGEST_MISMATCH", "The supplied request digest does not match the permit binding.");
  const now = isoNow();
  if (Date.parse(permit.expires_at) <= Date.parse(now)) {
    const eventId = randomId("tg_permit_event");
    const event = {event_id:eventId,permit_id:permit.permit_id,event_type:"EXPIRED",actor_id:actor.key_prefix,occurred_at:now,reason_code:"PERMIT_EXPIRED"};
    try {
      await env.DB.batch([
        env.DB.prepare("UPDATE trajectory_permits SET state = 'EXPIRED' WHERE permit_id = ? AND organization_id = ? AND state = 'ISSUED'").bind(permit.permit_id,actor.organization_id),
        env.DB.prepare("INSERT INTO trajectory_permit_events (event_id, permit_id, event_type, actor_id, occurred_at, reason_code, event_json) SELECT ?, permit_id, 'EXPIRED', ?, ?, 'PERMIT_EXPIRED', ? FROM trajectory_permits WHERE permit_id = ? AND organization_id = ? AND state = 'EXPIRED'").bind(eventId,actor.key_prefix,now,JSON.stringify(event),permit.permit_id,actor.organization_id)
      ]);
    } catch {
      fail(409, "PERMIT_STATE_CONFLICT", "The permit expiry transition was already processed by another request.");
    }
    fail(409, "PERMIT_EXPIRED", "The execution permit has expired and cannot be claimed.");
  }
  const decisionRow = await env.DB.prepare("SELECT decision_id, organization_id, delegation_record_id, decision, decision_json FROM trajectory_authorization_decisions WHERE organization_id = ? AND decision_id = ?").bind(actor.organization_id,permit.decision_id).first();
  if (!decisionRow || decisionRow.decision !== "ALLOW") fail(409, "PERMIT_DECISION_UNAVAILABLE", "The original ALLOW decision is unavailable.");
  const originalSnapshot = JSON.parse(decisionRow.decision_json);
  const snapshot = originalSnapshot.evaluation_snapshot;
  if (!snapshot?.action || !snapshot?.policy) fail(409, "PERMIT_SNAPSHOT_UNAVAILABLE", "The original action and policy snapshot cannot be revalidated.");
  const stored = await getRecord(env,actor.organization_id,decisionRow.delegation_record_id);
  if (!stored) fail(409, "PERMIT_DPR_UNAVAILABLE", "The delegation record is unavailable.");
  if (actor.subject_type !== "delegate" || actor.subject_id !== stored.record.delegate.delegate_id) fail(403, "DELEGATE_IDENTITY_NOT_BOUND", "The claiming credential is not bound to the delegate identified by this DPR.");
  if ((stored.record.scope.context_constraints ?? []).length > 0) fail(409, "CONTEXT_CONSTRAINT_EVIDENCE_UNAVAILABLE", "This deployment has no trusted context-evidence registry; constrained permits cannot be claimed.");
  const chain = await getChain(env,actor.organization_id,stored.record);
  const records = [stored.record,...chain.ancestors];
  const events = await getEventsForChain(env,actor.organization_id,records);
  const statuses = {};
  const currentLifecycleVersions = {};
  for (const item of records) {
    statuses[item.record_id] = await getAuthorityStatus(env,actor.organization_id,item.record_id);
    const versionRow = await env.DB.prepare("SELECT version FROM trajectory_lifecycle_heads WHERE organization_id = ? AND delegation_record_id = ?").bind(actor.organization_id,item.record_id).first();
    if (!versionRow) fail(409, "LIFECYCLE_VERSION_UNAVAILABLE", "A delegation in the parent chain has no lifecycle version.");
    currentLifecycleVersions[item.record_id] = Number(versionRow.version ?? 0);
  }
  const bindingResult = await env.DB.prepare(
    "SELECT delegation_record_id, lifecycle_version FROM trajectory_permit_lifecycle_bindings WHERE organization_id = ? AND permit_id = ?"
  ).bind(actor.organization_id,permit.permit_id).all();
  const persistedLifecycleVersions = Object.fromEntries((bindingResult.results ?? []).map(row => [row.delegation_record_id,Number(row.lifecycle_version)]));
  const issuedLifecycleVersions = snapshot.lifecycle_versions ?? {};
  const bindingIds = Object.keys(persistedLifecycleVersions);
  const lifecycleBindingMismatch = bindingIds.length !== records.length || records.some(item =>
    !Object.prototype.hasOwnProperty.call(persistedLifecycleVersions,item.record_id) ||
    persistedLifecycleVersions[item.record_id] !== Number(issuedLifecycleVersions[item.record_id])
  );
  if (lifecycleBindingMismatch) fail(409, "PERMIT_LIFECYCLE_BINDING_UNAVAILABLE", "The permit's immutable lifecycle-version bindings are incomplete or inconsistent.");
  const lifecycleVersionMismatch = records.some(item =>
    !Object.prototype.hasOwnProperty.call(issuedLifecycleVersions,item.record_id) ||
    Number(issuedLifecycleVersions[item.record_id]) !== currentLifecycleVersions[item.record_id]
  );
  if (lifecycleVersionMismatch) {
    const staleEventId = randomId("tg_permit_event");
    const staleEvent = {event_id:staleEventId,permit_id:permit.permit_id,event_type:"REVOKED",actor_id:actor.key_prefix,occurred_at:now,reason_code:"LIFECYCLE_VERSION_CHANGED_BEFORE_CLAIM",lifecycle_versions:currentLifecycleVersions};
    await env.DB.batch([
      env.DB.prepare("UPDATE trajectory_permits SET state = 'REVOKED' WHERE permit_id = ? AND organization_id = ? AND state = 'ISSUED'").bind(permit.permit_id,actor.organization_id),
      env.DB.prepare("INSERT INTO trajectory_permit_events (event_id, permit_id, event_type, actor_id, occurred_at, reason_code, event_json) SELECT ?, permit_id, 'REVOKED', ?, ?, 'LIFECYCLE_VERSION_CHANGED_BEFORE_CLAIM', ? FROM trajectory_permits WHERE permit_id = ? AND organization_id = ? AND state = 'REVOKED'").bind(staleEventId,actor.key_prefix,now,JSON.stringify(staleEvent),permit.permit_id,actor.organization_id)
    ]);
    fail(409, "PERMIT_LIFECYCLE_CHANGED", "The delegation lifecycle changed after authorization. The permit has been revoked.");
  }
  const confirmationRow = snapshot.confirmation_event_id
    ? await env.DB.prepare(
        "SELECT event_id, action_digest, recipient, confirmation_reference, confirmed_at FROM trajectory_human_confirmation_events WHERE organization_id = ? AND delegation_record_id = ? AND event_id = ? AND action_digest = ? AND recipient IS ? LIMIT 1"
      ).bind(actor.organization_id,stored.record.record_id,snapshot.confirmation_event_id,permit.request_digest,snapshot.action.recipient ?? null).first()
    : null;
  const confirmation = confirmationRow ? {
    status:"confirmed",action_digest:confirmationRow.action_digest,recipient:confirmationRow.recipient,
    confirmation_reference:confirmationRow.confirmation_reference,confirmed_at:confirmationRow.confirmed_at
  } : null;
  const revalidationId = randomId("tg_revalidation");
  const evaluated = await evaluateTrajectoryAuthorization({
    record:stored.record,ancestors:chain.ancestors,lifecycleEvents:events,
    authorityValidationStatuses:statuses,action:snapshot.action,contextConstraintResults:{},
    confirmation,policy:snapshot.policy,now,decisionId:revalidationId
  });
  if (evaluated.decision.decision !== "ALLOW" || evaluated.request_digest !== permit.request_digest) {
    const eventId = randomId("tg_permit_event");
    const event = {event_id:eventId,permit_id:permit.permit_id,event_type:"REVOKED",actor_id:actor.key_prefix,occurred_at:now,reason_code:"PRE_CLAIM_REVALIDATION_FAILED",revalidation_decision:evaluated.decision};
    try {
      await env.DB.batch([
        env.DB.prepare("UPDATE trajectory_permits SET state = 'REVOKED' WHERE permit_id = ? AND organization_id = ? AND state = 'ISSUED'").bind(permit.permit_id,actor.organization_id),
        env.DB.prepare("INSERT INTO trajectory_permit_events (event_id, permit_id, event_type, actor_id, occurred_at, reason_code, event_json) SELECT ?, permit_id, 'REVOKED', ?, ?, 'PRE_CLAIM_REVALIDATION_FAILED', ? FROM trajectory_permits WHERE permit_id = ? AND organization_id = ? AND state = 'REVOKED'").bind(eventId,actor.key_prefix,now,JSON.stringify(event),permit.permit_id,actor.organization_id)
      ]);
    } catch {
      fail(409, "PERMIT_STATE_CONFLICT", "The permit revocation transition was already processed by another request.");
    }
    fail(409, "PERMIT_REVALIDATION_FAILED", "Current state no longer supports this permit: " + evaluated.decision.reason_codes.join(", "), { decision: evaluated.decision });
  }
  const revalidationSnapshot = {decision:evaluated.decision,evaluation_snapshot:snapshot,source_decision_id:permit.decision_id,permit_id:permit.permit_id};
  const claimedAt = isoNow();
  const eventId = randomId("tg_permit_event");
  const event = {event_id:eventId,permit_id:permit.permit_id,event_type:"CLAIMED",actor_id:actor.key_prefix,occurred_at:claimedAt,reason_code:"PRE_PROVIDER_REVALIDATION_PASSED",revalidation_decision_id:revalidationId,request_digest:permit.request_digest};
  let batch;
  try {
    batch = await env.DB.batch([
      env.DB.prepare("UPDATE trajectory_permits SET state = 'CLAIMED', claimed_at = ? WHERE permit_id = ? AND organization_id = ? AND token_hash = ? AND request_digest = ? AND state = 'ISSUED' AND expires_at > ? AND (SELECT COUNT(*) FROM trajectory_permit_lifecycle_bindings WHERE permit_id = ?) = ? AND NOT EXISTS (SELECT 1 FROM trajectory_permit_lifecycle_bindings b JOIN trajectory_lifecycle_heads h ON h.organization_id = b.organization_id AND h.delegation_record_id = b.delegation_record_id WHERE b.permit_id = trajectory_permits.permit_id AND h.version <> b.lifecycle_version)").bind(
        claimedAt,permit.permit_id,actor.organization_id,tokenHash,permit.request_digest,claimedAt,permit.permit_id,records.length
      ),
      env.DB.prepare("INSERT INTO trajectory_authorization_decisions (decision_id, organization_id, delegation_record_id, action_id, request_digest, decision, decision_json, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? FROM trajectory_permits WHERE permit_id = ? AND organization_id = ? AND state = 'CLAIMED' AND claimed_at = ?").bind(
        revalidationId,actor.organization_id,stored.record.record_id,snapshot.action.action_id,permit.request_digest,"ALLOW",JSON.stringify(revalidationSnapshot),claimedAt,permit.permit_id,actor.organization_id,claimedAt
      ),
      env.DB.prepare("INSERT INTO trajectory_permit_events (event_id, permit_id, event_type, actor_id, occurred_at, reason_code, event_json) SELECT ?, permit_id, 'CLAIMED', ?, ?, 'PRE_PROVIDER_REVALIDATION_PASSED', ? FROM trajectory_permits WHERE permit_id = ? AND organization_id = ? AND token_hash = ? AND state = 'CLAIMED' AND claimed_at = ?").bind(
        eventId,actor.key_prefix,claimedAt,JSON.stringify(event),permit.permit_id,actor.organization_id,tokenHash,claimedAt
      )
    ]);
  } catch {
    fail(409, "PERMIT_CLAIM_CONFLICT", "The permit was claimed concurrently or its one-use event could not be committed.");
  }
  const changed = batch?.[0]?.meta?.changes ?? 0;
  if (changed !== 1) {
    const latestVersions = {};
    for (const item of records) {
      const versionRow = await env.DB.prepare("SELECT version FROM trajectory_lifecycle_heads WHERE organization_id = ? AND delegation_record_id = ?").bind(actor.organization_id,item.record_id).first();
      latestVersions[item.record_id] = Number(versionRow?.version ?? -1);
    }
    const changedDuringClaim = records.some(item => latestVersions[item.record_id] !== issuedLifecycleVersions[item.record_id]);
    if (changedDuringClaim) {
      const staleEventId = randomId("tg_permit_event");
      const staleEvent = {event_id:staleEventId,permit_id:permit.permit_id,event_type:"REVOKED",actor_id:actor.key_prefix,occurred_at:isoNow(),reason_code:"LIFECYCLE_VERSION_CHANGED_DURING_CLAIM",lifecycle_versions:latestVersions};
      await env.DB.batch([
        env.DB.prepare("UPDATE trajectory_permits SET state = 'REVOKED' WHERE permit_id = ? AND organization_id = ? AND state = 'ISSUED'").bind(permit.permit_id,actor.organization_id),
        env.DB.prepare("INSERT INTO trajectory_permit_events (event_id, permit_id, event_type, actor_id, occurred_at, reason_code, event_json) SELECT ?, permit_id, 'REVOKED', ?, ?, 'LIFECYCLE_VERSION_CHANGED_DURING_CLAIM', ? FROM trajectory_permits WHERE permit_id = ? AND organization_id = ? AND state = 'REVOKED'").bind(staleEventId,actor.key_prefix,staleEvent.occurred_at,JSON.stringify(staleEvent),permit.permit_id,actor.organization_id)
      ]);
      fail(409, "PERMIT_LIFECYCLE_CHANGED", "A lifecycle event committed during permit claim. The permit was revoked; no provider action is authorized.");
    }
    fail(409, "PERMIT_ALREADY_CONSUMED", "Another request consumed this one-use permit before the claim completed.");
  }
  return response(request,env,{
    permit_id:permit.permit_id,
    decision_id:permit.decision_id,
    revalidation_decision_id:revalidationId,
    request_digest:permit.request_digest,
    claim_status:"CLAIMED",
    claimed_at:claimedAt,
    one_use:true,
    provider_execution:"NOT_PERFORMED",
    execution_boundary:"The permit has been atomically consumed after current-state revalidation. This service does not call the provider; the integrating system must submit only the exact action bound to this digest and record provider outcome separately."
  },201);
}

export async function getDelegation(request, env, recordId) {
  const actor = await auth(request, env, "trajectory:dprs:read");
  const stored = await getRecord(env, actor.organization_id, recordId);
  if (!stored) fail(404, "DPR_NOT_FOUND", "The delegation record does not exist.");
  const events = await getLifecycle(env, actor.organization_id, recordId);
  const authority = await getAuthorityStatus(env, actor.organization_id, recordId);
  return response(request, env, { record:stored.record, record_digest:(await digestCanonicalValue(stored.record)), authority_validation:authority ?? "pending", lifecycle_events:events });
}
