import { createHash, randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const fixture = JSON.parse(await readFile(new URL("../examples/trajectory-sales-demo.json", import.meta.url), "utf8"));
const organizationId = "org:eii-trajectory-d1-ci";
const tokens = {
  submitter:"ci-trajectory-submit-token",
  validator:"ci-trajectory-validator-token",
  admin:"ci-trajectory-admin-token",
  delegate:"ci-trajectory-delegate-token",
  principal:"ci-trajectory-principal-token",
  adminKeys:"ci-trajectory-admin-keys-token"
};
const keys = [
  {name:"submitter",prefix:"ci-submit-001",scopes:["trajectory:dprs:write","trajectory:dprs:read"],subjectId:null,subjectType:null},
  {name:"validator",prefix:"ci-validator-001",scopes:["trajectory:authority:validate"],subjectId:null,subjectType:null},
  {name:"admin",prefix:"ci-admin-001",scopes:["trajectory:lifecycle:write","trajectory:lifecycle:admin"],subjectId:null,subjectType:null},
  {name:"delegate",prefix:"ci-delegate-001",scopes:["trajectory:authorize","trajectory:permits:claim"],subjectId:fixture.delegation.delegate.delegate_id,subjectType:"delegate"},
  {name:"principal",prefix:"ci-principal-001",scopes:["trajectory:confirm"],subjectId:fixture.delegation.principal.principal_id,subjectType:"organization"},
  {name:"adminKeys",prefix:"ci-admin-keys-001",scopes:["admin:keys:write","admin:keys:read","admin:keys:revoke"],subjectId:null,subjectType:null}
];
const quote = (value) => value === null || value === undefined ? "NULL" : "'" + String(value).replaceAll("'","''") + "'";
const hash = (value) => createHash("sha256").update(value).digest("hex");
function runWrangler(args) {
  const result = spawnSync("npx",["--yes","wrangler@4.112.0",...args,"--config","wrangler.toml"],{encoding:"utf8",timeout:120000});
  if (result.status !== 0) throw new Error("Wrangler command failed: " + result.stderr + result.stdout);
  return result.stdout;
}

const insertSql = "INSERT OR REPLACE INTO api_keys (key_hash,key_prefix,organization_id,label,scopes_json,status,subject_id,subject_type,created_at) VALUES " +
  keys.map((key) => {
    const token = tokens[key.name];
    return "(" + [
      quote(hash(token)),quote(key.prefix),quote(organizationId),quote("CI "+key.name),
      quote(JSON.stringify(key.scopes)),quote("active"),
      key.subjectId === null ? "NULL" : quote(key.subjectId),
      key.subjectType === null ? "NULL" : quote(key.subjectType),
      quote(new Date().toISOString())
    ].join(",") + ")";
  }).join(",") + ";";
runWrangler(["d1","execute","ai-trust-receipts","--local","--command",insertSql]);

const output = [];
const child = spawn("npx",["--yes","wrangler@4.112.0","dev","--local","--ip","127.0.0.1","--port","8787","--config","wrangler.toml"],{stdio:["ignore","pipe","pipe"],detached:process.platform!=="win32"});
child.stdout.on("data",(chunk)=>output.push(String(chunk)));
child.stderr.on("data",(chunk)=>output.push(String(chunk)));
const base = "http://127.0.0.1:8787";
async function waitForWorker() {
  for (let i=0;i<120;i++) {
    if (child.exitCode !== null) throw new Error("Wrangler dev exited before readiness: " + output.join(""));
    try {
      const response = await fetch(base+"/health",{signal:AbortSignal.timeout(1000)});
      if (response.ok) return;
    } catch {}
    await sleep(250);
  }
  throw new Error("Wrangler dev did not become healthy: " + output.join(""));
}
async function api(method,path,token,body) {
  const response = await fetch(base+path,{
    method,
    headers:{"authorization":"Bearer "+token,"content-type":"application/json"},
    ...(body === undefined ? {} : {body:JSON.stringify(body)}),
    signal:AbortSignal.timeout(10000)
  });
  const text = await response.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = {raw:text}; }
  return {status:response.status,body:parsed};
}
function assert(condition,message) {
  if (!condition) throw new Error(message);
}
try {
  await waitForWorker();

  const provisioned = await api("POST","/v1/admin/api-keys",tokens.adminKeys,{
    label:"CI provisioned delegate",
    scopes:["trajectory:authorize","trajectory:permits:claim"],
    subject_id:fixture.delegation.delegate.delegate_id,
    subject_type:"delegate"
  });
  assert(provisioned.status===201 && typeof provisioned.body.api_key==="string","API key provisioning failed: "+JSON.stringify(provisioned.body));
  const inventory = await api("GET","/v1/admin/api-keys",tokens.adminKeys);
  assert(inventory.status===200 && inventory.body.api_keys.some(key=>key.key_prefix===provisioned.body.key_prefix),"API key inventory did not include the created key.");
  assert(!JSON.stringify(inventory.body).includes("key_hash"),"API key inventory leaked a key hash.");
  const revokedKey = await api("POST","/v1/admin/api-keys/"+provisioned.body.key_prefix+"/revoke",tokens.adminKeys,{});
  assert(revokedKey.status===200 && revokedKey.body.status==="revoked","API key revocation failed: "+JSON.stringify(revokedKey.body));

  const record = structuredClone(fixture.delegation);
  record.record_id = "dpr-ci-" + randomUUID();
  record.authority_source.validation_status = "pending";

  const created = await api("POST","/v1/trajectory/delegations",tokens.submitter,{record});
  assert(created.status===201,"DPR create failed: "+JSON.stringify(created.body));

  const attested = await api("POST","/v1/trajectory/delegations/"+record.record_id+"/authority-validation",tokens.validator,{
    outcome:"validated",
    evidence_reference:"ci:evidence:authority-review",
    validation_basis:"CI integration test: independent validator credential attests the synthetic authority source."
  });
  assert(attested.status===201,"Independent authority validation failed: "+JSON.stringify(attested.body));

  const now = new Date().toISOString();
  const activated = await api("POST","/v1/trajectory/delegations/"+record.record_id+"/lifecycle-events",tokens.admin,{
    record_type:"delegation_lifecycle_event",
    schema_version:"0.1",
    event_id:"event-ci-activate-"+randomUUID(),
    event_type:"ACTIVATED",
    delegation_record_id:record.record_id,
    occurred_at:now,
    effective_at:now,
    actor:{actor_id:"ci-admin-001",actor_type:"authorized_administrator"},
    authority_reference:"ci:authority:admin",
    reason_code:"CI_DPR_ACTIVATED",
    evidence_references:["ci:evidence:activation"]
  });
  assert(activated.status===201,"Lifecycle activation failed: "+JSON.stringify(activated.body));

  const action = {...fixture.scenarios[0].action,action_id:"action-ci-"+randomUUID(),delegate_id:record.delegate.delegate_id};
  const policy = fixture.policy;
  const pending = await api("POST","/v1/trajectory/authorize",tokens.delegate,{delegation_record_id:record.record_id,action,policy});
  assert(pending.status===201 && pending.body.decision?.decision==="REQUIRE_CONFIRMATION","Expected REQUIRE_CONFIRMATION: "+JSON.stringify(pending.body));

  const confirmed = await api("POST","/v1/trajectory/decisions/"+pending.body.decision.decision_id+"/confirm",tokens.principal,{
    confirmation_reference:"ci:principal-confirmation:"+randomUUID()
  });
  assert(confirmed.status===201,"Principal confirmation failed: "+JSON.stringify(confirmed.body));

  const allowed = await api("POST","/v1/trajectory/authorize",tokens.delegate,{
    delegation_record_id:record.record_id,action,policy,confirmation_decision_id:pending.body.decision.decision_id
  });
  assert(allowed.status===201 && allowed.body.decision?.decision==="ALLOW","Expected persisted ALLOW: "+JSON.stringify(allowed.body));
  assert(typeof allowed.body.execution_permit==="string","ALLOW did not return a one-time opaque permit.");
  assert(allowed.body.execution_authority==="ISSUED_UNCLAIMED","Permit was not issued in ISSUED state.");

  const claimBody = {execution_permit:allowed.body.execution_permit,request_digest:allowed.body.request_digest};
  const claims = await Promise.all([
    api("POST","/v1/trajectory/permits/claim",tokens.delegate,claimBody),
    api("POST","/v1/trajectory/permits/claim",tokens.delegate,claimBody)
  ]);
  const successes = claims.filter((result)=>result.status===201);
  const conflicts = claims.filter((result)=>result.status===409);
  assert(successes.length===1 && conflicts.length===1,"Concurrent claim must produce exactly one 201 and one 409: "+JSON.stringify(claims));
  assert(successes[0].body.claim_status==="CLAIMED","Winning claim did not reach CLAIMED.");
  assert(successes[0].body.provider_execution==="NOT_PERFORMED","Provider execution must remain explicitly outside this service.");

  const backupAdmin = await api("POST","/v1/admin/api-keys",tokens.adminKeys,{
    label:"CI backup key administrator",
    scopes:["admin:keys:write","admin:keys:read","admin:keys:revoke"]
  });
  assert(backupAdmin.status===201,"Backup admin key creation failed: "+JSON.stringify(backupAdmin.body));
  const revoker = await api("POST","/v1/admin/api-keys",tokens.adminKeys,{
    label:"CI key revocation operator",
    scopes:["admin:keys:revoke"]
  });
  assert(revoker.status===201,"Key revoker creation failed: "+JSON.stringify(revoker.body));
  const revokePrimaryAdmin = await api("POST","/v1/admin/api-keys/ci-admin-keys-001/revoke",revoker.body.api_key,{});
  assert(revokePrimaryAdmin.status===200,"Primary admin key revocation failed: "+JSON.stringify(revokePrimaryAdmin.body));
  const revokeFinalAdmin = await api("POST","/v1/admin/api-keys/"+backupAdmin.body.key_prefix+"/revoke",revoker.body.api_key,{});
  assert(revokeFinalAdmin.status===409 && revokeFinalAdmin.body.error?.code==="LAST_ADMIN_KEY","Final admin key revocation was not blocked: "+JSON.stringify(revokeFinalAdmin.body));

  const read = await api("GET","/v1/trajectory/delegations/"+record.record_id,tokens.submitter);
  assert(read.status===200 && read.body.record?.record_id===record.record_id,"Persisted DPR could not be read back.");

  const noConfirmationRecord = structuredClone(fixture.delegation);
  noConfirmationRecord.record_id = "dpr-ci-idempotency-" + randomUUID();
  noConfirmationRecord.authority_source.validation_status = "pending";
  noConfirmationRecord.constraints.human_confirmation_required = false;
  const secondCreated = await api("POST","/v1/trajectory/delegations",tokens.submitter,{record:noConfirmationRecord});
  assert(secondCreated.status===201,"Second DPR intake failed: "+JSON.stringify(secondCreated.body));
  const secondAttestation = await api("POST","/v1/trajectory/delegations/"+noConfirmationRecord.record_id+"/authority-validation",tokens.validator,{
    outcome:"validated",evidence_reference:"ci:evidence:authority-review-2",
    validation_basis:"CI integration test: second synthetic authority attestation."
  });
  assert(secondAttestation.status===201,"Second DPR authority validation failed: "+JSON.stringify(secondAttestation.body));
  const secondActivation = await api("POST","/v1/trajectory/delegations/"+noConfirmationRecord.record_id+"/lifecycle-events",tokens.admin,{
    record_type:"delegation_lifecycle_event",schema_version:"0.1",
    event_id:"event-ci-activate-2-"+randomUUID(),event_type:"ACTIVATED",
    delegation_record_id:noConfirmationRecord.record_id,occurred_at:now,effective_at:now,
    actor:{actor_id:"ci-admin-001",actor_type:"authorized_administrator"},
    authority_reference:"ci:authority:admin",reason_code:"CI_DPR_ACTIVATED",
    evidence_references:["ci:evidence:activation-2"]
  });
  assert(secondActivation.status===201,"Second DPR activation failed: "+JSON.stringify(secondActivation.body));
  const idempotentAction = {...fixture.scenarios[0].action,action_id:"action-ci-idempotency-"+randomUUID(),delegate_id:noConfirmationRecord.delegate.delegate_id};
  const idempotentPayload = {delegation_record_id:noConfirmationRecord.record_id,action:idempotentAction,policy};
  const idempotentFirst = await api("POST","/v1/trajectory/authorize",tokens.delegate,idempotentPayload);
  assert(idempotentFirst.status===201 && idempotentFirst.body.decision?.decision==="ALLOW","Expected non-confirmation ALLOW: "+JSON.stringify(idempotentFirst.body));
  const idempotentReplay = await api("POST","/v1/trajectory/authorize",tokens.delegate,idempotentPayload);
  assert(idempotentReplay.status===409 && idempotentReplay.body.error?.code==="ACTION_PERMIT_ALREADY_ISSUED","Duplicate action digest must not issue another permit: "+JSON.stringify(idempotentReplay.body));

  console.log(JSON.stringify({
    result:"PASS",
    database:"local D1",
    organization_id:organizationId,
    checks:[
      "API key creation, inventory, and revocation",
      "backup administrator key retention and final-admin revocation guard",
      "authenticated DPR intake",
      "independent authority attestation",
      "administrator lifecycle activation",
      "principal-bound human confirmation",
      "persisted ALLOW and one-time opaque permit issuance",
      "concurrent one-use permit claim: exactly one winner",
      "single-permit idempotency: duplicate action digest rejected",
      "DPR read-back"
    ],
    api_key_management_statuses:[provisioned.status,inventory.status,revokedKey.status,backupAdmin.status,revoker.status,revokePrimaryAdmin.status,revokeFinalAdmin.status],
    claim_statuses:claims.map((result)=>result.status),
    duplicate_authorization_status:idempotentReplay.status,
    duplicate_authorization_error:idempotentReplay.body.error.code,
    provider_execution:"NOT_PERFORMED",
    claim_boundary:"pre-provider only"
  },null,2));
} finally {
  try {
    if (process.platform !== "win32" && child.pid) process.kill(-child.pid,"SIGTERM");
    else child.kill("SIGTERM");
  } catch {}
  await Promise.race([new Promise((resolve)=>child.once("exit",resolve)),sleep(3000)]);
}
