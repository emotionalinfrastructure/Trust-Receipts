import test from "node:test";
import assert from "node:assert/strict";
import { createDelegation, validateDelegationAuthority, appendDelegationLifecycleEvent, authorizeTrajectoryAction, confirmTrajectoryDecision, claimTrajectoryPermit } from "../src/trajectory-routes.mjs";
import worker from "../src/index.mjs";
import { sha256Text } from "../src/crypto.mjs";
import { readFile } from "node:fs/promises";

const demo = JSON.parse(await readFile(new URL("../examples/trajectory-sales-demo.json", import.meta.url), "utf8"));

class MemoryD1 {
  constructor(keys) {
    this.keys = new Map();
    this.dprs = new Map();
    this.authority = [];
    this.lifecycle = [];
    this.lifecycleHeads = new Map();
    this.permitLifecycleBindings = [];
    this.beforePermitClaim = null;
    this.decisions = [];
    this.confirmations = [];
    this.permits = new Map();
    this.permitEvents = [];
    this.confirmationConsumptions = [];
    this.apiKeys = new Map();
    this.seed = keys;
  }
  async readLifecycleHead(key) {
    const snapshot = structuredClone(this.lifecycleHeads.get(key) ?? null);
    const barrier = this.lifecycleHeadReadBarrier;
    if (barrier) {
      barrier.arrivals += 1;
      if (barrier.arrivals === barrier.target) barrier.release();
      await barrier.promise;
      if (barrier.arrivals >= barrier.target) this.lifecycleHeadReadBarrier = null;
    }
    return snapshot;
  }
  holdLifecycleHeadReads(target) {
    let release;
    const promise = new Promise(resolve => { release = resolve; });
    this.lifecycleHeadReadBarrier = {target,arrivals:0,promise,release};
  }
  async batch(statements) {
    if (this.beforePermitClaim && statements[0]?.sql?.includes("UPDATE trajectory_permits SET state = 'CLAIMED'")) {
      const hook = this.beforePermitClaim;
      this.beforePermitClaim = null;
      hook();
    }
    const snapshot = {
      dprs:structuredClone(this.dprs),
      authority:structuredClone(this.authority),
      lifecycle:structuredClone(this.lifecycle),
      lifecycleHeads:structuredClone(this.lifecycleHeads),
      permitLifecycleBindings:structuredClone(this.permitLifecycleBindings),
      decisions:structuredClone(this.decisions),
      confirmations:structuredClone(this.confirmations),
      permits:structuredClone(this.permits),
      permitEvents:structuredClone(this.permitEvents),
      confirmationConsumptions:structuredClone(this.confirmationConsumptions)
    };
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    } catch (error) {
      Object.assign(this,snapshot);
      throw error;
    }
  }
  prepare(sql) {
    const db = this;
    let values = [];
    const statement = {
      sql,
      bind(...args) { values = args; return statement; },
      async first() {
        if (sql.includes("FROM api_keys WHERE key_hash")) return db.apiKeys.get(values[0]) ?? null;
        if (sql.includes("FROM trajectory_dprs")) {
          const row = db.dprs.get(values[1]);
          return row && row.organization_id === values[0] ? row : null;
        }
        if (sql.includes("FROM trajectory_lifecycle_heads")) {
          return await db.readLifecycleHead(values[0]+"|"+values[1]);
        }
        if (sql.includes("FROM trajectory_permits")) {
          return [...db.permits.values()].find(x => x.organization_id === values[0] && x.token_hash === values[1]) ?? null;
        }
        if (sql.includes("FROM trajectory_authorization_decisions")) {
          return db.decisions.find(x => x.organization_id === values[0] && x.decision_id === values[1]) ?? null;
        }
        if (sql.includes("FROM trajectory_human_confirmation_events")) {
          if (sql.includes("event_id = ?")) return db.confirmations.find(x => x.organization_id === values[0] && x.delegation_record_id === values[1] && x.event_id === values[2] && x.action_digest === values[3] && x.recipient === values[4]) ?? null;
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
        if (sql.includes("FROM trajectory_permit_lifecycle_bindings")) {
          return { results: db.permitLifecycleBindings.filter(x => x.organization_id === values[0] && x.permit_id === values[1]).map(x => ({delegation_record_id:x.delegation_record_id,lifecycle_version:x.lifecycle_version})) };
        }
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
          db.lifecycleHeads.set(organization_id+"|"+record_id,{organization_id,delegation_record_id:record_id,version:0,state:"pending",last_effective_at:issued_at,last_event_id:null,updated_at:created_at});
        } else if (sql.includes("INSERT INTO trajectory_authority_validation_events")) {
          const [event_id,organization_id,delegation_record_id,outcome,validator_key_prefix,evidence_reference,validation_basis,occurred_at,event_json] = values;
          if (db.authority.some(x => x.organization_id === organization_id && x.delegation_record_id === delegation_record_id)) {
            throw new Error("UNIQUE constraint failed: trajectory_authority_validation_events.organization_id, trajectory_authority_validation_events.delegation_record_id");
          }
          db.authority.push({event_id,organization_id,delegation_record_id,outcome,validator_key_prefix,evidence_reference,validation_basis,occurred_at,event_json});
        } else if (sql.includes("UPDATE trajectory_lifecycle_heads")) {
          const [state,last_effective_at,last_event_id,updated_at,organization_id,delegation_record_id,version,oldState,oldEffective] = values;
          const key = organization_id+"|"+delegation_record_id;
          const head = db.lifecycleHeads.get(key);
          if (head && head.version === version && head.state === oldState && head.last_effective_at === oldEffective) {
            Object.assign(head,{version:version+1,state,last_effective_at,last_event_id,updated_at});
            return {meta:{changes:1}};
          }
          return {meta:{changes:0}};
        } else if (sql.includes("INSERT INTO trajectory_lifecycle_events")) {
          const [event_id,organization_id,delegation_record_id,event_type,occurred_at,effective_at,actor_id,actor_type,authority_reference,reason_code,evidence_references_json,event_digest,event_json,created_at] = values;
          const head = db.lifecycleHeads.get(organization_id+"|"+delegation_record_id);
          if (sql.includes("SELECT ?") && (!head || head.last_event_id !== event_id || head.version !== values[16])) return {meta:{changes:0}};
          db.lifecycle.push({event_id,organization_id,delegation_record_id,event_type,occurred_at,effective_at,actor_id,actor_type,authority_reference,reason_code,evidence_references_json,event_digest,event_json,created_at});
          return {meta:{changes:1}};
        } else if (sql.includes("INSERT INTO trajectory_authorization_decisions")) {
          if (sql.includes("SELECT ?")) {
            const [decision_id,organization_id,delegation_record_id,action_id,request_digest,decision,decision_json,created_at,permit_id,permit_org,claimed_at] = values;
            const permit = db.permits.get(permit_id);
            if (permit && permit.organization_id === permit_org && permit.state === "CLAIMED" && permit.claimed_at === claimed_at) {
              db.decisions.push({decision_id,organization_id,delegation_record_id,action_id,request_digest,decision,decision_json,created_at,confirmation_event_id:null});
              return {meta:{changes:1}};
            }
            return {meta:{changes:0}};
          }
          const [decision_id,organization_id,delegation_record_id,action_id,request_digest,decision,decision_json,created_at,confirmation_event_id] = values;
          if (confirmation_event_id && db.decisions.some(x => x.confirmation_event_id === confirmation_event_id)) {
            throw new Error("UNIQUE constraint failed: trajectory_authorization_decisions.confirmation_event_id");
          }
          db.decisions.push({decision_id,organization_id,delegation_record_id,action_id,request_digest,decision,decision_json,created_at,confirmation_event_id});
        } else if (sql.includes("INSERT INTO trajectory_human_confirmation_events")) {
          const [event_id,organization_id,decision_id,delegation_record_id,action_digest,recipient,confirmer_subject_id,confirmer_key_prefix,confirmation_reference,confirmed_at,event_json] = values;
          db.confirmations.push({event_id,organization_id,decision_id,delegation_record_id,action_digest,recipient,confirmer_subject_id,confirmer_key_prefix,confirmation_reference,confirmed_at,event_json});
        } else if (sql.includes("INSERT INTO trajectory_confirmation_consumption_events")) {
          const [event_id,organization_id,confirmation_event_id,decision_id,permit_id,consumed_at,event_json] = values;
          db.confirmationConsumptions.push({event_id,organization_id,confirmation_event_id,decision_id,permit_id,consumed_at,event_json});
        } else if (sql.includes("INSERT INTO trajectory_permits")) {
          const [permit_id,organization_id,decision_id,token_hash,request_digest,issued_at,expires_at] = values;
          if ([...db.permits.values()].some(item => item.organization_id===organization_id && item.request_digest===request_digest && ["ISSUED","CLAIMED"].includes(item.state))) {
            throw new Error("UNIQUE constraint failed: trajectory_permits.organization_id, trajectory_permits.request_digest");
          }
          db.permits.set(permit_id,{permit_id,organization_id,decision_id,token_hash,request_digest,state:"ISSUED",issued_at,expires_at,claimed_at:null});
        } else if (sql.includes("INSERT INTO trajectory_permit_lifecycle_bindings")) {
          const [permit_id,organization_id,delegation_record_id,lifecycle_version] = values;
          db.permitLifecycleBindings.push({permit_id,organization_id,delegation_record_id,lifecycle_version});
        } else if (sql.includes("UPDATE trajectory_permits")) {
          const permit_id = values[sql.includes("SET state = 'CLAIMED'") ? 1 : 0];
          const row = db.permits.get(permit_id);
          if (row && row.state === "ISSUED") {
            if (sql.includes("SET state = 'CLAIMED'")) {
              const claimedAt = values[0];
              const bindings = db.permitLifecycleBindings.filter(x => x.permit_id === permit_id);
              const versionsMatch = bindings.length === values[7] && bindings.every(binding => {
                const head = db.lifecycleHeads.get(binding.organization_id+"|"+binding.delegation_record_id);
                return head && head.version === binding.lifecycle_version;
              });
              if (Date.parse(row.expires_at) > Date.parse(claimedAt) && row.token_hash === values[3] && row.request_digest === values[4] && versionsMatch) {
                row.state = "CLAIMED"; row.claimed_at = claimedAt; return {meta:{changes:1}};
              }
              return {meta:{changes:0}};
            }
            row.state = sql.includes("SET state = 'EXPIRED'") ? "EXPIRED" : "REVOKED";
            return {meta:{changes:1}};
          }
          return {meta:{changes:0}};
        } else if (sql.includes("INSERT INTO trajectory_permit_events")) {
          if (sql.includes("SELECT ?, permit_id")) {
            const row = db.permits.get(values[4]);
            if (sql.includes("'CLAIMED'")) {
              const [event_id,actor_id,occurred_at,reason_json,permit_id,organization_id,token_hash,claimed_at] = values;
              if (row && row.organization_id === organization_id && row.token_hash === token_hash && row.state === "CLAIMED" && row.claimed_at === claimed_at) {
                db.permitEvents.push({event_id,permit_id,event_type:"CLAIMED",actor_id,occurred_at,event_json:reason_json});
                return {meta:{changes:1}};
              }
            } else {
              const [event_id,actor_id,occurred_at,reason_json,permit_id,organization_id] = values;
              const eventType = sql.includes("'REVOKED'") ? "REVOKED" : "EXPIRED";
              if (row && row.organization_id === organization_id && row.state === eventType) {
                db.permitEvents.push({event_id,permit_id,event_type:eventType,actor_id,occurred_at,event_json:reason_json});
                return {meta:{changes:1}};
              }
            }
            return {meta:{changes:0}};
          }
          const [event_id,permit_id,actor_id,occurred_at,reason_json] = values;
          db.permitEvents.push({event_id,permit_id,event_type:"ISSUED",actor_id,occurred_at,event_json:reason_json});
        }
        return { meta: { changes: 1 } };
      }
    };
    return statement;
  }
}
async function setup() {
  const tokens = { submitter:"key-submit", validator:"key-validate", admin:"key-admin", evaluator:"key-evaluate", evaluatorUnbound:"key-evaluate-unbound", principal:"key-principal", claimer:"key-claimer", claimerUnbound:"key-claimer-unbound" };
  const scopes = {
    submitter:["trajectory:dprs:write","trajectory:dprs:read","trajectory:authority:validate"],
    validator:["trajectory:authority:validate"],
    admin:["trajectory:lifecycle:write","trajectory:lifecycle:admin"],
    evaluator:["trajectory:authorize"],
    evaluatorUnbound:["trajectory:authorize"],
    principal:["trajectory:confirm"],
    claimer:["trajectory:permits:claim"],
    claimerUnbound:["trajectory:permits:claim"]
  };
  const db = new MemoryD1();
  for (const [name,token] of Object.entries(tokens)) {
    const hash = await sha256Text(token);
    db.apiKeys.set(hash,{key_hash:hash,key_prefix:"prefix-"+name,organization_id:"org-test",scopes_json:JSON.stringify(scopes[name]),status:"active",subject_id:["evaluator","claimer"].includes(name)?"agent-demo-policy-assistant":name==="principal"?"org-demo-policy-team":null,subject_type:["evaluator","claimer"].includes(name)?"delegate":name==="principal"?"organization":null});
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
    return new Response(JSON.stringify({error:{code:error.code ?? "INTERNAL_ERROR",message:error.message,details:error.details}}), {status:error.status ?? 500,headers:{"content-type":"application/json"}});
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

  const confirmRequest = new Request("https://api.example/v1/trajectory/decisions/"+firstBody.decision.decision_id+"/confirm", {
    method:"POST",headers:{authorization:"Bearer "+tokens.principal,"content-type":"application/json"},
    body:JSON.stringify({confirmation_reference:"confirmation:principal-approval"})
  });
  const confirmed = await worker.fetch(confirmRequest,env);
  assert.equal(confirmed.status,201);
  assert.equal(db.confirmations.length,1);

  const second = await authorizeTrajectoryAction(req(tokens.evaluator,{
    delegation_record_id:record.record_id,action,confirmation_decision_id:firstBody.decision.decision_id,
    policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}
  }),env);
  const body = await readJson(second);
  assert.equal(second.status,201);
  assert.equal(body.decision.decision,"ALLOW");
  assert.equal(body.execution_authority,"ISSUED_UNCLAIMED");
  assert.equal(typeof body.execution_permit,"string");
  assert.equal(db.permits.size,1);
  assert.equal(db.decisions.length,2);
  assert.equal(db.decisions[1].decision,"ALLOW");

  const wrongDigest = await invoke(claimTrajectoryPermit,req(tokens.claimer,{
    execution_permit:body.execution_permit,request_digest:"sha256:"+"0".repeat(64)
  }),env);
  assert.equal(wrongDigest.status,409);
  assert.equal((await readJson(wrongDigest)).error.code,"PERMIT_DIGEST_MISMATCH");

  const unboundClaim = await invoke(claimTrajectoryPermit,req(tokens.claimerUnbound,{
    execution_permit:body.execution_permit,request_digest:body.request_digest
  }),env);
  assert.equal(unboundClaim.status,403);
  assert.equal((await readJson(unboundClaim)).error.code,"DELEGATE_IDENTITY_NOT_BOUND");

  const claimRequest = new Request("https://api.example/v1/trajectory/permits/claim", {
    method:"POST",headers:{authorization:"Bearer "+tokens.claimer,"content-type":"application/json"},
    body:JSON.stringify({execution_permit:body.execution_permit,request_digest:body.request_digest})
  });
  const claimed = await worker.fetch(claimRequest,env);
  const claimBody = await readJson(claimed);
  assert.equal(claimed.status,201,JSON.stringify(claimBody));
  assert.equal(claimBody.claim_status,"CLAIMED");
  assert.equal(claimBody.provider_execution,"NOT_PERFORMED");
  assert.equal([...db.permits.values()][0].state,"CLAIMED");
  assert.equal(db.permitEvents.length,2);
  assert.equal(db.confirmationConsumptions.length,1);

  const replay = await invoke(claimTrajectoryPermit,req(tokens.claimer,{
    execution_permit:body.execution_permit,request_digest:body.request_digest
  }),env);
  assert.equal(replay.status,409);
  assert.equal((await readJson(replay)).error.code,"PERMIT_ALREADY_CONSUMED");
  assert.ok(db.decisions[1].confirmation_event_id);

  const confirmationReplay = await invoke(authorizeTrajectoryAction,req(tokens.evaluator,{
    delegation_record_id:record.record_id,action,confirmation_decision_id:firstBody.decision.decision_id,
    policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}
  }),env);
  assert.equal(confirmationReplay.status,409);
  assert.equal((await readJson(confirmationReplay)).error.code,"CONFIRMATION_ALREADY_CONSUMED");
});


