"""Exercise the actual refresh controller without a network or browser."""
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is required")
def test_manager_location_prompt_is_explicit_and_separate_from_plain_test():
    script = Path(__file__).parents[1] / "app/static/app.js"
    subprocess.run(["node", "-e", r"""
const assert = require("node:assert/strict");
const vm = require("vm");
const src = require("fs").readFileSync(process.argv[1], "utf8");
const part = (start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
const change = {previous_location:"/repositories/media", location:"ssh://backup@storage/media",
                external_host_fingerprint:"SHA256:fixture"};
const repo = {id:14, name:"Media", enabled:true};
const table = {}, requests = [], dialogs = [], watched = [];
let accept = false;
const ctx = {
  state:{currentUser:{role:"admin"}, repos:[repo], jobs:[]},
  currentLanguage:()=>"de", currentLocale:()=>"de-DE", sortedRepositories:items=>items,
  $:()=>table, esc:String, bbmAction:(...args)=>args.join(":"), formatBytes:String,
  api:async(path,options)=>{requests.push([path,options.body]);return {run_id:42}},
  confirm:prompt=>{dialogs.push(prompt);return accept}, markButtonBusy:()=>()=>{},
  watchRunCompletion:id=>watched.push(id), actionButton(){}, toast(){}, showRun(){},
  clearRepositoryStatus(){}, setRepositoryStatus(){}, setSyncState(){}, refreshAreas(){},
};
vm.createContext(ctx);
vm.runInContext(part("function renderRepos()", "function showRepositoryDiagnostic(")
    +part("async function testRepository(", "async function clearRepositoryCache("),ctx);
const visible = () => {ctx.renderRepos(); return table.innerHTML.includes("testRepository:14:true")};
(async()=>{
  assert.equal(visible(),false);
  repo.location_change=change;
  ctx.state.currentUser.role="user";
  assert.equal(visible(),false);
  await ctx.testRepository(14,true);
  assert.equal(dialogs.length,0);
  ctx.state.currentUser.role="admin";
  assert.equal(visible(),true);
  await ctx.testRepository(14,true);
  assert.equal(requests.length,0);
  for (const value of Object.values(change)) assert(dialogs[0].includes(value));
  await ctx.testRepository(14);
  assert.equal(dialogs.length,1);
  accept=true;
  await ctx.testRepository(14,true);
  assert.deepEqual(requests,[["/repositories/14/test",undefined],
                             ["/repositories/14/confirm-location",JSON.stringify(change)]]);
  assert.deepEqual(watched,[42,42]);
  repo.enabled=false;
  assert.equal(visible(),false);
})().catch(err=>{console.error(err);process.exit(1)});
""", str(script)], check=True)


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is required")
def test_view_polling_visibility_retry_and_expiry():
    script = Path(__file__).parents[1] / "app/static/app.js"
    subprocess.run(["node", "-e", r"""
const assert = require("node:assert/strict");
const vm = require("vm");
const src = require("fs").readFileSync(process.argv[1], "utf8");
const part = (start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
let calls = [], timers = new Map(), seq = 0, errors = new Map(), handlers = {}, view = "dashboard";
const ctx = {
  state: {currentUser: {role:"admin"}, settings:{auto_refresh_seconds:15}, system:{app_version:"1.4.5"},
          runFilter:"all", actionRuns:new Map()},
  AbortController, document:{hidden:false, addEventListener:(name, fn)=>handlers[name]=fn},
  setTimeout:(fn, delay)=>{timers.set(++seq,delay);return seq}, clearTimeout:id=>timers.delete(id),
  currentLanguage:()=>"de", hashView:()=>view,
  api:async path=>{calls.push(path); if(errors.has(path)) throw {status:errors.get(path)};return [path]},
  setSyncState(){}, toast:msg=>{throw Error(msg)}, renderDashboard(){}, setActiveRuns(){},
  applyUserPermissions(){}, scheduleManagerBackupTaskPoll(){}, scheduleSystemHealthPoll(){},
  scheduleHeaderNetworkPoll(){}, renderSettings(){throw Error("overwrote form")}, applyPreferences(){},
  renderSystem(){},
};
vm.createContext(ctx);
vm.runInContext(part("const viewResources =", "async function loadRunsOnly(")
    +part("function scheduleRefresh()", "async function removeEntity("),ctx);
(async()=>{
  await ctx.loadAll(true);
  assert.deepEqual(calls.sort(),["/dashboard","/hosts","/runs?status=active&limit=100"]);
  assert.deepEqual([...timers.values()],[15000]);
  const old=ctx.state.hosts;
  errors.set("/hosts",503); ctx.state.dashboard=null;
  await ctx.loadAll(true);
  assert.equal(ctx.state.hosts,old);
  assert.equal(ctx.state.dashboard[0],"/dashboard");
  assert.deepEqual([...timers.values()],[3000]);
  await ctx.loadAll(true);
  assert.deepEqual([...timers.values()],[6000]);
  errors.clear(); await ctx.loadAll(true);
  assert.deepEqual([...timers.values()],[15000]);
  calls=[]; ctx.document.hidden=true; handlers.visibilitychange();
  await ctx.loadAll(true);
  assert.equal(timers.size,0); assert.equal(calls.length,0);
  ctx.document.hidden=false; handlers.visibilitychange();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.length,3);
  assert(!ctx.refreshRequests("settings",false,false).some(([,path])=>path==="/runs/storage"));
  view="settings"; handlers.input({target:{closest:()=>true}});
  await ctx.loadAll(true);
  view="dashboard"; errors.set("/dashboard",401);
  await ctx.loadAll(true);
  assert.equal(timers.size,0);
})().catch(err=>{console.error(err);process.exit(1)});
""", str(script)], check=True, timeout=15)
