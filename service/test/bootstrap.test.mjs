import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.mjs";

function b64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

class BootstrapD1 {
  constructor() {
    this.apiKeys = [];
    this.issuerKeys = new Map();
    this.bootstrapState = null;
    this.auditEvents = [];
    this.queue = Promise.resolve();
    this.bootstrapReadBarrier = null;
  }

  async readBootstrapState() {
    const snapshot = this.bootstrapState ? { ...this.bootstrapState } : null;
    const barrier = this.bootstrapReadBarrier;
    if (barrier) {
      barrier.arrivals += 1;
      if (barrier.arrivals === barrier.target) barrier.release();
      await barrier.promise;
      if (barrier.arrivals >= barrier.target) this.bootstrapReadBarrier = null;
    }
    return snapshot;
  }

  holdBootstrapReads(target) {
    let release;
    const promise = new Promise(resolve => { release = resolve; });
    this.bootstrapReadBarrier = { target, arrivals: 0, promise, release };
  }

  prepare(sql) {
    const db = this;
    let values = [];
    const statement = {
      sql,
      bind(...args) { values = args; return statement; },
      async first() {
        if (sql.includes("FROM bootstrap_state")) return db.readBootstrapState();
        if (sql.includes("FROM api_keys WHERE key_hash")) return db.apiKeys.find(row=>row.key_hash===values[0]) ?? null;
        if (sql.includes("FROM api_keys WHERE organization_id")) return db.apiKeys.find(row=>row.organization_id===values[0] && row.key_prefix===values[1]) ?? null;
        return null;
      },
      async all() {
        if (sql.includes("FROM api_keys WHERE organization_id")) return {results:db.apiKeys.filter(row=>row.organization_id===values[0] && (!sql.includes("status = 'active'") || row.status==="active")).map(row=>({...row}))};
        return {results:[]};
      },
      async run() {
        if (sql.includes("UPDATE api_keys SET last_used_at")) {
          const row=db.apiKeys.find(item=>item.key_hash===values[1]);
          if (row) row.last_used_at=values[0];
          return {meta:{changes:row?1:0}};
        } else if (sql.includes("UPDATE api_keys SET status = 'revoked'")) {
          const row=db.apiKeys.find(item=>item.organization_id===values[0] && item.key_prefix===values[1] && item.status==="active");
          if (row) row.status="revoked";
          return {meta:{changes:row?1:0}};
        } else if (sql.includes("INSERT INTO api_keys")) {
          db.apiKeys.push({
            key_hash:values[0],key_prefix:values[1],organization_id:values[2],
            label:values[3],scopes_json:values[4],status:"active",
            subject_id:values[5],subject_type:values[6],created_at:values[7],last_used_at:null
          });
        } else if (sql.includes("INSERT INTO issuer_keys")) {
          db.issuerKeys.set(values[0],{key_id:values[0],public_jwk_json:values[1],created_at:values[2]});
        } else if (sql.includes("INSERT INTO bootstrap_state")) {
          if (db.bootstrapState) throw new Error("UNIQUE constraint failed: bootstrap_state.singleton_id");
          db.bootstrapState = {singleton_id:1,used_at:values[0],organization_id:values[1],api_key_prefix:values[2]};
        } else if (sql.includes("INSERT INTO audit_events")) {
          db.auditEvents.push({
            event_id:values[0],event_type:values[1],actor:values[2],
            subject:values[3],details_json:values[4],created_at:values[5]
          });
        }
        return {meta:{changes:1}};
      }
    };
    return statement;
  }

  async batch(statements) {
    const previous = this.queue;
    let release;
    this.queue = new Promise(resolve => { release = resolve; });
    await previous;
    const snapshot = {
      apiKeys:structuredClone(this.apiKeys),
      issuerKeys:structuredClone(this.issuerKeys),
      bootstrapState:structuredClone(this.bootstrapState),
      auditEvents:structuredClone(this.auditEvents)
    };
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    } catch (error) {
      Object.assign(this,snapshot);
      throw error;
    } finally {
      release();
    }
  }
}

