-- Retire the Tasks tool: one-off tasks and checklists, with everything saved in them.
-- DESTRUCTIVE: the task and checklist tables are dropped. A verified backup of the
-- production database was confirmed before this was written.

-- Businesses paying for Tasks get their subscription updated (the charge comes off,
-- prorated), the same way turning a tool off does.
insert into outbox (tenant_id, topic, payload)
select tenant_id, 'billing.items_changed', jsonb_build_object('moduleId', 'tasks', 'reason', 'tool_retired')
from tenant_modules
where module_id = 'tasks' and enabled and not comped;

delete from tenant_modules where module_id = 'tasks';
delete from platform_modules where module_id = 'tasks';

-- Tasks permissions disappear from roles and API keys.
update roles set permissions = array(select p from unnest(permissions) p where p not like 'tasks.%')
where permissions && array['tasks.complete', 'tasks.manage'];
update api_keys set permissions = array(select p from unnest(permissions) p where p not like 'tasks.%')
where permissions && array['tasks.complete', 'tasks.manage'];

drop table checklist_completions;
drop table checklist_runs;
drop table checklist_items;
drop table checklists;
drop table tasks;