test("the same action digest cannot receive a second active or claimed permit", async () => {
  const {env,tokens,req,record,db} = await setup();
  record.constraints.human_confirmation_required = false;
  await createDelegation(req(tokens.submitter,{record}),env);
  await validateDelegationAuthority(req(tokens.validator,{outcome:"validated",evidence_reference:"evidence:authority",validation_basis:"Reviewed authority."}),env,record.record_id);
  const now = new Date().toISOString();
  await appendDelegationLifecycleEvent(req(tokens.admin,{
    record_type:"delegation_lifecycle_event",schema_version:"0.1",event_id:"activate-idempotency",
    event_type:"ACTIVATED",delegation_record_id:record.record_id,occurred_at:now,effective_at:now,
    actor:{actor_id:"prefix-admin",actor_type:"authorized_administrator"},
    authority_reference:"authority:admin",reason_code:"DPR_ACTIVATED",evidence_references:["evidence:activation"]
  }),env,record.record_id);
  const action = {action_id:"action-idempotent",delegate_id:record.delegate.delegate_id,action_type:"record.prepare",target:"knowledge-base:policy-drafts",recipient:"internal:policy-reviewers",purpose_code:"records.prepare",consequence_class:"C1",parameters:{format:"draft"}};
  const payload = {delegation_record_id:record.record_id,action,policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}};
  const first = await authorizeTrajectoryAction(req(tokens.evaluator,payload),env);
  assert.equal(first.status,201);
  assert.equal((await readJson(first)).decision.decision,"ALLOW");
  const replay = await invoke(authorizeTrajectoryAction,req(tokens.evaluator,payload),env);
  assert.equal(replay.status,409);
  assert.equal((await readJson(replay)).error.code,"ACTION_PERMIT_ALREADY_ISSUED");
  assert.equal(db.permits.size,1);
});

