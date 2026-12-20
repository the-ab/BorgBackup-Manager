from pathlib import Path
import subprocess


def test_repository_ids_and_device_access_groups():
    js = Path("app/static/app.js").read_text()
    helpers = js[js.index("function entityId("):js.index("function dashboardJobTable(")]
    helpers += js[js.index("function hostRepositoryAccess("):js.index("function renderHosts(")]
    subprocess.run(["node", "-"], input=helpers + """
const assert = require("node:assert/strict");
let language = 'de';
const currentLanguage = () => language;
const esc = s => s.replaceAll('<', '&lt;');
const repos = new Map([[23, {id:23, managed:false}], [3, {id:3, managed:true}], [2, {id:2, managed:false}]]);
const job = id => ({host_id:7, repository_id:id, repository_access_ready:false});
const jobs = [job(23), job(23), job(2), {...job(3),host_id:8}];
const access = () => hostRepositoryAccess(7, jobs, repos);
assert.equal(hostRepositoryAccess(1, jobs, repos), 'keine Zuordnung');
assert.equal(access(), '<div>Extern · <code>#2</code>, <code>#23</code></div>');
jobs.push(job(3));
assert.match(access(), /Verwaltet.*#3.*unvollständig.*Extern.*#23/);
language='en';
jobs.at(-1).repository_access_ready=true;
assert.match(access(), /Managed.*#3.*configured.*External.*#23/);
assert.equal(entityId(41), '<small><code>#41</code></small>');
assert.equal(entityId(null), '');
assert.equal(jobRepositoryOptions([{id:23,name:'<archive'}]), '<option value="23">#23 – &lt;archive</option>');
""", text=True, check=True)
    assert js.count("${entityId(job.repository_id)}") == 3
    assert js.count("${entityId(job.id)}") == 3
