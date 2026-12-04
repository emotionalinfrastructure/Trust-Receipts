const DELEGATE_TYPES = new Set(["ai_agent", "software_service", "human_operator", "organization", "external_service"]);
const PRINCIPAL_TYPES = new Set(["human", "organization", "service_identity", "agent"]);
const AUTHORITY_TYPES = new Set(["direct_instruction", "organizational_policy", "parent_delegation", "contractual_authority", "administrative_authority", "statutory_authority", "other"]);
const ACTOR_TYPES = new Set(["principal", "authorized_administrator", "governance_service", "reviewer", "system"]);
const EVENT_TYPES = new Set(["ACTIVATED", "SUSPENDED", "SUSPENSION_LIFTED", "REVOKED", "EXPIRY_OBSERVED", "CORRECTION_RECORDED"]);
const CONSEQUENCE = new Set(["C0", "C1", "C2", "C3"]);
const DATE_TIME = /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$/u;

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function str(value, min = 1, max = 512) {
  return typeof value === "string" && value.length >= min && value.length <= max;
}
function dateTime(value) {
  return str(value, 1, 80) && DATE_TIME.test(value) && Number.isFinite(Date.parse(value));
}
function uniqueStringArray(value, { min = 0, max = 100, itemMax = 512 } = {}) {
  return Array.isArray(value) && value.length >= min && value.length <= max &&
    value.every((item) => str(item, 1, itemMax)) && new Set(value).size === value.length;
}
function exactKeys(value, allowed) {
  return object(value) && Object.keys(value).every((key) => allowed.has(key));
}

export function validateDelegationProvenanceRecord(record) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  if (!object(record)) return [{ field: "$", message: "must be an object" }];
  const top = new Set(["record_type", "schema_version", "record_id", "issued_at", "principal", "authority_source", "delegate", "parent_delegation", "purpose", "scope", "constraints", "temporal", "subdelegation", "extension"]);
  if (!exactKeys(record, top)) fail("$", "contains unsupported top-level properties");
  if (record.record_type !== "delegation_provenance_record" || record.schema_version !== "0.1") fail("record_type/schema_version", "unsupported record type or schema version");
  if (!str(record.record_id, 1, 256)) fail("record_id", "must be a non-empty identifier");
  if (!dateTime(record.issued_at)) fail("issued_at", "must be an RFC 3339 date-time with explicit offset");

  if (!object(record.principal) || !exactKeys(record.principal, new Set(["principal_id", "principal_type", "authentication_reference"])) ||
      !str(record.principal?.principal_id, 1, 256) || !PRINCIPAL_TYPES.has(record.principal?.principal_type)) {
    fail("principal", "must contain a valid principal_id and principal_type");
  }
  if (!object(record.authority_source) || !exactKeys(record.authority_source, new Set(["source_type", "source_reference", "policy_id", "policy_version", "evidence_reference", "validation_status"])) ||
      !AUTHORITY_TYPES.has(record.authority_source?.source_type) || !str(record.authority_source?.source_reference, 1, 512) ||
      !["pending", "invalid"].includes(record.authority_source?.validation_status)) {
    fail("authority_source", "must be structurally valid and submitted with validation_status pending or invalid; submitters cannot self-assert validated");
  }
  if (!object(record.delegate) || !exactKeys(record.delegate, new Set(["delegate_id", "delegate_type", "system_name", "system_version", "operator_id", "deployment_id"])) ||
      !str(record.delegate?.delegate_id, 1, 256) || !DELEGATE_TYPES.has(record.delegate?.delegate_type)) {
    fail("delegate", "must contain a valid delegate_id and delegate_type");
  }
  if (record.parent_delegation !== undefined && record.parent_delegation !== null) {
    const parent = record.parent_delegation;
    if (!exactKeys(parent, new Set(["parent_record_id", "delegator_id", "delegation_depth"])) ||
        !str(parent.parent_record_id, 1, 256) || !str(parent.delegator_id, 1, 256) ||
        !Number.isInteger(parent.delegation_depth) || parent.delegation_depth < 1 || parent.delegation_depth > 32) {
      fail("parent_delegation", "has an invalid parent reference or delegation depth");
    }
  }
  if (!object(record.purpose) || !exactKeys(record.purpose, new Set(["purpose_code", "description", "prohibited_uses"])) ||
      !/^[a-z][a-z0-9_.-]{1,127}$/u.test(record.purpose?.purpose_code ?? "") || !str(record.purpose?.description, 1, 2000) ||
      (record.purpose?.prohibited_uses !== undefined && !uniqueStringArray(record.purpose.prohibited_uses, { max: 100, itemMax: 500 }))) {
    fail("purpose", "must contain a valid purpose_code and description");
  }
  const scope = record.scope;
  if (!object(scope) || !exactKeys(scope, new Set(["allowed_actions", "denied_actions", "allowed_resources", "denied_resources", "allowed_recipients", "denied_recipients", "max_consequence_class", "context_constraints"])) ||
      !uniqueStringArray(scope?.allowed_actions, { min: 1, max: 100, itemMax: 128 }) ||
      !uniqueStringArray(scope?.denied_actions, { max: 100, itemMax: 128 }) ||
      !uniqueStringArray(scope?.allowed_resources, { max: 100 }) ||
      !uniqueStringArray(scope?.denied_resources, { max: 100 }) ||
      !uniqueStringArray(scope?.allowed_recipients, { max: 100 }) ||
      !uniqueStringArray(scope?.denied_recipients, { max: 100 }) ||
      !CONSEQUENCE.has(scope?.max_consequence_class) ||
      !uniqueStringArray(scope?.context_constraints, { max: 64, itemMax: 128 })) {
    fail("scope", "contains invalid action/resource/recipient lists, consequence ceiling, or context references");
  }
  const constraints = record.constraints;
  if (!object(constraints) || !exactKeys(constraints, new Set(["human_confirmation_required", "data_reuse_allowed", "onward_disclosure_allowed", "confirmation_policy_reference", "retention_policy_reference"])) ||
      typeof constraints?.human_confirmation_required !== "boolean" || typeof constraints?.data_reuse_allowed !== "boolean" ||
      typeof constraints?.onward_disclosure_allowed !== "boolean") {
    fail("constraints", "must declare the three required boolean constraints");
  }
  if (!object(record.temporal) || !exactKeys(record.temporal, new Set(["effective_at", "expires_at"])) ||
      !dateTime(record.temporal?.effective_at) ||
      !(record.temporal?.expires_at === null || dateTime(record.temporal?.expires_at))) {
    fail("temporal", "must contain effective_at and a date-time or null expires_at");
  }
  const sub = record.subdelegation;
  if (!object(sub) || !exactKeys(sub, new Set(["allowed", "max_depth", "permitted_delegate_types"])) ||
      typeof sub?.allowed !== "boolean" || !Number.isInteger(sub?.max_depth) || sub.max_depth < 0 || sub.max_depth > 32 ||
      (sub?.permitted_delegate_types !== undefined && (!Array.isArray(sub.permitted_delegate_types) ||
        !sub.permitted_delegate_types.every((item) => DELEGATE_TYPES.has(item)) || new Set(sub.permitted_delegate_types).size !== sub.permitted_delegate_types.length))) {
    fail("subdelegation", "must contain allowed, max_depth, and valid permitted delegate types");
  }
  if (record.extension !== undefined && !object(record.extension)) fail("extension", "must be an object");
  return errors;
}