test("permit is revoked when delegation is revoked before claim", async () => {
  const {env,tokens,req,record,db} = await setup();
  await createDelegation(req(tokens.submitter,{record}),env);
  await validateDelegationAuthority(req(tokens.validator,{outcome:"validated",evidence_reference:"evidence:authority",validation_basis:"Reviewed authority."}),env,record.record_id);
  const activation = {
    record_type:"delegation_lifecycle_event",schema_version:"0.1",event_id:"activate-for-race",
    event_type:"ACTIVATED",delegation_record_id:record.record_id,
    occurred_at:"2020-01-01T00:00:00.000Z",effective_at:"2020-01-01T00:00:00.000Z",
    actor:{actor_id:"prefix-admin",actor_type:"authorized_administrator"},
    authority_reference:"authority:admin",reason_code:"DPR_ACTIVATED",evidence_references:["evidence:activation"]
  };
  await appendDelegationLifecycleEvent(req(tokens.admin,activation),env,record.record_id);
  const action = {action_id:"action-race",delegate_id:record.delegate.delegate_id,action_type:"record.prepare",target:"knowledge-base:policy-drafts",recipient:"internal:policy-reviewers",purpose_code:"records.prepare",consequence_class:"C1",parameters:{format:"draft"}};
  const first = await authorizeTrajectoryAction(req(tokens.evaluator,{delegation_record_id:record.record_id,action,policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}}),env);
  const firstBody = await readJson(first);
  await confirmTrajectoryDecision(req(tokens.principal,{confirmation_reference:"confirmation:race-test"}),env,firstBody.decision.decision_id);
  const second = await authorizeTrajectoryAction(req(tokens.evaluator,{delegation_record_id:record.record_id,action,confirmation_decision_id:firstBody.decision.decision_id,policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}}),env);
  const permitBody = await readJson(second);
  assert.equal(permitBody.decision.decision,"ALLOW");

  const revokedAt = new Date().toISOString();
  const revocation = {
    ...activation,event_id:"revoke-before-claim",event_type:"REVOKED",
    occurred_at:revokedAt,effective_at:revokedAt,reason_code:"PRINCIPAL_REVOKED",
    evidence_references:["evidence:revocation"]
  };
  await appendDelegationLifecycleEvent(req(tokens.admin,revocation),env,record.record_id);
  const claim = await invoke(claimTrajectoryPermit,req(tokens.claimer,{
    execution_permit:permitBody.execution_permit,request_digest:permitBody.request_digest
  }),env);
  assert.equal(claim.status,409);
  assert.equal((await readJson(claim)).error.code,"PERMIT_LIFECYCLE_CHANGED");
  assert.equal([...db.permits.values()][0].state,"REVOKED");
  assert.equal(db.permitEvents.at(-1).event_type,"REVOKED");
});

