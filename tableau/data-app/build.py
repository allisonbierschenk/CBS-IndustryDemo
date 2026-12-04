# Builds the AI Usage & Spend data app (one Tableau viz extension per demo) from app.js + styles.css.
# Needs the scaffolded workspace at BASE (scaffold-data-app + apply_plan.py) and the Tableau plugin scripts at SKILL.
# Usage: python3 build.py [merkle|apexms|kyndryl|cbs ...]  -> /tmp/dataapp/out/<key>/<key>.twbx

import json, os, shutil, subprocess, sys
SKILL = '/Users/abierschenk/.claude/plugins/cache/salesforce-native-ai-stack/tableau/1.2.0/skills/tableau-data-app-authoring/scripts'
BASE = '/tmp/dataapp/unzipped/AI Usage and Spend App'
FONT = "'Montserrat', 'Plus Jakarta Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
GREEN = dict(page='#f7f9f8', surface='#ffffff', ink='#111614', muted='#5e6a66', line='#e2e9e6', accent='#1f7a4d', bad='#c0392b', good='#1f7a4d', hover='#eef3f1', **{'bad-bg': '#fbe4e1', 'good-bg': '#e3f1ea'})
BRANDS = {
  'merkle': dict(name='Merkle - AI Usage & Spend App', caption='Apex Managed Services - AI Token Usage', repo='ApexManagedServices-AITokenUsage', date='Adjusted Date', group='Business Unit', kicker='Merkle · AI token tracking',
                 theme=dict(page='#f7f8fb', surface='#ffffff', ink='#0A1E50', muted='#5b6478', line='#e1e5ee', accent='#F23A1D', bad='#d0341b', good='#1f7a4d', hover='#f1f3f8', **{'bad-bg': '#ffe6e1', 'good-bg': '#e3f1ea'}),
                 providers={'Anthropic': '#FF644C', 'OpenAI': '#0A1E50', 'Google': '#7C93C8'}),
  'apexms': dict(name='Apex Managed Services - AI Usage & Spend App', caption='Apex Managed Services - AI Token Usage', repo='ApexManagedServices-AITokenUsage', date='Adjusted Date', group='Business Unit', kicker='Apex Managed Services · AI token tracking',
                 theme=GREEN, providers={'Anthropic': '#D97757', 'OpenAI': '#111614', 'Google': '#4F8A78'}),
  'kyndryl': dict(name='Kyndryl - AI Usage & Spend App', caption='Kyndryl - AI Token Usage', repo='Kyndryl-AITokenUsage', date='Adjusted Date', group='Business Unit', kicker='Kyndryl · AI token tracking',
                  theme=dict(page='#fafafa', surface='#ffffff', ink='#000000', muted='#5c5c5c', line='#e6e6e6', accent='#ff462d', bad='#d63a24', good='#1f7a4d', hover='#f2f2f2', **{'bad-bg': '#ffe8e4', 'good-bg': '#e3f1ea'}),
                  providers={'Anthropic': '#ff462d', 'OpenAI': '#000000', 'Google': '#9e9e9e'}),
  'cbs': dict(name='Apex Consulting - AI Usage & Spend App', caption='Apex - AI Usage & Spend', repo='Apex-AIUsageSpend', date='Adjusted Date', group='Engagement Type', kicker='Apex Consulting · AI token tracking',
              theme=GREEN, providers={'Anthropic': '#D97757', 'OpenAI': '#111614', 'Google': '#4F8A78'}),
}
for key in (sys.argv[1:] or BRANDS):
    b = BRANDS[key]
    ws = f'/tmp/dataapp/out/{key}/AI Usage and Spend App'
    shutil.rmtree(f'/tmp/dataapp/out/{key}', ignore_errors=True)
    shutil.copytree(BASE, ws)
    pkg = os.path.join(ws, 'Packages/com.tableau.mcp.ai-usage-and-spend-app/content/src')
    theme = dict(b['theme'], font=FONT)
    cfg = dict(caption=b['caption'], date=b['date'], kicker=b['kicker'], theme=theme, providers=b['providers'],
               filters=[{'field': 'Provider', 'label': 'Provider'}, {'field': b['group'], 'label': b['group']}])
    js = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'app.js')).read().replace('/*CFG*/{}/*END*/', json.dumps(cfg))
    open(os.path.join(pkg, 'app.js'), 'w').write(js)
    shutil.copy(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'styles.css'), os.path.join(pkg, 'styles.css'))
    S, D, R, I = 'string', 'dimension', 'real', 'integer'
    fields = [('Date', 'date', D), ('Adjusted Date', 'datetime', D), ('Provider', S, D), ('Model', S, D), ('Application', S, D), (b['group'], S, D), ('Collected Via', S, D),
              ('Cost', R, 'measure'), ('AI Budget', R, 'measure'), ('Total Tokens', I, 'measure'), ('Requests', I, 'measure')]
    desc = dict(caption=b['caption'], repositoryId=b['repo'], site='cbsconnectors', server='10ax.online.tableau.com', channel='https', port=443,
                fields=[dict(name=n, datatype=t, role=r) for n, t, r in fields])
    open(f'/tmp/dataapp/out/{key}/descriptor.json', 'w').write(json.dumps(desc))
    open(os.path.join(ws, 'Resources/.agents/spec.md'), 'w').write(f"# {b['name']}\n\nThe AI Usage & Spend page of the {b['kicker'].split(' ·')[0]} client portal as one data app: headline (spend vs budget for the last complete month), clickable Provider / {b['group']} filters, KPIs, monthly spend vs budget by provider, latest MuleSoft daily snapshot, what's driving the change by application, spend by model, provider comparison, spend by {b['group'].lower()}, cost per 1M tokens. Every chart is also a filter (click a bar/row).\n\nData: published data source '{b['caption']}' queried live with queryAsync as the viewer, so row-level security applies. Months use '{b['date']}' (the same shifted month the Pulse metrics and the portal use); the current partial month is excluded.\n\nBuilt by /tmp/dataapp/build.py from one shared app.js; only the CFG block (data source, theme, provider colors) differs per demo.\n")
    subprocess.run(['python3', f'{SKILL}/wire_datasource.py', os.path.join(ws, 'AI Usage and Spend App.twb'), f'/tmp/dataapp/out/{key}/descriptor.json'], check=True)
    # Wrap the app's worksheet in a full-size dashboard: Tableau Agent (Analytics Assistant) is only
    # available on dashboards (isAnalyticsAssistantAvailableAsync() is false on a lone worksheet).
    twb = os.path.join(ws, 'AI Usage and Spend App.twb')
    x = open(twb).read()
    SHEET, DASH, W, H = 'AI Usage and Spend App', 'AI Usage and Spend', 1366, 1150
    dash = (f"<dashboards><dashboard name='{DASH}'><style /><size maxheight='{H}' maxwidth='{W}' minheight='{H}' minwidth='{W}' sizing-mode='fixed' />"
            f"<zones><zone h='100000' id='1' type-v2='layout-basic' w='100000' x='0' y='0'>"
            f"<zone h='100000' id='2' name='{SHEET}' w='100000' x='0' y='0' show-title='false' />"
            f"<zone-style><format attr='margin' value='0' /></zone-style></zone></zones>"
            f"<simple-id uuid='{{6B1E2A30-4C5D-4E6F-8A9B-0C1D2E3F4A5B}}' /></dashboard></dashboards>")
    assert x.count('</worksheets>') == 1 and '<dashboards' not in x
    x = x.replace('</worksheets>', '</worksheets>' + dash, 1)
    x = x.replace(f"<window class='worksheet' maximized='true' name='{SHEET}'>", f"<window class='worksheet' hidden='true' name='{SHEET}'>", 1)
    x = x.replace('</windows>', f"<window class='dashboard' maximized='true' name='{DASH}'><viewpoints><viewpoint name='{SHEET}' /></viewpoints><active id='-1' /><simple-id uuid='{{7C2F3B41-5D6E-4F70-9BAC-1D2E3F4A5B6C}}' /></window></windows>", 1)
    open(twb, 'w').write(x)
    subprocess.run(['python3', f'{SKILL}/package_twbx.py', ws, f'/tmp/dataapp/out/{key}/{key}.twbx'], check=True)
