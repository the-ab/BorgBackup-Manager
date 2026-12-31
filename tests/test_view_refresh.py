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
  const canInit = () => {ctx.renderRepos(); return table.innerHTML.includes("initRepository:14:true")};
  assert.equal(canInit(),false);
  repo.location=change.location;
  assert.equal(canInit(),true);
  repo.validated_at="2026-01-01";
  assert.equal(canInit(),false);
  repo.validated_at=null;
  repo.initialized=true;
  assert.equal(canInit(),false);
  repo.initialized=false;
  ctx.state.currentUser.role="user";
  assert.equal(canInit(),false);
  ctx.state.currentUser.role="admin";
  repo.location_change=change;
  assert.equal(canInit(),false);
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
def test_run_log_selection_applies_to_visible_deletable_rows_only():
    script = Path(__file__).parents[1] / "app/static/app.js"
    subprocess.run(["node", "-e", r"""
const assert = require("node:assert/strict");
const vm = require("node:vm");
const src = require("node:fs").readFileSync(process.argv[1], "utf8");
const part = (start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
const nodes = new Map(), requests = [], refreshes = [];
let inputs = [], accepted = false, finishDeletion;
const node = selector => {
  if (!nodes.has(selector)) nodes.set(selector, {classList:{toggle(){}}});
  return nodes.get(selector);
};
Object.defineProperty(node("#run-list"), "innerHTML", {
  set(html) {
    inputs = [...html.matchAll(/data-run-select="(\d+)"/g)].map(([, runSelect]) => ({dataset:{runSelect}}));
  },
});
const runs = [
  {id:1, job_name:"Media", status:"failed"},
  {id:2, job_name:"Media", status:"failed"},
  {id:3, job_name:"Documents", status:"failed"},
  {id:4, job_name:"Media", status:"running"},
  {id:5, job_name:"Media", status:"success", retention_protected:true},
];
const ctx = {
  state:{currentUser:{role:"admin"}, runs, runFilter:"all", runSearch:"",
         runSelection:new Set(), runDeletePending:false},
  $:node, $$:()=>inputs, currentLanguage:()=>"de", currentLocale:()=>"de-DE",
  esc:String, formatDate:()=>"", formatDuration:()=>"", bbmAction:()=>"",
  DISPLAY_TIME_ZONE:"Europe/Berlin", activeRunStatus:status=>["queued","running"].includes(status),
  syncRunFilterControls(){}, goToRuns(){}, toast(){},
  confirm(message){assert(message.includes("(2)")); return accepted},
  api(path, options) {
    requests.push([path, options.method, JSON.parse(options.body)]);
    return new Promise(resolve => {finishDeletion = resolve});
  },
  refreshAreas:async areas=>refreshes.push([...areas]),
};
vm.createContext(ctx);
vm.runInContext(
  part("function runStatusLabel(", "function repositoryAvailabilityChanged(") +
  part("function setRunFilter(", "function replaceOptions(") +
  part("async function deleteSelectedExecutions(", "async function cleanupRunHistory(") +
  part("$('#runs-filter').onchange", "$('#sync-state').onclick"),
  ctx,
);
(async()=>{
  assert(!ctx.runTable(runs).includes("data-run-select"));
  ctx.renderRuns();
  assert.deepEqual(inputs.map(input=>input.dataset.runSelect),["1","2","3"]);
  inputs[0].checked = true;
  node("#run-list").onchange({target:inputs[0]});
  assert(node("#run-select-visible").indeterminate);
  node("#run-select-visible").onchange({target:{checked:true}});
  assert(node("#run-select-visible").checked);
  node("#runs-search").oninput({target:{value:"Media"}});
  assert.deepEqual([...ctx.state.runSelection],[1,2]);
  ctx.setRunFilter("failed");
  assert.deepEqual([...ctx.state.runSelection],[]);
  ctx.state.runs = runs.filter(run=>run.status==="failed");
  ctx.renderRuns();
  node("#run-select-visible").onchange({target:{checked:true}});
  await node("#delete-selected-runs").onclick();
  assert.deepEqual(requests,[]);
  accepted = true;
  const pending = node("#delete-selected-runs").onclick();
  assert(node("#delete-selected-runs").disabled);
  await node("#delete-selected-runs").onclick();
  assert.deepEqual(requests,[["/runs/delete-selected","POST",{run_ids:[1,2]}]]);
  finishDeletion({deleted_ids:[1,2]});
  await pending;
  assert.deepEqual([...ctx.state.runs].map(run=>run.id),[3]);
  assert.deepEqual(refreshes,[["dashboard","runs","runStorage"]]);
  ctx.state.currentUser.role = "user";
  ctx.renderRuns();
  assert.equal(inputs.length,0);
})().catch(err=>{console.error(err);process.exit(1)});
""", str(script)], check=True, timeout=15)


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


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is required")
def test_navigation_resets_departing_forms_and_not_the_prepared_destination():
    script = Path(__file__).parents[1] / "app/static/app.js"
    subprocess.run(["node", "-e", r"""
const assert = require("node:assert/strict");
const vm = require("node:vm");
const src = require("node:fs").readFileSync(process.argv[1],"utf8");
const resets = [];
const current = {id:"view-hosts"};
const restore = {dataset:{destinationMode:"target"},reset:()=>resets.push("restore"),
  elements:{archive:{replaceChildren:()=>resets.push("archive")},target_host_id:{value:"11"}}};
const ctx = {
  $:s=>({".view.active":current,"#restore-form":restore,"#restore-status":{classList:{add(){}}},
         "#archive-diff-content-only":{}})[s],
  state:{restoreArchiveRequest:{jobId:4},entityEditForm:{}},dirtyViews:new Set(["hosts","restore"]),
  hideToast(){}, resetHostForm:()=>resets.push("host"),resetHostSshActionForm:()=>resets.push("action"),
  closeEntityEditDialog:()=>{ctx.state.entityEditForm=null;resets.push("dialog")},
  resetArchiveExports:()=>resets.push("exports"),closeArchiveBrowser:()=>resets.push("close"),markArchivesStale:()=>resets.push("stale"),
  toggleRestoreDestination(){},renderRestoreTargets(){}
};
vm.createContext(ctx);
vm.runInContext(src.slice(src.indexOf("let viewRevision ="),src.indexOf("function goToView(")),ctx);
ctx.resetDepartingView("hosts");
assert.deepEqual(resets,[]);
ctx.resetDepartingView("hosts",true);
assert.deepEqual(resets,["dialog","host","action"]);
assert(!ctx.dirtyViews.has("hosts"));
current.id="view-archives";
ctx.resetDepartingView("restore");
assert.deepEqual(resets.slice(3),["exports","close","stale"]);
assert(ctx.dirtyViews.has("restore"));
assert.equal(restore.elements.target_host_id.value,"11");
current.id="view-restore";
ctx.resetDepartingView("jobs");
assert.deepEqual(resets.slice(6),["restore","archive"]);
assert.equal(restore.elements.target_host_id.value,"");
assert.equal(ctx.state.restoreArchiveRequest,null);
assert(!ctx.dirtyViews.has("restore"));
""",str(script)],check=True)


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is required")
def test_restore_selection_survives_out_of_order_archive_responses():
    script = Path(__file__).parents[1] / "app/static/app.js"
    subprocess.run(["node", "-e", r"""
const assert = require("node:assert/strict");
const vm = require("node:vm");
const src = require("node:fs").readFileSync(process.argv[1], "utf8");
const part = (start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
const archive = {
  value: "",
  set innerHTML(html) {
    this.options = [...html.matchAll(/<option value="([^"]*)"/g)].map(([,value]) => ({value}));
    this.value = this.options[0]?.value || "";
  }
};
const fields = {archive, job_id:{value:"1"}, target_host_id:{}, target_directory:{},
  allow_legacy_archive:{}, consider_checkpoints:{}, restore_mode:{}, dry_run:{},
  overwrite_existing:{}, paths:{}};
const form = {elements:fields, dataset:{}};
const calls = [], errors = [];
const ctx = {
  state:{}, $:s => s === "#restore-form" ? form : {}, $$:()=>[],
  validView:()=>true, isSystemView:()=>false, syncSystemWorkspaceNavigation(){},
  requestViewRefresh(){}, renderRestoreTargets(){}, toggleRestoreDestination(){},
  location:{hash:"#archives"}, history:{pushState(){}}, window:{matchMedia:()=>({matches:false})},
  esc:String, translateMessage:String, toast:msg=>errors.push(msg),
  api:url=>new Promise((resolve,reject)=>calls.push({url,resolve,reject}))
};
vm.createContext(ctx);
vm.runInContext(part("let viewRevision =", "async function goToRuns(") +
                part("function prepareRestore(", "function formatBytes("), ctx);
const reply = async (call,...names) => {
  call.resolve({archives:names.map(name=>({name}))});
  await new Promise(resolve=>setImmediate(resolve));
};
(async()=>{
  ctx.prepareRestore(2,"older",true,["home","mnt"],true);
  assert.deepEqual(calls.map(c=>c.url),["/jobs/2/archives?all_archives=true&consider_checkpoints=true"]);
  await reply(calls.shift(),"new","older");
  assert.equal(archive.value,"older");
  assert.equal(fields.paths.value,"home\nmnt");

  // A stale response or error must not touch the new selection, even for the same job.
  ctx.prepareRestore(1,"foreign");
  const oldJob = calls.shift();
  ctx.prepareRestore(2,"new");
  const oldSelection = calls.shift();
  ctx.prepareRestore(2,"older",false,["mnt"]);
  await reply(calls.shift(),"new","older");
  await reply(oldJob);
  oldSelection.reject(new Error("stale"));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(errors,[]);
  assert.equal(archive.value,"older");
  assert.equal(fields.paths.value,"mnt");

  // Revisiting while loading must not forget the intended archive.
  ctx.goToView("restore");
  ctx.goToView("restore");
  const late = calls.shift();
  await reply(calls.shift(),"new","older");
  await reply(late,"new");
  assert.equal(archive.value,"older");
  ctx.goToView("restore");
  await reply(calls.shift(),"new");
  assert.equal(archive.value,"");
  assert.equal(archive.options[1].value,"new");
  ctx.goToView("restore");
  await reply(calls.shift(),"new","older");
  assert.equal(archive.value,"older");
  archive.value = "new";
  ctx.goToView("restore");
  await reply(calls.shift(),"older","new");
  assert.equal(archive.value,"new");
  fields.job_id.value = "1";
  ctx.syncRestoreArchives(true);
  await reply(calls.shift(),"first");
  assert.equal(archive.value,"first");
})().catch(err=>{console.error(err); process.exitCode=1;});
""", str(script)], check=True)


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is required")
def test_restore_rate_is_requested_only_by_visible_live_dialog():
    script = Path(__file__).parents[1] / "app/static/app.js"
    subprocess.run(["node", "-e", r"""
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(process.argv[1], 'utf8');
const part = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const dialog = {open:false, dataset:{action:'restore'}};
const box = {classList:{add(){},remove(){}}};
const calls = [];
const state = {actionRuns:new Map([[5,{}],[6,{}]]), currentUser:{}, liveRunId:5,
  liveLogSession:1, liveLogOffset:73, liveLogRequestPending:false};
const ctx = {
  state, document:{hidden:false}, setTimeout(){return 1}, activeRunStatus:()=>true,
  setSyncState(){}, updateActiveRun(){}, renderRunDialog(){}, esc:String,
  $:selector=>selector==='#log-dialog'?dialog:box,
  api:async url=>{calls.push(url);return {status:'running'}},
  currentLocale:()=> 'de-DE', currentLanguage:()=> 'de'
};
vm.createContext(ctx);
vm.runInContext(part('async function pollRun(', 'function syncRunFilterControls(')
 +part('function renderRestoreProgress(', 'function renderRunDialog(')
 +part('function formatBytes(value)', "$$('nav button')"),ctx);
(async()=>{
  await ctx.pollRun(5);
  dialog.open=true;
  await ctx.pollRun(6);
  assert.deepEqual(calls,['/runs/5?include_details=false','/runs/6?include_details=false']);
  ctx.document.hidden=true;
  await ctx.pollRun(5);
  assert.equal(calls.length,2);
  ctx.document.hidden=false;
  await ctx.pollRun(5);
  assert.equal(calls[2],'/runs/5?live=true&log_offset=73&restore_rate=true');
  dialog.dataset.action='backup';
  await ctx.pollRun(5);
  assert.equal(calls[3],'/runs/5?live=true&log_offset=73');
  const progress={phase:'restoring',bytes_per_second:2097152,average_bytes_per_second:4194304,
                  current_bytes_per_second:10485760,eta_seconds:11};
  const render=active=>{ctx.renderRestoreProgress({action:'restore',restore_progress:progress},active);
                       return box.innerHTML};
  assert.match(render(true),/Aktuelle Rate \(10 s\).*10\.0 MiB\/s/);
  assert.match(render(true),/Durchschnittliche Rate.*4\.0 MiB\/s/);
  ctx.currentLanguage=()=> 'en';
  ctx.currentLocale=()=> 'en-GB';
  assert.match(render(true),/approx\. 11 s/);
  assert.match(render(true),/Average rate.*4\.0 MiB\/s/);
  assert.doesNotMatch(render(false),/10\.0 MiB\/s/);
  ctx.document.hidden=true;
  assert.doesNotMatch(render(true),/10\.0 MiB\/s/);
  ctx.document.hidden=false;
  progress.current_bytes_per_second=0;
  assert.match(render(true),/data-restore-rate>0 B\/s/);
  progress.current_bytes_per_second=null;
  assert.match(render(true),/data-restore-rate>–/);
})().catch(err=>{console.error(err);process.exitCode=1});
""", str(script)], check=True, timeout=15)