async function setup() {
  const pair = await crypto.subtle.generateKey({name:"Ed25519"},true,["sign","verify"]);
  const [privateKey,publicKey] = await Promise.all([
    crypto.subtle.exportKey("pkcs8",pair.privateKey),
    crypto.subtle.exportKey("spki",pair.publicKey)
  ]);
  const db = new BootstrapD1();
  const env = {
    DB:db,
    BOOTSTRAP_ADMIN_TOKEN:"bootstrap-token-for-test",
    PUBLIC_BASE_URL:"https://api.example.test",
    ISSUER_ORGANIZATION_ID:"org:example",
    ISSUER_DISPLAY_NAME:"Example Organization",
    ISSUER_KEY_ID:"issuer-test-1",
    ISSUER_PRIVATE_KEY_PKCS8_BASE64:b64(privateKey),
    ISSUER_PUBLIC_KEY_SPKI_BASE64:b64(publicKey),
    ALLOWED_ORIGINS:"https://demo.example.test"
  };
  const request = (token=env.BOOTSTRAP_ADMIN_TOKEN,body={organization_id:"org:example",label:"initial scoped key",scopes:["decisions:evaluate","admin:keys:write","admin:keys:read","admin:keys:revoke"]}) =>
    new Request("https://api.example.test/v1/admin/bootstrap",{
      method:"POST",
      headers:{
        authorization:"Bearer "+token,
        "content-type":"application/json",
        origin:"https://demo.example.test"
      },
      body:JSON.stringify(body)
    });
  return {db,env,request};
}

async function readJson(response) {
  return response.json();
}

test("bootstrap creates one scoped key and atomically records one-time state",async()=>{
  const {db,env,request}=await setup();
  const response=await worker.fetch(request(),env);
  const body=await readJson(response);
  assert.equal(response.status,201);
  assert.equal(typeof body.api_key,"string");
  assert.equal(db.apiKeys.length,1);
  assert.equal(db.issuerKeys.size,1);
  assert.equal(db.bootstrapState.singleton_id,1);
  assert.equal(db.auditEvents.length,1);

  const repeated=await worker.fetch(request(),env);
  assert.equal(repeated.status,409);
  assert.equal((await readJson(repeated)).error.code,"BOOTSTRAP_ALREADY_USED");
  assert.equal(db.apiKeys.length,1);
  assert.equal(db.auditEvents.length,1);
});

