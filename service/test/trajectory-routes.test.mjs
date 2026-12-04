import test from "node:test";
import assert from "node:assert/strict";
import { createDelegation, validateDelegationAuthority, appendDelegationLifecycleEvent, authorizeTrajectoryAction, confirmTrajectoryDecision } from "../src/trajectory-routes.mjs";
import worker from "../src/index.mjs";
import { sha256Text } from "../src/crypto.mjs";
import { digestCanonicalValue } from "../src/canonical.mjs";
import { readFile } from "node:fs/promises";

const demo = JSON.parse(await readFile(new URL("../examples/trajectory-sales-demo.json", import.meta.url), "utf8"));

class MemoryD1 {
  constructor(keys) {
    this.keys = new Map();
    this.dprs = new Map();
    this.authority = [];
    this.lifecycle = [];
    this.decisions = [];
    this.confirmations = [];
    this.apiKeys = new Map();
    this.seed = keys;
  }
  prepare(sql) {
    const db = this;
    let values = [];
    const statement = {
      bind(...args) { values = args; return statement; },
      async first() {
        if (sql.includes("FROM api_keys WHERE key_hash")) return db.apiKeys.get(values[0]) ?? null;
        if (sql.includes("FROM trajectory_dprs")) {
          const row = db.dprs.get(values[1]);
          return row && row.organization_id === values[0] ? row : null;
        }
        if (sql.includes("FROM trajectory_authorization_decisions")) {
          return db.decisions.find(x => x.organization_id === values[0] && x.decision_id === values[1]) ?? null;
        }
        if (sql.includes("FROM trajectory_human_confirmation_events")) {
          return db.confirmations.find(x => x.organization_id === values[0] && x.delegation_record_id === values[1] && x.decision_id === values[2] && x.action_digest === values[3] && x.recipient === values[4]) ?? null;
        }
        if (sql.includes("FROM trajectory_authority_validation_events") && sql.includes("outcome")) {
          return db.authority.filter(x => x.organization_id === values[0] && x.delegation_record_id === values[1]).sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at))[0] ?? null;
        }
        if (sql.includes("FROM trajectory_authority_validation_events")) {
          return db.authority.find(x => x.organization_id === values[0] && x.delegation_record_id === values[1]) ?? null;
        }
        return null;
      },
      async all() {
        if (sql.includes("FROM trajectory_lifecycle_events")) {
          return { results: db.lifecycle.filter(x => x.organization_id === values[0] && x.delegation_record_id === values[1]).sort((a,b)=>a.effective_at.localeCompare(b.effective_at)||a.occurred_at.localeCompare(b.occurred_at)||a.event_id.localeCompare(b.event_id)).map(x=>({event_json:x.event_json})) };
        }
        return { results: [] };
      },
      async run() {
        if (sql.includes("INSERT INTO trajectory_dprs")) {
          const [record_id,organization_id,schema_version,principal_id,delegate_id,parent_record_id,issued_at,effective_at,expires_at,record_digest,record_json,created_by_key_prefix,created_at] = values;
          if (db.dprs.has(record_id)) throw new Error("UNIQUE constraint failed: trajectory_dprs.record_id");
          db.dprs.set(record_id,{record_id,organization_id,schema_version,principal_id,delegate_id,parent_record_id,authority_validation_status:"pending",issued_at,effective_at,expires_at,record_digest,record_json,created_by_key_prefix,created_at});
        } else if (sql.includes("INSERT INTO trajectory_authority_validation_events")) {
          const [event_id,organization_id,delegation_record_id,outcome,validator_key_prefix,evidence_reference,validation_basis,occurred_at,event_json] = values;
          if (db.authority.some(x => x.organization_id === organization_id && x.delegation_record_id === delegation_record_id)) {
            throw new Error("UNIQUE constraint failed: trajectory_authority_validation_events.organization_id, trajectory_authority_validation_events.delegation_record_id");
          }
          db.authority.push({event_id,organization_id,delegation_record_id,outcome,validator_key_prefix,evidence_reference,validation_basis,occurred_at,event_json});
        } else if (sql.includes("INSERT INTO trajectory_lifecycle_events")) {
          const [event_id,organization_id,delegation_record_id,event_type,occurred_at,effective_at,actor_id,actor_type,authority_reference,reason_code,evidence_references_json,event_digest,event_json,created_at] = values;
          db.lifecycle.push({event_id,organization_id,delegation_record_id,event_type,occurred_at,effective_at,actor_id,actor_type,authority_reference,reason_code,evidence_references_json,event_digest,event_json,created_at});
        } else if (sql.includes("INSERT INTO trajectory_authorization_decisions")) {
          const [decision_id,organization_id,delegation_record_id,action_id,request_digest,decision,decision_json,created_at,confirmation_event_id] = values;
          if (confirmation_event_id && db.decisions.some(x => x.confirmation_event_id === confirmation_event_id)) {
            throw new Error("UNIQUE constraint failed: trajectory_authorization_decisions.confirmation_event_id");
          }
          db.decisions.push({decision_id,organization_id,delegation_record_id,action_id,request_digest,decision,decision_json,created_at,confirmation_event_id});
        } else if (sql.includes("INSERT INTO trajectory_human_confirmation_events")) {
          const [event_id,organization_id,decision_id,delegation_record_id,action_digest,recipient,confirmer_subject_id,confirmer_key_prefix,confirmation_reference,confirmed_at,event_json] = values;
          db.confirmations.push({event_id,organization_id,decision_id,delegation_record_id,action_digest,recipient,confirmer_subject_id,confirmer_key_prefix,confirmation_reference,confirmed_at,event_json});
        }
        return { meta: { changes: 1 } };
      }
    };
    return statement;
  }
}
async function setup() {
  const tokens = { submitter:"key-submit", validator:"key-validate", admin:"key-admin", evaluator:"key-evaluate", evaluatorUnbound:"key-evaluate-unbound", principal:"key-principal" };
  const scopes = {
    submitter:["trajectory:dprs:write","trajectory:dprs:read","trajectory:authority:validate"],
    validator:["trajectory:authority:validate"],
    admin:["trajectory:lifecycle:write","trajectory:lifecycle:admin"],
    evaluator:["trajectory:authorize"],
    evaluatorUnbound:["trajectory:authorize"],
    principal:["trajectory:confirm"]
  };
  const db = new MemoryD1();
  for (const [name,token] of Object.entries(tokens)) {
    const hash = await sha256Text(token);
    db.apiKeys.set(hash,{key_hash:hash,key_prefix:"prefix-"+name,organization_id:"org-test",scopes_json:JSON.stringify(scopes[name]),status:"active",subject_id:name==="evaluator"?"agent-demo-policy-assistant":name==="principal"?"org-demo-policy-team":null,subject_type:name==="evaluator"?"delegate":name==="principal"?"organization":null});
  }
  const env = { DB:db, ALLOWED_ORIGINS:"https://demo.example" };
  const req = (token,body,origin="https://demo.example") => new Request("https://api.example/v1/trajectory", {method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json",origin},body:JSON.stringify(body)});
  const record = structuredClone(demo.delegation);
  record.issued_at = "2020-01-01T00:00:00.000Z";
  record.temporal = {effective_at:"2020-01-01T00:00:00.000Z",expires_at:null};
  record.authority_source.validation_status = "pending";
  return {db,env,tokens,req,record};
}
async function readJson(response) { return response.json(); }
async function invoke(fn, ...args) {
  try { return await fn(...args); }
  catch (error) {
    return new Response(JSON.stringify({error:{code:error.code ?? "INTERNAL_ERROR",message:error.message}}), {status:error.status ?? 500,headers:{"content-type":"application/json"}});
  }
}

test("DPR intake, independent authority attestation, lifecycle activation, principal confirmation, and authorization persist end-to-end", async () => {
  const {db,env,tokens,req,record} = await setup();
  const created = await createDelegation(req(tokens.submitter,{record}),env);
  assert.equal(created.status,201);
  assert.equal(db.dprs.size,1);

  const attested = await validateDelegationAuthority(req(tokens.validator,{outcome:"validated",evidence_reference:"evidence:authority-review",validation_basis:"Reviewed governing policy and signer authority."}),env,record.record_id);
  assert.equal(attested.status,201);
  assert.equal(db.authority.length,1);

  const lifecycle = {
    record_type:"delegation_lifecycle_event",schema_version:"0.1",event_id:"event-activation-1",
    event_type:"ACTIVATED",delegation_record_id:record.record_id,
    occurred_at:"2020-01-01T00:00:00.000Z",effective_at:"2020-01-01T00:00:00.000Z",
    actor:{actor_id:"prefix-admin",actor_type:"authorized_administrator"},
    authority_reference:"authority:admin-authorization",reason_code:"DPR_ACTIVATED",
    evidence_references:["evidence:activation"]
  };
  const activated = await appendDelegationLifecycleEvent(req(tokens.admin,lifecycle),env,record.record_id);
  assert.equal(activated.status,201);
  assert.equal(db.lifecycle.length,1);

  const action = {
    action_id:"action-1",delegate_id:record.delegate.delegate_id,action_type:"record.prepare",target:"knowledge-base:policy-drafts",
    recipient:"internal:policy-reviewers",purpose_code:"records.prepare",consequence_class:"C1",
    parameters:{format:"draft-summary"}
  };
  const first = await authorizeTrajectoryAction(req(tokens.evaluator,{
    delegation_record_id:record.record_id,action,
    policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}
  }),env);
  const firstBody = await readJson(first);
  assert.equal(firstBody.decision.decision,"REQUIRE_CONFIRMATION");
  assert.equal(firstBody.confirmation_required,true);

  const confirmed = await confirmTrajectoryDecision(req(tokens.principal,{
    confirmation_reference:"confirmation:principal-approval"
  }),env,firstBody.decision.decision_id);
  assert.equal(confirmed.status,201);
  assert.equal(db.confirmations.length,1);

  const second = await authorizeTrajectoryAction(req(tokens.evaluator,{
    delegation_record_id:record.record_id,action,confirmation_decision_id:firstBody.decision.decision_id,
    policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}
  }),env);
  const body = await readJson(second);
  assert.equal(second.status,201);
  assert.equal(body.decision.decision,"ALLOW");
  assert.equal(body.execution_authority,"NOT_ISSUED");
  assert.equal(db.decisions.length,2);
  assert.equal(db.decisions[1].decision,"ALLOW");
  assert.ok(db.decisions[1].confirmation_event_id);

  const replay = await invoke(authorizeTrajectoryAction,req(tokens.evaluator,{
    delegation_record_id:record.record_id,action,confirmation_decision_id:firstBody.decision.decision_id,
    policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}
  }),env);
  assert.equal(replay.status,409);
  assert.equal((await readJson(replay)).error.code,"CONFIRMATION_ALREADY_CONSUMED");
});