test("lifecycle transitions use a compare-and-swap head and reject stale concurrent writes", async () => {
  const {db,env,tokens,req,record} = await setup();
  await createDelegation(req(tokens.submitter,{record}),env);
  await validateDelegationAuthority(req(tokens.validator,{outcome:"validated",evidence_reference:"evidence:authority",validation_basis:"Reviewed authority."}),env,record.record_id);
  const activation = {
    record_type:"delegation_lifecycle_event",schema_version:"0.1",event_id:"cas-activate",
    event_type:"ACTIVATED",delegation_record_id:record.record_id,
    occurred_at:"2020-01-01T00:00:00.000Z",effective_at:"2020-01-01T00:00:00.000Z",
    actor:{actor_id:"prefix-admin",actor_type:"authorized_administrator"},
    authority_reference:"authority:admin",reason_code:"DPR_ACTIVATED",evidence_references:["evidence:activation"]
  };
  const activated = await appendDelegationLifecycleEvent(req(tokens.admin,activation),env,record.record_id);
  assert.equal(activated.status,201);
  const head = db.lifecycleHeads.get("org-test|"+record.record_id);
  assert.equal(head.version,1);
  assert.equal(head.state,"active");
  assert.equal(head.last_event_id,"cas-activate");

  const now = new Date().toISOString();
  const event = (event_id,event_type) => ({
    ...activation,event_id,event_type,occurred_at:now,effective_at:now,
    reason_code:event_type==="SUSPENDED"?"DPR_SUSPENDED":"DPR_REVOKED",
    evidence_references:["evidence:"+event_id]
  });
  db.holdLifecycleHeadReads(2);
  const results = await Promise.all([
    invoke(appendDelegationLifecycleEvent,req(tokens.admin,event("cas-suspend","SUSPENDED")),env,record.record_id),
    invoke(appendDelegationLifecycleEvent,req(tokens.admin,event("cas-revoke","REVOKED")),env,record.record_id)
  ]);
  assert.equal(results.filter(x=>x.status===201).length,1);
  assert.equal(results.filter(x=>x.status===409).length,1);
  const loser = results.find(x=>x.status===409);
  assert.equal((await readJson(loser)).error.code,"LIFECYCLE_CONCURRENT_MODIFICATION");
  assert.equal(db.lifecycle.length,2);
  assert.equal(head.version,2);
  assert.equal(db.lifecycle.some(x=>x.event_id===head.last_event_id),true);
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


test("permit claim loses a concurrent revocation race at the lifecycle-version compare-and-swap", async () => {
  const {db,env,tokens,req,record} = await setup();
  await createDelegation(req(tokens.submitter,{record}),env);
  await validateDelegationAuthority(req(tokens.validator,{outcome:"validated",evidence_reference:"evidence:authority",validation_basis:"Reviewed authority."}),env,record.record_id);
  const activation = {
    record_type:"delegation_lifecycle_event",schema_version:"0.1",event_id:"activate-atomic-race",
    event_type:"ACTIVATED",delegation_record_id:record.record_id,
    occurred_at:"2020-01-01T00:00:00.000Z",effective_at:"2020-01-01T00:00:00.000Z",
    actor:{actor_id:"prefix-admin",actor_type:"authorized_administrator"},
    authority_reference:"authority:admin",reason_code:"DPR_ACTIVATED",evidence_references:["evidence:activation"]
  };
  await appendDelegationLifecycleEvent(req(tokens.admin,activation),env,record.record_id);
  const action = {action_id:"action-atomic-race",delegate_id:record.delegate.delegate_id,action_type:"record.prepare",target:"knowledge-base:policy-drafts",recipient:"internal:policy-reviewers",purpose_code:"records.prepare",consequence_class:"C1",parameters:{format:"draft"}};
  const pending = await authorizeTrajectoryAction(req(tokens.evaluator,{delegation_record_id:record.record_id,action,policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}}),env);
  const pendingBody = await readJson(pending);
  await confirmTrajectoryDecision(req(tokens.principal,{confirmation_reference:"confirmation:atomic-race"}),env,pendingBody.decision.decision_id);
  const authorized = await authorizeTrajectoryAction(req(tokens.evaluator,{delegation_record_id:record.record_id,action,confirmation_decision_id:pendingBody.decision.decision_id,policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}}),env);
  const permitBody = await readJson(authorized);
  assert.equal(permitBody.decision.decision,"ALLOW");
  const head = db.lifecycleHeads.get("org-test|"+record.record_id);
  db.beforePermitClaim = () => {
    const occurredAt = new Date().toISOString();
    head.version += 1;
    head.state = "revoked";
    head.last_effective_at = occurredAt;
    head.last_event_id = "concurrent-revocation-event";
    db.lifecycle.push({
      event_id:"concurrent-revocation-event",organization_id:"org-test",delegation_record_id:record.record_id,
      event_type:"REVOKED",occurred_at:occurredAt,effective_at:occurredAt,
      event_json:JSON.stringify({...activation,event_id:"concurrent-revocation-event",event_type:"REVOKED",occurred_at:occurredAt,effective_at:occurredAt,reason_code:"PRINCIPAL_REVOKED"})
    });
  };
  const claim = await invoke(claimTrajectoryPermit,req(tokens.claimer,{
    execution_permit:permitBody.execution_permit,request_digest:permitBody.request_digest
  }),env);
  assert.equal(claim.status,409);
  assert.equal((await readJson(claim)).error.code,"PERMIT_LIFECYCLE_CHANGED");
  assert.equal([...db.permits.values()][0].state,"REVOKED");
  assert.equal(db.permitEvents.at(-1).event_type,"REVOKED");
});


