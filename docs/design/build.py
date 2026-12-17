"""Build the self-contained swimming design guide."""
from pathlib import Path
import html
import json
import re
import subprocess

import markdown

root = Path(__file__).resolve().parent
tables = json.loads((root / 'schema.json').read_text())
groups = {
    'Access': 'users profiles account_roles admin_setup management_scopes program_roles roles password_recovery_grants supervisor_designations',
    'Teams': 'team_centres team_invites team_members teams staff staff_identity_link_holds staff_identity_links staff_regular_lists staff_roles',
    'Locations': 'centres centre_pools families family_centres programs',
    'Schedule': 'sessions session_instructors classes shifts meetings duties coverage_events coverage_meetings coverage_requests schematics',
    'Rosters': 'enrolments enrolment_aliases custom_roster_groups custom_roster_members custom_roster_group_classes roster_class_level_edits roster_enrolment_level_edits request_assignments print_baselines print_updates',
    'Teaching': 'curriculum_skills curriculum_versions lesson_plans report_card_count_sets report_card_counts report_card_form_maps report_card_forms',
    'Reports': 'session_notes report_submissions report_template_drafts report_template_versions report_templates',
    'Results': 'result_rosters result_aliases result_conflicts result_courses result_curriculum result_datasets result_enrollments result_grants result_history result_operations result_records',
    'Exchange': 'workspace_keys handoffs handoff_classes handoff_content handoff_events handoff_keys',
    'Operations': 'app_meta audit_events clock_freeze clock_offset expected_fn_grants matrix_manifest schema_migrations identity_import_runs',
}
lookup = {name: group for group, names in groups.items() for name in names.split()}
assert len(lookup) == len(tables)
for table in tables:
    table['group'] = lookup[table['name'].split('.')[1]]
    table['keys'] = table['keys'] or []
edges = [(t['name'], k) for t in tables for k in t['keys'] if k['target']]
assert all(k['target'] in {t['name'] for t in tables} for _, k in edges)


def diagram(group):
    # Domain diagrams include one-hop neighbors. Show the referenced side
    # once even when multiple distinct constraints lead to the same row.
    full = group == 'All'
    core = {t['name'] for t in tables if full or t['group'] == group}
    links = [(a, k) for a, k in edges if a in core or k['target'] in core]
    visible = core | {a for a, _ in links} | {k['target'] for _, k in links}
    lines = ['digraph db {', 'graph [rankdir=LR, bgcolor="transparent", nodesep=.28, ranksep=.8, pad=.2];',
             'node [shape=plain, fontname="Arial", fontsize=12];',
             'edge [color="#77959f", arrowsize=.65, fontname="Arial", fontsize=9, fontcolor="#445b67"];']
    for t in tables:
        name = t['name']
        if name not in visible:
            continue
        color = '#184258' if name in core else '#607782'
        rows = [f'<TR><TD BGCOLOR="{color}" ALIGN="LEFT"><FONT COLOR="white"><B>{name}</B></FONT></TD></TR>']
        for col, typ, required in t['columns']:
            tags = '/'.join(label for kind, label in [('p','PK'),('f','FK'),('u','UQ')]
                            if any(k['kind'] == kind and col in k['cols'] for k in t['keys']))
            if (full or name not in core) and not tags:
                continue
            tags = tags or ' '
            text = html.escape(col + (' ' if required else '? ') + typ)
            rows.append(f'<TR><TD ALIGN="LEFT"><FONT COLOR="#08766e">{tags}</FONT> {text}</TD></TR>')
        label = '<TABLE BORDER="1" COLOR="#b6cdd2" CELLBORDER="0" CELLSPACING="0" CELLPADDING="5" BGCOLOR="white">'+''.join(rows)+'</TABLE>'
        lines.append(f'"{name}" [URL="#table/{name}", tooltip="{name}", label=<{label}>];')
    for a, k in links:
        label = '' if full else ', '.join(k['cols'])
        marker = 'tee' if k['single'] else 'crow'
        lines.append(f'"{a}" -> "{k["target"]}" [dir=both, arrowtail="{marker}", label="{label}", tooltip="{k["sql"]}"];')
    svg = subprocess.check_output(['dot','-Tsvg'], input='\n'.join(lines+['}']), text=True)
    return re.sub(r'<!--.*?-->', '', svg[svg.index('<svg'):], flags=re.S)


if __name__ == '__main__':
    graphs = {g: diagram(g) for g in [*groups, 'All']}
    # The exported diagram is also readable on its own, without the HTML file.
    standalone = graphs['All'].replace('xlink:href="#table/', 'xlink:href="index.html#table/')
    (root/'schema.svg').write_text(standalone)
    pages = {}
    for file in sorted((root/'features').glob('*.md')):
        text = file.read_text()
        title, body = text.split('\n', 1)
        assert title.startswith('# ') and '## ' in body
        pages[file.stem] = [title[2:], markdown.markdown(body, extensions=['tables','fenced_code','sane_lists'])]
    data = json.dumps(dict(tables=tables, graphs=graphs, pages=pages), ensure_ascii=False).replace('</', '<\\/')
    page = (root/'site.html.in').read_text().replace('/*CSS*/', (root/'site.css').read_text())
    page = page.replace('/*JS*/', (root/'site.js').read_text()).replace('/*DATA*/', data)
    (root/'index.html').write_text(page)
    print(len(pages), 'chapters,', len(tables), 'tables,', len(edges), 'foreign keys')