test("DPR submitter cannot validate their own authority", async () => {
  const {env,tokens,req,record} = await setup();
  await createDelegation(req(tokens.submitter,{record}),env);
  const result = await invoke(validateDelegationAuthority,req(tokens.submitter,{outcome:"validated",evidence_reference:"evidence:x",validation_basis:"self attestation"}),env,record.record_id);
  assert.equal(result.status,403);
  assert.equal((await readJson(result)).error.code,"INDEPENDENT_VALIDATOR_REQUIRED");
});

test("lifecycle events cannot impersonate a principal without identity binding", async () => {
  const {env,tokens,req,record} = await setup();
  await createDelegation(req(tokens.submitter,{record}),env);
  const event = {
    record_type:"delegation_lifecycle_event",schema_version:"0.1",event_id:"event-1",
    event_type:"ACTIVATED",delegation_record_id:record.record_id,
    occurred_at:"2020-01-01T00:00:00.000Z",effective_at:"2020-01-01T00:00:00.000Z",
    actor:{actor_id:record.principal.principal_id,actor_type:"principal"},
    authority_reference:"authority:principal",reason_code:"DPR_ACTIVATED",
    evidence_references:["evidence:activation"]
  };
  const result = await invoke(appendDelegationLifecycleEvent,req(tokens.admin,event),env,record.record_id);
  assert.equal(result.status,403);
  assert.equal((await readJson(result)).error.code,"LIFECYCLE_ACTOR_NOT_AUTHORIZED");
});

