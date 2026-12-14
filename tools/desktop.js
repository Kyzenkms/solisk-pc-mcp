"use strict";

const os = require("node:os");
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const execute = require("node:util").promisify(execFile);

// Never run a caller-supplied program or script. Native helpers receive only
// bounded numbers, enumerated actions and IDs returned by the local session.
async function native(program, args) {
  try {
    const { stdout } = await execute("/usr/bin/" + program, args, {
      timeout: 5000, maxBuffer: 16384, env: { ...process.env, LC_ALL: "C" },
    });
    return stdout.trim();
  } catch (err) {
    if (err.code === "ENOENT") throw new Error("Missing /usr/bin/" + program);
    throw new Error(program + " failed. Check the active desktop, OS permissions and device availability.");
  }
}

// AppKit uses bottom-left coordinates; Accessibility uses top-left.
const macWindow = `ObjC.import("AppKit");
function run(args) {
  const screen = $.NSScreen.screens.objectAtIndex(0);
  const f = screen.visibleFrame;
  const app = Application("System Events").applicationProcesses.whose({frontmost:true})[0];
  const w = app.windows[0];
  const id = String(app.unixId());
  if (args.length) {
    if (args[0] !== id) throw Error("Focus changed");
    w.size = [Number(args[3]),Number(args[4])];
    w.position = [Number(args[1]),Number(args[2])];
  }
  return JSON.stringify({id, bounds:[f.origin.x,screen.frame.size.height-f.origin.y-f.size.height,f.size.width,f.size.height],
    actual:w.position().concat(w.size())});
}`;

function frame([x,y,width,height], layout) {
  if (![x,y,width,height].every(Number.isFinite) || width < 2 || height < 2) throw Error("Invalid display bounds");
  const w = Math.floor(width * (layout === "fill" ? 1 : layout === "center" ? 0.75 : 0.5));
  const h = Math.floor(height * (layout === "center" ? 0.75 : 1));
  const offset = layout === "right" ? width-w : layout === "center" ? (width-w)/2 : 0;
  return [x+offset,y+(height-h)/2,w,h].map(Math.floor);
}

function desktopTools(platform = process.platform, env = process.env, run = native) {
  const mac = platform === "darwin";
  if (!mac && platform !== "linux") return [];
  const wayland = env.XDG_SESSION_TYPE === "wayland" || !!env.WAYLAND_DISPLAY;
  const session = mac ? "macOS" : wayland ? "Wayland" : env.DISPLAY ? "X11" : "headless";
  const tool = (name, description, properties, required, handler) => ({
    name, description, inputSchema: { type:"object", properties, required, additionalProperties:false }, handler,
  });
  const jxa = (...args) => run("osascript", ["-l","JavaScript","-e",macWindow,...args]);
  const x = (...args) => run("xdotool",args);
  async function geometry(id) {
    const values = Object.fromEntries((await x("getwindowgeometry","--shell",id)).split("\n").map(line => line.split("=")));
    const result = ["X","Y","WIDTH","HEIGHT"].map(key => Number(values[key]));
    if (!result.every(Number.isFinite)) throw Error("Cannot read window geometry");
    return result;
  }
  async function audio() {
    if (mac) {
      const [level, muted] = (await run("osascript",["-e","get {output volume, output muted} of (get volume settings)"])).split(/,\s*/);
      if (!/^\d+$/.test(level) || !/^(true|false)$/.test(muted)) throw Error("No adjustable audio output");
      return { percent:Number(level), muted:muted === "true" };
    }
    const out = await run("wpctl",["get-volume","@DEFAULT_AUDIO_SINK@"]);
    const match = /Volume:\s*(\d+(?:\.\d+)?)/.exec(out);
    if (!match) throw Error("Cannot read PipeWire volume");
    return { percent:Math.round(Number(match[1])*100), muted:out.includes("[MUTED]") };
  }
  const layouts = ["left","right","center","fill"];
  return [
    tool("desktop_status","Check desktop session, installed helpers, free memory and home volume space. No window titles.",{},[],async () => {
      const disk = await fs.promises.statfs(os.homedir());
      return { platform, session, freeMemoryBytes:os.freemem(), freeDiskBytes:disk.bavail*disk.bsize,
        helpers:Object.fromEntries((mac ? ["osascript"] : ["xdotool","wpctl"]).map(p => [p, fs.existsSync("/usr/bin/"+p)])),
        layoutBackend:mac ? "Accessibility" : session === "X11" ? "xdotool" : null };
    }),
    tool("desktop_audio_status","Read default output volume and mute state.",{},[],audio),
    tool("desktop_audio","Change default output volume or mute state. Returns measured state.",{
      action:{type:"string",enum:["level","mute","unmute"]}, percent:{type:"integer",minimum:0,maximum:100},
    },["action"],async ({action,percent}) => {
      if (!["level","mute","unmute"].includes(action) || (action === "level" ?
          !Number.isInteger(percent) || percent < 0 || percent > 100 : percent !== undefined)) throw Error("Supply percent (0–100) only for level");
      if (mac) await run("osascript",["-e",action === "level" ? "set volume output volume "+percent :
        action === "mute" ? "set volume with output muted" : "set volume without output muted"]);
      else await run("wpctl",action === "level" ? ["set-volume","@DEFAULT_AUDIO_SINK@",percent+"%"] :
        ["set-mute","@DEFAULT_AUDIO_SINK@",action === "mute" ? "1" : "0"]);
      return audio();
    }),
    tool("desktop_layout","Preview or apply a layout to the front window on macOS or X11. Coordinates are [x,y,width,height]. Preview by default. Rechecks focus on apply.",{
      layout:{type:"string",enum:layouts}, apply:{type:"boolean"},
    },["layout"],async ({layout,apply=false}) => {
      if (!layouts.includes(layout) || typeof apply !== "boolean") throw Error("Invalid layout request");
      if (!mac && session !== "X11") throw Error("Window layout requires an X11 session or macOS. Wayland and headless sessions are unsupported.");
      let id,bounds,actual;
      if (mac) ({id,bounds,actual} = JSON.parse(await jxa()));
      else {
        id = await x("getactivewindow");
        if (!/^[1-9]\d*$/.test(id)) throw Error("No active window");
        bounds = [0,0,...(await x("getdisplaygeometry")).split(/\s+/).map(Number)];
        actual = await geometry(id);
      }
      const target = frame(bounds,layout);
      if (!apply) return { applied:false, before:actual, target };
      let after;
      if (mac) after = JSON.parse(await jxa(id,...target.map(String))).actual;
      else {
        if (await x("getactivewindow") !== id) throw Error("Focus changed. Preview again.");
        const [a,b,w,h] = target.map(String);
        await x("windowsize",id,w,h,"windowmove",id,a,b);
        await new Promise(resolve => setTimeout(resolve,180));
        after = await geometry(id);
      }
      return { applied:true, before:actual, target, after, exact:target.every((v,i)=>v===after[i]) };
    }),
  ];
}
module.exports = { desktopTools, frame };
