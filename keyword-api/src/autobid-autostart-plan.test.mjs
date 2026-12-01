import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutostartPlan,validAutostartPlan,autostartTaskSpec,quoteWindowsArgument} from './autobid-autostart-plan.mjs';
const values={ownerSid:'S-1-5-21-1-2-3-1001',repositoryRoot:'C:\\한글 repo',settingsDirectory:'C:\\private settings',powershellExecutable:'C:\\tools\\pwsh.exe',nodeExecutable:'C:\\tools\\node.exe',files:[{path:'C:\\한글 repo\\main.cjs',sha256:'a'.repeat(64)}]};
test('autostart task is current-user logon only, disabled and least privilege with no credentials',()=>{
 const plan=createAutostartPlan(values),spec=autostartTaskSpec(plan);assert.equal(validAutostartPlan(plan),true);assert.match(spec.taskXml,/<LogonType>InteractiveToken<\/LogonType>/);assert.match(spec.taskXml,/<RunLevel>LeastPrivilege<\/RunLevel>/);assert.match(spec.taskXml,/<Enabled>false<\/Enabled>/);assert.match(spec.taskXml,/<LogonTrigger>/);assert.doesNotMatch(spec.taskXml,/BootTrigger|Password|SYSTEM|HighestAvailable|RestartOnFailure/);assert.match(spec.argumentsText,/-WindowStyle Hidden -File "C:\\한글 repo\\scripts\\run-admin-autostart-windows.ps1"/);
 assert.equal(spec.taskName,autostartTaskSpec(createAutostartPlan({...values,files:[{...values.files[0],sha256:'b'.repeat(64)}]})).taskName);
});
test('exact manifest integrity changes on file, executable, settings or user changes',()=>{
 const plan=createAutostartPlan(values);for(const mutate of [p=>p.files[0].sha256='b'.repeat(64),p=>p.nodeExecutable='C:\\other\\node.exe',p=>p.ownerSid='S-1-5-21-1-2-3-2001',p=>p.settingsDirectory='C:\\else']){const copy=structuredClone(plan);mutate(copy);assert.equal(validAutostartPlan(copy),false);assert.throws(()=>autostartTaskSpec(copy));}
 assert.equal(validAutostartPlan({...plan,apiKey:'SECRET'}),false);
});
test('unsafe identities, paths, executables and secret files are rejected',()=>{
 for(const extra of [{ownerSid:'S-1-5-18'},{ownerSid:'kitsnode'},{repositoryRoot:'relative'},{powershellExecutable:'C:\\tools\\cmd.exe'},{nodeExecutable:'C:\\tools\\powershell.exe'},{settingsDirectory:'C:\\x\ny'},{files:[{path:'C:\\private\\server-secrets.clixml',sha256:'a'.repeat(64)}]},{files:[values.files[0],values.files[0]]}])assert.throws(()=>createAutostartPlan({...values,...extra}),/invalid_autostart_plan/);
});
test('Windows argument quoting preserves Unicode spaces and trailing backslashes without shell interpolation',()=>{
 assert.equal(quoteWindowsArgument('C:\\한글 folder\\'),'"C:\\한글 folder\\\\"');assert.equal(quoteWindowsArgument('x"y'),'"x\\"y"');
});