test("organization-level credentials cannot impersonate a delegated agent", async () => {
  const {env,tokens,req,record} = await setup();
  await createDelegation(req(tokens.submitter,{record}),env);
  const result = await invoke(authorizeTrajectoryAction,req(tokens.evaluatorUnbound,{
    delegation_record_id:record.record_id,
    action:{action_id:"action-1",delegate_id:record.delegate.delegate_id,action_type:"record.prepare",target:"knowledge-base:policy-drafts",recipient:"internal:policy-reviewers",purpose_code:"records.prepare",consequence_class:"C1",parameters:{}},
    policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}
  }),env);
  assert.equal(result.status,403);
  assert.equal((await readJson(result)).error.code,"DELEGATE_IDENTITY_NOT_BOUND");
});

test("authorization is indeterminate until independent authority attestation exists", async () => {
  const {env,tokens,req,record,db} = await setup();
  await createDelegation(req(tokens.submitter,{record}),env);
  const result = await authorizeTrajectoryAction(req(tokens.evaluator,{
    delegation_record_id:record.record_id,
    action:{action_id:"action-1",delegate_id:record.delegate.delegate_id,action_type:"record.prepare",target:"knowledge-base:policy-drafts",recipient:"internal:policy-reviewers",purpose_code:"records.prepare",consequence_class:"C1",parameters:{}},
    policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}
  }),env);
  const body = await readJson(result);
  assert.equal(body.decision.decision,"INDETERMINATE");
  assert.equal(db.decisions.length,1);
});

