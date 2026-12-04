import { digestCanonicalValue } from "./canonical.mjs";

const CONSEQUENCE_RANK = Object.freeze({ C0: 0, C1: 1, C2: 2, C3: 3 });
const LIFECYCLE_EVENTS = new Set([
  "ACTIVATED",
  "SUSPENDED",
  "SUSPENSION_LIFTED",
  "REVOKED",
  "EXPIRY_OBSERVED",
  "CORRECTION_RECORDED",
]);

function reason(code) {
  return code;
}

function parseTime(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isSubset(childValues, parentValues) {
  const parent = new Set(parentValues ?? []);
  return (childValues ?? []).every((value) => parent.has(value));
}

function scopeIsSubset(child, parent) {
  const childRank = CONSEQUENCE_RANK[child.max_consequence_class];
  const parentRank = CONSEQUENCE_RANK[parent.max_consequence_class];
  return (
    isSubset(child.allowed_actions, parent.allowed_actions) &&
    isSubset(child.allowed_resources, parent.allowed_resources) &&
    isSubset(child.allowed_recipients, parent.allowed_recipients) &&
    isSubset(parent.context_constraints, child.context_constraints) &&
    childRank !== undefined &&
    parentRank !== undefined &&
    childRank <= parentRank &&
    (parent.denied_actions ?? []).every((item) => (child.denied_actions ?? []).includes(item)) &&
    (parent.denied_resources ?? []).every((item) => (child.denied_resources ?? []).includes(item)) &&
    (parent.denied_recipients ?? []).every((item) => (child.denied_recipients ?? []).includes(item))
  );
}

function lifecycleState(record, events, nowMs) {
  const matching = (events ?? [])
    .filter((event) => event.delegation_record_id === record.record_id)
    .filter((event) => LIFECYCLE_EVENTS.has(event.event_type))
    .filter((event) => {
      const effective = parseTime(event.effective_at);
      return effective !== null && effective <= nowMs;
    })
    .sort((a, b) => {
      const byEffective = parseTime(a.effective_at) - parseTime(b.effective_at);
      return byEffective || parseTime(a.occurred_at) - parseTime(b.occurred_at);
    });

  let state = "pending";
  for (const event of matching) {
    switch (event.event_type) {
      case "ACTIVATED":
        if (state === "pending") state = "active";
        break;
      case "SUSPENDED":
        if (state === "active") state = "suspended";
        break;
      case "SUSPENSION_LIFTED":
        if (state === "suspended") state = "active";
        break;
      case "REVOKED":
        state = "revoked";
        break;
      case "EXPIRY_OBSERVED":
        state = "expired";
        break;
      case "CORRECTION_RECORDED":
        break;
      default:
        break;
    }
    if (state === "revoked") break;
  }
  const expiresAt = parseTime(record.temporal?.expires_at);
  if (expiresAt !== null && nowMs >= expiresAt && state !== "revoked") state = "expired";
  const effectiveAt = parseTime(record.temporal?.effective_at);
  if (effectiveAt === null || nowMs < effectiveAt) state = "not_yet_effective";
  return state;
}

function evaluateRecord(record, events, nowMs, authorityValidationStatus) {
  if (!record || record.record_type !== "delegation_provenance_record" || record.schema_version !== "0.1") {
    return { state: "indeterminate", code: "DPR_MISSING_OR_UNSUPPORTED" };
  }
  if (authorityValidationStatus === "invalid") {
    return { state: "deny", code: "AUTHORITY_SOURCE_INVALID" };
  }
  if (authorityValidationStatus !== "validated") {
    return { state: "indeterminate", code: "AUTHORITY_SOURCE_NOT_VALIDATED" };
  }
  if (!record.principal?.principal_id || !record.delegate?.delegate_id) {
    return { state: "indeterminate", code: "PRINCIPAL_OR_DELEGATE_MISSING" };
  }
  const state = lifecycleState(record, events, nowMs);
  if (state === "revoked") return { state: "deny", code: "DELEGATION_REVOKED" };
  if (state === "suspended") return { state: "deny", code: "DELEGATION_SUSPENDED" };
  if (state === "expired") return { state: "deny", code: "DELEGATION_EXPIRED" };
  if (state === "not_yet_effective") return { state: "deny", code: "DELEGATION_NOT_YET_EFFECTIVE" };
  if (state !== "active") return { state: "indeterminate", code: "DELEGATION_LIFECYCLE_UNESTABLISHED" };
  return { state: "active" };
}

function validateParentChain(record, ancestors, events, nowMs, authorityValidationStatuses) {
  const chain = ancestors ?? [];
  let child = record;
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const parent = chain[index];
    const childParent = child.parent_delegation;
    if (!childParent || childParent.parent_record_id !== parent.record_id) {
      return { state: "deny", code: "PARENT_CHAIN_MISMATCH" };
    }
    if (parent.delegate?.delegate_id !== child.principal?.principal_id ||
        childParent.delegator_id !== parent.delegate?.delegate_id) {
      return { state: "deny", code: "PARENT_DELEGATOR_MISMATCH" };
    }
    const parentStatus = evaluateRecord(parent, events, nowMs, authorityValidationStatuses?.[parent.record_id]);
    if (parentStatus.state !== "active") {
      return {
        state: parentStatus.state,
        code: parentStatus.code === "DELEGATION_REVOKED"
          ? "PARENT_AUTHORITY_REVOKED"
          : "PARENT_AUTHORITY_UNAVAILABLE",
      };
    }
    const parentDepth = parent.parent_delegation?.delegation_depth ?? 0;
    if (parent.subdelegation?.allowed !== true ||
        childParent.delegation_depth !== parentDepth + 1 ||
        childParent.delegation_depth > parent.subdelegation.max_depth) {
      return { state: "deny", code: "PARENT_SUBDELEGATION_NOT_PERMITTED" };
    }
    const permittedTypes = parent.subdelegation.permitted_delegate_types ?? [];
    if (permittedTypes.length > 0 && !permittedTypes.includes(child.delegate?.delegate_type)) {
      return { state: "deny", code: "CHILD_DELEGATE_TYPE_NOT_PERMITTED" };
    }
    if (!scopeIsSubset(child.scope ?? {}, parent.scope ?? {})) {
      return { state: "deny", code: "CHILD_SCOPE_EXCEEDS_PARENT" };
    }
    if (child.purpose?.purpose_code !== parent.purpose?.purpose_code) {
      return { state: "deny", code: "CHILD_PURPOSE_EXCEEDS_PARENT" };
    }
    const childEffective = parseTime(child.temporal?.effective_at);
    const parentEffective = parseTime(parent.temporal?.effective_at);
    const childExpiry = parseTime(child.temporal?.expires_at);
    const parentExpiry = parseTime(parent.temporal?.expires_at);
    if (childEffective === null || parentEffective === null || childEffective < parentEffective ||
        (parentExpiry !== null && (childExpiry === null || childExpiry > parentExpiry))) {
      return { state: "deny", code: "CHILD_TEMPORAL_SCOPE_EXCEEDS_PARENT" };
    }
    if (parent.constraints?.human_confirmation_required === true &&
        child.constraints?.human_confirmation_required !== true) {
      return { state: "deny", code: "CHILD_CONFIRMATION_REQUIREMENT_WEAKENED" };
    }
    if (parent.constraints?.data_reuse_allowed === false &&
        child.constraints?.data_reuse_allowed !== false) {
      return { state: "deny", code: "CHILD_DATA_REUSE_RESTRICTION_WEAKENED" };
    }
    if (parent.constraints?.onward_disclosure_allowed === false &&
        child.constraints?.onward_disclosure_allowed !== false) {
      return { state: "deny", code: "CHILD_DISCLOSURE_RESTRICTION_WEAKENED" };
    }
    child = parent;
  }
  if (record.parent_delegation && chain.length === 0) {
    return { state: "indeterminate", code: "PARENT_DPR_NOT_SUPPLIED" };
  }
  if (chain.length > 0 && chain[0].parent_delegation) {
    return { state: "indeterminate", code: "PARENT_CHAIN_INCOMPLETE" };
  }
  if (!record.parent_delegation && chain.length > 0) {
    return { state: "deny", code: "UNEXPECTED_PARENT_CHAIN" };
  }
  return { state: "active" };
}

