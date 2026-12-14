"use strict";
// Use only inside the disposable Xvfb desktop launched by test/desktop-demo.sh.
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { dispatchTool } = require("../lib/registry");
const principal = { scopes:["pc:desktop:layout"] };

async function demo() {
  for (const layout of ["left","right","center"]) {
    const plan = await dispatchTool("desktop_layout",{layout},principal);
    assert.equal(plan.applied,false);
    console.log("Preview",layout,plan.target);
    await wait(1200);
    const result = await dispatchTool("desktop_layout",{layout,apply:true},principal);
    console.log("Measured",layout,result.after);
    assert.ok(result.after.every((v,i)=>Math.abs(v-plan.target[i])<60));
    await wait(1800);
  }
}
if (process.env.SOLISK_TEST_XVFB === "1") demo().catch(err => { console.error(err); process.exitCode = 1; });