test("Worker dispatch exposes the authenticated DPR create and read routes with CORS", async () => {
  const {env,tokens,req,record} = await setup();
  const createRequest = new Request("https://api.example/v1/trajectory/delegations", {
    method:"POST", headers:{authorization:"Bearer "+tokens.submitter,"content-type":"application/json",origin:"https://demo.example"},
    body:JSON.stringify({record})
  });
  const created = await worker.fetch(createRequest,env);
  assert.equal(created.status,201);
  assert.equal(created.headers.get("access-control-allow-origin"),"https://demo.example");
  const readRequest = new Request("https://api.example/v1/trajectory/delegations/"+record.record_id, {
    method:"GET", headers:{authorization:"Bearer "+tokens.submitter,origin:"https://demo.example"}
  });
  const read = await worker.fetch(readRequest,env);
  assert.equal(read.status,200);
  assert.equal((await read.json()).record.record_id,record.record_id);
});

test("only one initial independent authority attestation can be recorded", async () => {
  const {env,tokens,req,record} = await setup();
  await createDelegation(req(tokens.submitter,{record}),env);
  const first = await validateDelegationAuthority(req(tokens.validator,{
    outcome:"validated",evidence_reference:"evidence:authority-review",validation_basis:"Reviewed governing policy."
  }),env,record.record_id);
  assert.equal(first.status,201);
  const second = await invoke(validateDelegationAuthority,req(tokens.validator,{
    outcome:"invalid",evidence_reference:"evidence:second-review",validation_basis:"Conflicting review."
  }),env,record.record_id);
  assert.equal(second.status,409);
  assert.equal((await readJson(second)).error.code,"AUTHORITY_ALREADY_ATTESTED");
});

test("expired DPRs cannot be reactivated through lifecycle ingestion", async () => {
  const {env,tokens,req,record} = await setup();
  record.temporal.expires_at = "2020-01-02T00:00:00.000Z";
  await createDelegation(req(tokens.submitter,{record}),env);
  const event = {
    record_type:"delegation_lifecycle_event",schema_version:"0.1",event_id:"event-after-expiry",
    event_type:"ACTIVATED",delegation_record_id:record.record_id,
    occurred_at:"2020-01-02T00:00:00.000Z",effective_at:"2020-01-02T00:00:00.000Z",
    actor:{actor_id:"prefix-admin",actor_type:"authorized_administrator"},
    authority_reference:"authority:admin-authorization",reason_code:"DPR_ACTIVATED",
    evidence_references:["evidence:activation"]
  };
  const result = await invoke(appendDelegationLifecycleEvent,req(tokens.admin,event),env,record.record_id);
  assert.equal(result.status,409);
  assert.equal((await readJson(result)).error.code,"ACTIVATION_AFTER_EXPIRY");
});

test("Trajectory Governance request bodies are size-bounded", async () => {
  const {env,tokens} = await setup();
  const oversized = new Request("https://api.example/v1/trajectory/delegations",{
    method:"POST",
    headers:{authorization:"Bearer "+tokens.submitter,"content-type":"application/json"},
    body:JSON.stringify({record:"x".repeat(300*1024)})
  });
  const result = await invoke(createDelegation,oversized,env);
  assert.equal(result.status,413);
  assert.equal((await readJson(result)).error.code,"BODY_TOO_LARGE");
});
