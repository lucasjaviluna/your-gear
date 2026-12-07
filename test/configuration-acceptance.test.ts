import assert from 'node:assert/strict';
import {test} from 'node:test';
import {configurationSchema} from '../src/configuration/catalog.ts';
import {sections,settingsFields,canEdit,createSettingsEditor,settingsArgs} from '../src/tui/settings-center.ts';
import {runtimeKeys,runtimeSchema} from '../src/configuration/runtime-settings.ts';

// Every catalog entry must have a TUI surface or a named intentional exception.
// A future entry cannot silently escape coverage by being added only to schema.
test('configuration acceptance inventory covers every catalog entry and runtime env',()=>{
  const entries=configurationSchema().entries;
  const fields=sections.flatMap((_,i)=>settingsFields(i));
  for(const entry of entries){
    assert.ok(fields.some(f=>f.id===entry.id),'No Settings surface: '+entry.id);
    const field=fields.find(f=>f.id===entry.id)!;
    if(['runtime','runtime-pair','model','provider','role-provider','auth','auth-provider','credential','component','portable'].includes(entry.editor)){
      assert.ok(canEdit(field),'No editor: '+entry.id);
      assert.ok(createSettingsEditor(field),'No form: '+entry.id);
    }else if(entry.editor==='connector'&&entry.kind==='boolean')assert.ok(canEdit(field));
    else assert.ok(['external','planned','invocation','connector'].includes(entry.editor),'Unclassified exception: '+entry.id);
  }
  for(const key of runtimeKeys){
    const entry=entries.find(e=>e.id==='runtime.'+key)!;
    assert.equal(entry.env,runtimeSchema[key].env);
    assert.ok(canEdit(fields.find(f=>f.id===entry.id)!));
  }
  for(const e of entries.filter(e=>e.scope==='user/project'&&e.group==='models')){
    const project=fields.find(f=>f.id===e.id&&f.targetScope==='project');
    assert.ok(project,'Missing project scope: '+e.id);
    assert.equal(settingsArgs(project,'--inherit')[1],'project');
  }
  assert.ok(!fields.some(f=>f.targetScope==='project'&&f.group!=='models'));
  const portable=fields.find(f=>f.id==='preferences.portable')!;
  assert.deepEqual(createSettingsEditor(portable)?.choices,['omit','export','preview','import']);
  assert.deepEqual(settingsArgs(portable,'preview'),['config','portable','preview']);
  assert.throws(()=>settingsArgs(portable,'--inherit'));
});
