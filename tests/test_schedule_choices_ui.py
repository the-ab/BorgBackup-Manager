"""Run the schedule checklist logic from the shipped Web UI with Node."""
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is required")
def test_schedule_checkboxes_preserve_selection_and_submit_only_active_targets():
    static = Path(__file__).parents[1] / "app/static"
    html = (static / "index.html").read_text(encoding="utf-8")
    assert 'id="schedule-host-options"' in html
    assert 'id="schedule-job-options"' in html
    assert 'select multiple="" name="target_' not in html
    subprocess.run(["node", "-e", r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const src = fs.readFileSync(process.argv[1], "utf8");
const part = (start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
function checklist() {
  const count = {};
  return {
    count, boxes: [], scrollTop: 0,
    set innerHTML(html) {
      this.markup = html;
      this.boxes = [...html.matchAll(/<input type="checkbox" name="([^"]+)" value="(\d+)"/g)]
        .map(([,name,value]) => ({name,value,checked:false}));
    },
    closest: () => ({querySelector: () => count}), contains: () => false,
    querySelectorAll(selector) {
      return selector === "input" ? this.boxes : this.boxes.filter(box => box.checked);
    },
  };
}
const hosts = checklist(), jobs = checklist();
const form = {elements: {target_mode: {value:"hosts"}, target_repository_id: {value:"9"}},
  querySelector: id => ({"#schedule-host-options":hosts,"#schedule-job-options":jobs})[id]};
const ctx = {document: {activeElement:null}, $:form.querySelector, esc:v=>v.replaceAll("<","&lt;"),
  state: {hosts:[{id:2,name:"<lab>",address:"192.0.2.1"},{id:7,name:"Beta"}],
          jobs:[{id:8,name:"Docs",host_id:7,repository_id:9}], repos:[{id:9,name:"Vault"}]}};
vm.createContext(ctx);
vm.runInContext(part("function scheduleChoiceIds(", "function toggleScheduleTarget(")
                +part("function jobTargetLabel(", "function fillSelects("),ctx);
const payload = () => JSON.parse(JSON.stringify(ctx.scheduleTargets(form)));
ctx.fillScheduleChoices({target_host_ids:[7],target_job_ids:[]});
assert.equal(hosts.count.textContent, "1 ausgewählt");
assert.match(hosts.markup,/&lt;lab>/);
assert.match(jobs.markup,/Vault · Beta/);
assert.equal(hosts.boxes[1].checked,true);
hosts.boxes[0].checked=true;
ctx.updateScheduleCount(hosts);
assert.equal(hosts.count.textContent,"2 ausgewählt");
ctx.state.hosts.reverse();
ctx.fillScheduleChoices();
assert.deepEqual(payload().target_host_ids,[7,2]);
jobs.boxes[0].checked=true;
assert.deepEqual(payload().target_job_ids,[]);
form.elements.target_mode.value="jobs";
assert.deepEqual(payload(),{target_mode:"jobs",target_host_ids:[],target_job_ids:[8],target_repository_id:null});
form.elements.target_mode.value="repository";
assert.deepEqual(payload(),{target_mode:"repository",target_host_ids:[],target_job_ids:[],target_repository_id:9});
ctx.fillScheduleChoices({target_host_ids:[], target_job_ids:[]});
assert.equal(jobs.count.textContent, "0 ausgewählt");
form.elements.target_mode.value="jobs";
assert.throws(payload,/Backup-Job/);
form.elements.target_mode.value="hosts";
assert.throws(payload,/Gerät/);
ctx.state.hosts=[];
ctx.fillScheduleChoices();
assert.match(hosts.markup,/Noch keine Geräte/);
""", str(static / "app.js")], check=True)
