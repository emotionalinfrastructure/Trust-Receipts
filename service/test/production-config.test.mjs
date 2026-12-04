import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const serviceRoot = fileURLToPath(new URL("..", import.meta.url));
const configSource = await readFile(join(serviceRoot,"wrangler.toml"),"utf8");
const validDatabaseId = "123e4567-e89b-42d3-a456-426614174000";
const productionEnvironment = {
  ...process.env,
  TRUST_RECEIPT_BASE_URL:"https://api.emotionalinfrastructure.org",
  TRUST_RECEIPT_SMOKE_ORIGIN:"https://demo.emotionalinfrastructure.org",
  CLOUDFLARE_ACCOUNT_ID:"test-account-id",
  CLOUDFLARE_API_TOKEN:"test-token"
};

async function validate(overrides={}) {
  const directory = await mkdtemp(join(tmpdir(),"ei-config-validation-"));
  try {
    const configPath = join(directory,"wrangler.toml");
    const config = configSource.replaceAll("00000000-0000-0000-0000-000000000000",validDatabaseId);
    await writeFile(configPath,config,"utf8");
    return spawnSync(process.execPath,["tools/validate-config.mjs","--production"],{
      cwd:serviceRoot,
      encoding:"utf8",
      env:{...productionEnvironment,WRANGLER_CONFIG_PATH:configPath,...overrides}
    });
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
}

test("production config accepts an explicitly allowed HTTPS smoke origin",async()=>{
  const result=await validate();
  assert.equal(result.status,0,result.stderr+result.stdout);
  assert.match(result.stdout,/"result": "pass"/u);
});

test("production config rejects a smoke origin absent from ALLOWED_ORIGINS",async()=>{
  const result=await validate({TRUST_RECEIPT_SMOKE_ORIGIN:"https://unauthorized.example"});
  assert.notEqual(result.status,0);
  assert.match(result.stderr+result.stdout,/must be included in ALLOWED_ORIGINS/u);
});

test("production config rejects a missing smoke origin before deployment",async()=>{
  const result=await validate({TRUST_RECEIPT_SMOKE_ORIGIN:""});
  assert.notEqual(result.status,0);
  assert.match(result.stderr+result.stdout,/TRUST_RECEIPT_SMOKE_ORIGIN is missing/u);
});