test("bootstrap admin key can provision, inventory, and revoke subject-bound API keys",async()=>{
  const {db,env,request}=await setup();
  const bootstrap=await worker.fetch(request(),env);
  const bootstrapBody=await readJson(bootstrap);
  assert.equal(bootstrap.status,201);
  const adminToken=bootstrapBody.api_key;
  const createRequest=(body)=>new Request("https://api.example.test/v1/admin/api-keys",{
    method:"POST",headers:{authorization:"Bearer "+adminToken,"content-type":"application/json",origin:"https://demo.example.test"},
    body:JSON.stringify(body)
  });
  const created=await worker.fetch(createRequest({
    label:"trajectory delegate",
    scopes:["trajectory:authorize","trajectory:permits:claim"],
    subject_id:"agent:policy-assistant",
    subject_type:"delegate"
  }),env);
  const createdBody=await readJson(created);
  assert.equal(created.status,201);
  assert.equal(typeof createdBody.api_key,"string");
  assert.equal(db.apiKeys.length,2);
  const delegateRow=db.apiKeys.find(row=>row.key_prefix===createdBody.key_prefix);
  assert.equal(delegateRow.subject_id,"agent:policy-assistant");
  assert.equal(delegateRow.subject_type,"delegate");

  const backupAdmin=await worker.fetch(createRequest({
    label:"backup key administrator",
    scopes:["admin:keys:write","admin:keys:read","admin:keys:revoke"]
  }),env);
  const backupBody=await readJson(backupAdmin);
  assert.equal(backupAdmin.status,201);
  const revoker=await worker.fetch(createRequest({
    label:"key revocation operator",
    scopes:["admin:keys:revoke"]
  }),env);
  const revokerBody=await readJson(revoker);
  assert.equal(revoker.status,201);

  const list=await worker.fetch(new Request("https://api.example.test/v1/admin/api-keys",{
    method:"GET",headers:{authorization:"Bearer "+adminToken,origin:"https://demo.example.test"}
  }),env);
  const listBody=await readJson(list);
  assert.equal(list.status,200);
  assert.equal(listBody.api_keys.length,4);
  assert.equal(JSON.stringify(listBody).includes("key_hash"),false);

  const selfRevoke=await worker.fetch(new Request("https://api.example.test/v1/admin/api-keys/"+db.apiKeys[0].key_prefix+"/revoke",{
    method:"POST",headers:{authorization:"Bearer "+adminToken,origin:"https://demo.example.test"}
  }),env);
  assert.equal(selfRevoke.status,409);
  assert.equal((await readJson(selfRevoke)).error.code,"CANNOT_REVOKE_CURRENT_KEY");

  const revoked=await worker.fetch(new Request("https://api.example.test/v1/admin/api-keys/"+createdBody.key_prefix+"/revoke",{
    method:"POST",headers:{authorization:"Bearer "+adminToken,origin:"https://demo.example.test"}
  }),env);
  assert.equal(revoked.status,200);
  assert.equal(db.apiKeys.find(row=>row.key_prefix===createdBody.key_prefix).status,"revoked");

  const revokeOriginalAdmin=await worker.fetch(new Request("https://api.example.test/v1/admin/api-keys/"+db.apiKeys[0].key_prefix+"/revoke",{
    method:"POST",headers:{authorization:"Bearer "+revokerBody.api_key,origin:"https://demo.example.test"}
  }),env);
  assert.equal(revokeOriginalAdmin.status,200);
  const revokeFinalAdmin=await worker.fetch(new Request("https://api.example.test/v1/admin/api-keys/"+backupBody.key_prefix+"/revoke",{
    method:"POST",headers:{authorization:"Bearer "+revokerBody.api_key,origin:"https://demo.example.test"}
  }),env);
  assert.equal(revokeFinalAdmin.status,409);
  assert.equal((await readJson(revokeFinalAdmin)).error.code,"LAST_ADMIN_KEY");
  assert.equal(db.apiKeys.find(row=>row.key_prefix===backupBody.key_prefix).status,"active");
});

test("API key creation rejects trajectory credentials without subject binding",async()=>{
  const {db,env,request}=await setup();
  const bootstrap=await worker.fetch(request(),env);
  const body=await readJson(bootstrap);
  const response=await worker.fetch(new Request("https://api.example.test/v1/admin/api-keys",{
    method:"POST",headers:{authorization:"Bearer "+body.api_key,"content-type":"application/json",origin:"https://demo.example.test"},
    body:JSON.stringify({label:"unbound delegate",scopes:["trajectory:authorize"]})
  }),env);
  assert.equal(response.status,422);
  assert.equal((await readJson(response)).error.code,"DELEGATE_SUBJECT_REQUIRED");
  assert.equal(db.apiKeys.length,1);
});

test("concurrent bootstrap requests produce exactly one key and one conflict",async()=>{
  const {db,env,request}=await setup();
  db.holdBootstrapReads(2);
  const responses=await Promise.all([
    worker.fetch(request(),env),
    worker.fetch(request(),env)
  ]);
  const statuses=responses.map(response=>response.status).sort((a,b)=>a-b);
  assert.deepEqual(statuses,[201,409]);
  const conflict=responses.find(response=>response.status===409);
  assert.equal((await readJson(conflict)).error.code,"BOOTSTRAP_ALREADY_USED");
  assert.equal(db.apiKeys.length,1);
  assert.equal(db.auditEvents.length,1);
  assert.ok(db.bootstrapState.used_at);
});

test("invalid bootstrap credential does not consume bootstrap state",async()=>{
  const {db,env,request}=await setup();
  const response=await worker.fetch(request("incorrect-token"),env);
  assert.equal(response.status,401);
  assert.equal((await readJson(response)).error.code,"BOOTSTRAP_AUTHENTICATION_FAILED");
  assert.equal(db.bootstrapState,null);
  assert.equal(db.apiKeys.length,0);
});