test("principal confirmation expires with the pending decision window", async () => {
  const {db,env,tokens,req,record} = await setup();
  await createDelegation(req(tokens.submitter,{record}),env);
  await validateDelegationAuthority(req(tokens.validator,{outcome:"validated",evidence_reference:"evidence:authority",validation_basis:"Reviewed authority."}),env,record.record_id);
  const activation = {
    record_type:"delegation_lifecycle_event",schema_version:"0.1",event_id:"activate-confirmation-expiry",
    event_type:"ACTIVATED",delegation_record_id:record.record_id,
    occurred_at:"2020-01-01T00:00:00.000Z",effective_at:"2020-01-01T00:00:00.000Z",
    actor:{actor_id:"prefix-admin",actor_type:"authorized_administrator"},
    authority_reference:"authority:admin",reason_code:"DPR_ACTIVATED",evidence_references:["evidence:activation"]
  };
  await appendDelegationLifecycleEvent(req(tokens.admin,activation),env,record.record_id);
  const action = {action_id:"action-expiring-confirmation",delegate_id:record.delegate.delegate_id,action_type:"record.prepare",target:"knowledge-base:policy-drafts",recipient:"internal:policy-reviewers",purpose_code:"records.prepare",consequence_class:"C1",parameters:{format:"draft"}};
  const pending = await authorizeTrajectoryAction(req(tokens.evaluator,{delegation_record_id:record.record_id,action,policy:{policy_id:"eii.trajectory.test",policy_version:"0.1"}}),env);
  const pendingBody = await readJson(pending);
  db.decisions.find(x=>x.decision_id===pendingBody.decision.decision_id).created_at = new Date(Date.now()-601000).toISOString();
  const result = await invoke(confirmTrajectoryDecision,req(tokens.principal,{confirmation_reference:"confirmation:too-late"}),env,pendingBody.decision.decision_id);
  assert.equal(result.status,410);
  assert.equal((await readJson(result)).error.code,"CONFIRMATION_WINDOW_EXPIRED");
  assert.equal(db.confirmations.length,0);
});