function validateAction(record, action, contextResults) {
  const scope = record.scope ?? {};
  const failures = [];
  const actionType = action.action_type;
  if (action.delegate_id !== record.delegate?.delegate_id) failures.push("DELEGATE_IDENTITY_MISMATCH");
  const target = action.target;
  const recipient = action.recipient ?? null;
  const purposeCode = action.purpose_code;
  const consequenceRank = CONSEQUENCE_RANK[action.consequence_class];
  const ceiling = CONSEQUENCE_RANK[scope.max_consequence_class];

  if (!action.action_id || !actionType || !target || !purposeCode) {
    failures.push("ACTION_DESCRIPTOR_INCOMPLETE");
  }
  if (!(scope.allowed_actions ?? []).includes(actionType)) failures.push("ACTION_NOT_PERMITTED");
  if ((scope.denied_actions ?? []).includes(actionType)) failures.push("ACTION_EXPLICITLY_DENIED");
  if (!(scope.allowed_resources ?? []).includes(target)) failures.push("RESOURCE_NOT_PERMITTED");
  if ((scope.denied_resources ?? []).includes(target)) failures.push("RESOURCE_EXPLICITLY_DENIED");
  if (record.purpose?.purpose_code !== purposeCode) failures.push("PURPOSE_MISMATCH");
  if (recipient !== null) {
    if (!(scope.allowed_recipients ?? []).includes(recipient)) failures.push("RECIPIENT_NOT_PERMITTED");
    if ((scope.denied_recipients ?? []).includes(recipient)) failures.push("RECIPIENT_EXPLICITLY_DENIED");
  }
  if (consequenceRank === undefined || ceiling === undefined || consequenceRank > ceiling) {
    failures.push("CONSEQUENCE_EXCEEDS_CEILING");
  }

  for (const reference of scope.context_constraints ?? []) {
    const result = contextResults?.[reference];
    if (!result || result.status === "unknown" || result.status === "unavailable") {
      failures.push("CONTEXT_CONSTRAINT_UNVERIFIABLE");
    } else if (result.status !== "satisfied") {
      failures.push("CONTEXT_CONSTRAINT_UNSATISFIED");
    }
  }
  return failures;
}

