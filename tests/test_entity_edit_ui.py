"""Exercise browser form named properties, close behavior and stale SSH scans."""
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is required")
def test_close_edit_and_fingerprint_lifecycle():
    javascript = Path(__file__).parents[1] / "app/static/app.js"
    subprocess.run(["node", "-e", r"""
const assert = require("node:assert/strict");
const vm = require("node:vm");
const src = require("node:fs").readFileSync(process.argv[1],"utf8");
const part = (start,end) => src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
const classes = {add(){},remove(){}};
const nodes = {};
const $ = key => nodes[key] ??= {classList:classes};
const state = {};
const events = [];
const ctx = {state,$,requestAnimationFrame:()=>{},document:{body:{classList:classes}},
  resetHostForm:()=>events.push('host'),resetRepositoryForm:()=>events.push('repo'),
  resetJobForm:()=>events.push('job'),markButtonBusy:()=>()=>{},esc:s=>s,toast:()=>{}};
vm.createContext(ctx);
vm.runInContext(part("let hostScanRevision =", "function acceptPendingHostKey(")
  +part("function entityEditResetActiveForm(", "function openEntityEditDialog(")
  +part("$('#scan-host-key').onclick", "$('#accept-host-key').onclick"),ctx);
for (const kind of ["host","repo","job"]) {
  const form = $('#'+kind+'-form');
  // The hidden input name="id" masks the element ID in real browsers.
  form.id = {value:"12"};
  state.entityEditForm = form;
  state.entityEditPlaceholder = {parentNode:{replaceChild(node){assert.equal(node,form)}}};
  ctx.closeEntityEditDialog();
  assert.equal(state.entityEditForm,null);
  assert.equal(events.at(-1),kind);
}
const host = $('#host-form');
host.dataset = {};
host.elements = {address:{value:'192.0.2.1'},port:{value:'22'},host_key:{value:'saved'}};
let finish;
ctx.api = () => new Promise(resolve=>{finish=resolve});
(async () => {
  const scan = () => $('#scan-host-key').onclick({currentTarget:$('#scan-host-key')});
  const first = scan();
  assert.equal(host.elements.host_key.value,'');
  ctx.clearPendingHostKey();
  finish({host_key:'old',fingerprint:'stale'});
  await first;
  assert.equal(host.dataset.pendingHostKey,'');
  const second = scan();
  finish({host_key:'new',fingerprint:'current'});
  await second;
  assert.equal(host.dataset.pendingHostKey,'new');
  assert.equal(host.elements.host_key.value,'');
})().catch(err=>{ console.error(err); process.exitCode=1; });
""", str(javascript)], check=True)