export function validateDelegationLifecycleEvent(event) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  if (!object(event)) return [{ field: "$", message: "must be an object" }];
  const allowed = new Set(["record_type", "schema_version", "event_id", "event_type", "delegation_record_id", "occurred_at", "effective_at", "actor", "authority_reference", "reason_code", "evidence_references", "previous_event_id", "supersedes_event_id", "correction_note"]);
  if (!exactKeys(event, allowed)) fail("$", "contains unsupported properties");
  if (event.record_type !== "delegation_lifecycle_event" || event.schema_version !== "0.1") fail("record_type/schema_version", "unsupported event type or schema version");
  if (!str(event.event_id, 1, 256) || !str(event.delegation_record_id, 1, 256)) fail("event_id/delegation_record_id", "must be non-empty identifiers");
  if (!EVENT_TYPES.has(event.event_type)) fail("event_type", "is not a supported lifecycle event");
  if (!dateTime(event.occurred_at) || !dateTime(event.effective_at)) fail("occurred_at/effective_at", "must be RFC 3339 date-times with explicit offsets");
  if (!object(event.actor) || !exactKeys(event.actor, new Set(["actor_id", "actor_type"])) ||
      !str(event.actor?.actor_id, 1, 256) || !ACTOR_TYPES.has(event.actor?.actor_type)) fail("actor", "must contain a valid actor_id and actor_type");
  if (!str(event.authority_reference, 1, 512) || !/^[A-Z][A-Z0-9_]{1,63}$/u.test(event.reason_code ?? "")) fail("authority_reference/reason_code", "must contain a reference and uppercase reason code");
  if (!uniqueStringArray(event.evidence_references, { min: 1, max: 100 })) fail("evidence_references", "must contain one or more unique evidence references");
  if (event.event_type === "CORRECTION_RECORDED" && (!str(event.supersedes_event_id, 1, 256) || !str(event.correction_note, 1, 2000))) {
    fail("correction", "requires supersedes_event_id and correction_note");
  }
  if (event.event_type === "REVOKED" && !["principal", "authorized_administrator", "governance_service"].includes(event.actor?.actor_type)) {
    fail("actor.actor_type", "revocation actor must be principal, authorized_administrator, or governance_service");
  }
  return errors;
}