function confirmationValid(confirmation, actionDigest, recipient, nowMs) {
  const confirmedAt = parseTime(confirmation?.confirmed_at);
  return Boolean(
    confirmation &&
    confirmation.status === "confirmed" &&
    confirmation.action_digest === actionDigest &&
    (confirmation.recipient ?? null) === recipient &&
    typeof confirmation.confirmation_reference === "string" &&
    confirmation.confirmation_reference.length > 0 &&
    confirmedAt !== null &&
    confirmedAt <= nowMs
  );
}

/**
 * Evaluate one action against an immutable DPR, its lifecycle, and its complete
 * parent chain. This function does not execute an external action or issue a
 * bearer capability. Callers must persist the decision, issue a separate opaque
 * token, and enforce it at the provider boundary.
 */
export async function evaluateTrajectoryAuthorization({
  record,
  ancestors = [],
  lifecycleEvents = [],
  authorityValidationStatuses = {},
  action,
  contextConstraintResults = {},
  confirmation = null,
  policy,
  now = new Date().toISOString(),
  permitTtlSeconds = 60,
  decisionId = `tg_decision_${crypto.randomUUID()}`,
  permitId = `tg_permit_${crypto.randomUUID()}`,
} = {}) {
  const nowMs = parseTime(now);
  const evaluatedAt = nowMs === null ? new Date().toISOString() : new Date(nowMs).toISOString();
  const reasons = [];
  let outcome = "ALLOW";

  if (nowMs === null) {
    outcome = "INDETERMINATE";
    reasons.push(reason("EVALUATION_TIME_INVALID"));
  }

  const recordStatus = evaluateRecord(record, lifecycleEvents, nowMs ?? Date.now(), authorityValidationStatuses?.[record?.record_id]);
  let revocationState = recordStatus.state === "active"
    ? "clear"
    : recordStatus.code === "DELEGATION_REVOKED" ? "revoked" : "unknown";
  if (recordStatus.state !== "active") {
    outcome = recordStatus.state === "deny" ? "DENY" : "INDETERMINATE";
    reasons.push(reason(recordStatus.code));
  }

  if (recordStatus.state === "active") {
    const parentStatus = validateParentChain(record, ancestors, lifecycleEvents, nowMs, authorityValidationStatuses);
    if (parentStatus.state !== "active") {
      outcome = parentStatus.state === "deny" ? "DENY" : "INDETERMINATE";
      if (parentStatus.code === "PARENT_AUTHORITY_REVOKED") revocationState = "revoked";
      else revocationState = "unknown";
      reasons.push(reason(parentStatus.code));
    }
  }

  const actionDescriptor = action ?? {};
  let requestDigest = null;
  try {
    requestDigest = await digestCanonicalValue({
      delegation_record_id: record?.record_id ?? null,
      policy_id: policy?.policy_id ?? null,
      policy_version: policy?.policy_version ?? null,
      delegate_id: actionDescriptor.delegate_id ?? null,
      action_id: actionDescriptor.action_id ?? null,
      action_type: actionDescriptor.action_type ?? null,
      target: actionDescriptor.target ?? null,
      recipient: actionDescriptor.recipient ?? null,
      purpose_code: actionDescriptor.purpose_code ?? null,
      consequence_class: actionDescriptor.consequence_class ?? null,
      parameters: actionDescriptor.parameters ?? {},
    });
  } catch {
    outcome = "INDETERMINATE";
    reasons.push(reason("ACTION_DIGEST_UNAVAILABLE"));
  }

  const actionFailures = validateAction(record ?? {}, actionDescriptor, contextConstraintResults);
  if (actionFailures.length > 0) {
    const hasDefinitiveDenial = actionFailures.some((code) => code !== "CONTEXT_CONSTRAINT_UNVERIFIABLE");
    if (hasDefinitiveDenial) outcome = "DENY";
    else if (outcome !== "DENY") outcome = "INDETERMINATE";
    reasons.push(...actionFailures.map(reason));
  }

  const confirmationRequired = record?.constraints?.human_confirmation_required === true;
  let confirmationReference = null;
  if (confirmationRequired) {
    if (!confirmationValid(confirmation, requestDigest, actionDescriptor.recipient ?? null, nowMs)) {
      if (outcome === "ALLOW") outcome = "REQUIRE_CONFIRMATION";
      reasons.push(reason("ACTION_BOUND_CONFIRMATION_REQUIRED"));
    } else {
      confirmationReference = confirmation.confirmation_reference;
    }
  }

  if (!policy?.policy_id || !policy?.policy_version) {
    if (outcome !== "DENY") outcome = "INDETERMINATE";
    reasons.push(reason("POLICY_VERSION_UNIDENTIFIED"));
  }

  const decisionRecord = {
    record_type: "authorization_decision",
    schema_version: "0.1",
    decision_id: decisionId,
    evaluated_at: evaluatedAt,
    decision: outcome,
    principal_id: record?.principal?.principal_id ?? "unknown",
    delegate_id: record?.delegate?.delegate_id ?? "unknown",
    delegation_record_id: record?.record_id ?? "unknown",
    action_binding: {
      action_id: actionDescriptor.action_id || "unknown",
      action_type: actionDescriptor.action_type || "unknown.action",
      target: actionDescriptor.target || "unknown",
      recipient: actionDescriptor.recipient ?? null,
      purpose_code: actionDescriptor.purpose_code || "unknown.purpose",
      request_digest: requestDigest ?? `sha256:${"0".repeat(64)}`,
    },
    policy: {
      policy_id: policy?.policy_id || "unidentified",
      policy_version: policy?.policy_version || "unidentified",
    },
    reason_codes: [...new Set(reasons)],
    confirmation_reference: confirmationReference,
    revalidation: {
      required: true,
      performed: true,
      revocation_state: revocationState,
    },
    permit: null,
  };

  if (outcome === "ALLOW") {
    const requestedTtl = Number.isInteger(permitTtlSeconds)
      ? Math.max(1, Math.min(permitTtlSeconds, 300))
      : 60;
    const recordExpiry = parseTime(record.temporal.expires_at);
    const permitExpiry = Math.min(nowMs + requestedTtl * 1000, recordExpiry ?? Number.POSITIVE_INFINITY);
    if (permitExpiry <= nowMs) {
      decisionRecord.decision = "DENY";
      decisionRecord.reason_codes.push("PERMIT_VALIDITY_WINDOW_EMPTY");
    } else {
      decisionRecord.permit = {
        permit_id: permitId,
        issued_at: evaluatedAt,
        expires_at: new Date(permitExpiry).toISOString(),
        single_use: true,
      };
    }
  }

  return {
    decision: decisionRecord,
    request_digest: requestDigest,
    permit_id: decisionRecord.permit?.permit_id ?? null,
    permit_issuance_eligible: decisionRecord.decision === "ALLOW" && decisionRecord.permit !== null,
  };
}
