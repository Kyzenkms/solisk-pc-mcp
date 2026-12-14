"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { desktopTools, frame } = require("../../tools/desktop");
const get = (os, env, run, name) => desktopTools(os,env,run).find(t => t.name === name).handler;

test("Windows stays native and unavailable sessions do not issue commands", async () => {
  assert.deepEqual(desktopTools("win32"),[]);
  for (const env of [{},{DISPLAY:":0",WAYLAND_DISPLAY:"wayland-0"}]) {
    await assert.rejects(get("linux",env,assert.fail,"desktop_layout")({layout:"left",apply:true}), /X11/);
  }
  assert.deepEqual(frame([0,20,1440,880],"center"),[180,130,1080,660]);
});
test("X11 preview makes no changes and focus drift stops apply", async () => {
  let focus = "12";
  const run = async (_,args) => {
    if (args[0] === "getactivewindow") return focus;
    if (args[0] === "getdisplaygeometry") return "1920 1080";
    if (args[0] === "getwindowgeometry") {
      focus = "13";
      return "X=10\nY=20\nWIDTH=640\nHEIGHT=480";
    }
    assert.fail("Unexpected write");
  };
  const layout = get("linux",{DISPLAY:":0"},run,"desktop_layout");
  assert.deepEqual((await layout({layout:"right"})).target,[960,0,960,1080]);
  focus = "12";
  await assert.rejects(layout({layout:"left",apply:true}),/Focus changed/);
});
test("macOS window adapter sends bounded coordinates and reports actual size",async () => {
  const calls = [];
  const layout = get("darwin",{},async (program,args) => {
    assert.equal(program,"osascript");
    calls.push(args);
    return JSON.stringify({id:"7",bounds:[0,25,1200,800],actual:[0,25,600,800]});
  },"desktop_layout");
  assert.equal((await layout({layout:"left",apply:true})).exact,true);
  assert.deepEqual(calls[1].slice(-5),["7","0","25","600","800"]);
});
test("audio rejects invalid inputs before writing and reads back the output",async () => {
  for (const os of ["darwin","linux"]) {
    const calls = [];
    const audio = get(os,{},async (program,args) => {
      calls.push([program,args]);
      return os === "darwin" ? "32, true" : "Volume: 0.32 [MUTED]";
    },"desktop_audio");
    for (const percent of [-1,101,1.5,"10",undefined]) await assert.rejects(audio({action:"level",percent}));
    assert.equal(calls.length,0);
    assert.deepEqual(await audio({action:"mute"}),{percent:32,muted:true});
    assert.equal(calls.length,2);
  }
});
test("read-only scopes cannot actuate the desktop locally or through relay",() => {
  for (const {hasScope} of [require("../../lib/scopes"),require("../../relay-server/scopes")]) {
    for (const scope of ["pc:desktop:read","mcp:resources","pc:file:read"]) {
      assert.equal(hasScope([scope],"desktop_layout"),false);
      assert.equal(hasScope([scope],"desktop_audio"),false);
    }
    assert.equal(hasScope(["pc:desktop:audio"],"desktop_audio"),true);
    assert.equal(hasScope(["pc:desktop:layout"],"desktop_layout"),true);
  }
});

test("macOS compiles the actual window and volume scripts without controlling a user session", {
  skip: process.platform !== "darwin",
}, async () => {
  const { execFileSync } = require("node:child_process");
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(),"solisk-jxa-"));
  let n = 0;
  try {
    const run = async (_,args) => {
      const js = args[0] === "-l";
      execFileSync("/usr/bin/osacompile",["-o",path.join(dir,String(n++)+".scpt"),...args]);
      return js ? JSON.stringify({id:"7",bounds:[0,0,800,600],actual:[0,0,400,600]}) : "32, false";
    };
    await get("darwin",{},run,"desktop_layout")({layout:"right"});
    for (const args of [{action:"mute"},{action:"unmute"},{action:"level",percent:36}]) {
      await get("darwin",{},run,"desktop_audio")(args);
    }
    assert.equal(n,7);
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
