# Builds the ALPA Retirement Contributions data app (a Tableau viz extension) from app.js + styles.css.
# Needs the scaffolded workspace at BASE (scaffold-data-app) and the Tableau plugin scripts at SKILL.
# Usage: python3 tableau/alpa/data-app/build.py  -> /tmp/dataapp/out/alpa-retirement/alpa-retirement.twbx
import json, os, shutil, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = '/Users/abierschenk/.claude/plugins/cache/salesforce-native-ai-stack/tableau/1.2.0/skills/tableau-data-app-authoring/scripts'
BASE = '/tmp/dataapp/unzipped/AI Usage and Spend App'
OUT = '/tmp/dataapp/out/alpa-retirement'
FONT = "'Montserrat', 'Plus Jakarta Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
CAPTION, REPO = 'ALPA - Retirement Contributions', 'ALPA-RetirementContributions'
theme = dict(page='#f6f8fa', surface='#ffffff', ink='#05273E', muted='#56687a', line='#dfe6ec', accent='#007BC2', bad='#c0392b', good='#1f7a4d', hover='#f1f5f8', font=FONT, **{'bad-bg': '#fbe4e1', 'good-bg': '#e3f1ea'})
# Categorical slots 1-4 of the validated default palette (scripts/validate_palette.js: all checks pass, contrast WARN
# relieved by the legend + the by-type table). Fixed order = the order the types appear everywhere.
types = {'Employer DC Contribution': '#257de0', 'Profit Sharing': '#f47230', 'Retiree Health Account': '#00b894', 'Long-Term Disability': '#f2a600'}
cfg = dict(caption=CAPTION, date='Adjusted Date', kicker='ALPA · Crestline Air MEC · retirement contributions', theme=theme, types=types, dcRate=0.16,
           filters=[{'field': 'Fleet', 'label': 'Fleet'}, {'field': 'Base', 'label': 'Base'}])

shutil.rmtree(OUT, ignore_errors=True)
ws = os.path.join(OUT, 'AI Usage and Spend App')
shutil.copytree(BASE, ws)
pkg = os.path.join(ws, 'Packages/com.tableau.mcp.ai-usage-and-spend-app/content/src')
open(os.path.join(pkg, 'app.js'), 'w').write(open(os.path.join(HERE, 'app.js')).read().replace('/*CFG*/{}/*END*/', json.dumps(cfg)))
shutil.copy(os.path.join(HERE, 'styles.css'), os.path.join(pkg, 'styles.css'))
S, D, R, I = 'string', 'dimension', 'real', 'integer'
fields = [('Date', 'date', D), ('Adjusted Date', 'datetime', D), ('Fleet', S, D), ('Seat', S, D), ('Fleet & Seat', S, D), ('Base', S, D), ('Contribution Type', S, D), ('Collected Via', S, D),
          ('Contributions Paid', R, 'measure'), ('Contributions Due', R, 'measure'), ('Eligible Earnings', R, 'measure'), ('Premium Pay', R, 'measure'), ('Base Pay', R, 'measure'), ('Pilots Covered', I, 'measure')]
desc = dict(caption=CAPTION, repositoryId=REPO, site='cbsconnectors', server='10ax.online.tableau.com', channel='https', port=443,
            fields=[dict(name=n, datatype=t, role=r) for n, t, r in fields])
open(os.path.join(OUT, 'descriptor.json'), 'w').write(json.dumps(desc))
open(os.path.join(ws, 'Resources/.agents/spec.md'), 'w').write(
    "# ALPA - Retirement Contributions App\n\nOne page for the Crestline Air MEC Retirement & Insurance Committee: headline (contributions paid vs what the contract requires, last complete month), Fleet / Base filters, KPIs (paid, shortfall, employer DC rate vs 16%, required), monthly paid by contribution type vs the required line, by-type table, what's driving the shortfall by fleet & seat, shortfall by base (click to filter).\n\n"
    f"Data: published data source '{CAPTION}' queried live with queryAsync as the viewer, so row-level security applies. Months use 'Adjusted Date' (the same shifted month the Pulse metrics use); the current partial month is excluded.\n")
twb = os.path.join(ws, 'AI Usage and Spend App.twb')
subprocess.run(['python3', f'{SKILL}/wire_datasource.py', twb, os.path.join(OUT, 'descriptor.json')], check=True)
# Wrap the app's worksheet in a dashboard: Tableau Agent is only available on dashboards.
x = open(twb).read()
SHEET, DASH, W, H = 'AI Usage and Spend App', 'Retirement Contributions App', 1366, 1150
dash = (f"<dashboards><dashboard name='{DASH}'><style /><size maxheight='{H}' maxwidth='{W}' minheight='{H}' minwidth='{W}' sizing-mode='fixed' />"
        f"<zones><zone h='100000' id='1' type-v2='layout-basic' w='100000' x='0' y='0'>"
        f"<zone h='100000' id='2' name='{SHEET}' w='100000' x='0' y='0' show-title='false' />"
        f"<zone-style><format attr='margin' value='0' /></zone-style></zone></zones>"
        f"<simple-id uuid='{{8D3A4C52-6E7F-4081-AB2C-3E4F5A6B7C8D}}' /></dashboard></dashboards>")
assert x.count('</worksheets>') == 1 and '<dashboards' not in x
x = x.replace('</worksheets>', '</worksheets>' + dash, 1)
x = x.replace(f"<window class='worksheet' maximized='true' name='{SHEET}'>", f"<window class='worksheet' hidden='true' name='{SHEET}'>", 1)
x = x.replace('</windows>', f"<window class='dashboard' maximized='true' name='{DASH}'><viewpoints><viewpoint name='{SHEET}' /></viewpoints><active id='-1' /><simple-id uuid='{{9E4B5D63-7F80-4192-BC3D-4F5A6B7C8D9E}}' /></window></windows>", 1)
open(twb, 'w').write(x)
subprocess.run(['python3', f'{SKILL}/package_twbx.py', ws, os.path.join(OUT, 'alpa-retirement.twbx')], check=True)
print(os.path.join(OUT, 'alpa-retirement.twbx'))
