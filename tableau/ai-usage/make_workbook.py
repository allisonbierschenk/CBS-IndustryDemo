# Builds the "Apex Consulting - AI Usage & Spend" workbook: one dashboard over the published data source
# "Apex - AI Usage & Spend". Usage: python make_workbook.py out.twb
# Tableau Agent (Dashboard Q&A) rule: worksheets may NOT filter on calcs that use TODAY() or other user functions
# (Agent then fails with "WorkbookRlsBlocked"). Only Tableau relative-date filters are used here; RLS lives on the
# published data source, which is fine.
import html, sys, uuid
sid = lambda: f"<simple-id uuid='{{{str(uuid.uuid4()).upper()}}}' />"
q = lambda s: html.escape(str(s), quote=True)
SERVER = '10ax.online.tableau.com'
SITE = 'cbsconnectors'
OUT = sys.argv[1]
import os
NOCALCFILTERS = False

TOK = dict(name='sqlproxy.apexaiusage', caption='Apex - AI Usage & Spend', url='Apex-AIUsageSpend')

# field -> (datatype, role, type, default-format?)
COLS = {
  'tok': {
    'Date': ('date', 'dimension', 'ordinal'), 'Client Name': ('string', 'dimension', 'nominal'), 'Provider': ('string', 'dimension', 'nominal'),
    'Model': ('string', 'dimension', 'nominal'), 'Application': ('string', 'dimension', 'nominal'), 'Service Line': ('string', 'dimension', 'nominal'),
    'Engagement Type': ('string', 'dimension', 'nominal'), 'Collected Via': ('string', 'dimension', 'nominal'),
    'Total Tokens': ('integer', 'measure', 'quantitative', 'n#,##0'), 'Cost': ('real', 'measure', 'quantitative', 'c"$"#,##0;-"$"#,##0'),
    'AI Budget': ('real', 'measure', 'quantitative', 'c"$"#,##0;-"$"#,##0'), 'Requests': ('integer', 'measure', 'quantitative', 'n#,##0'),
    'Hours Saved': ('real', 'measure', 'quantitative', 'n#,##0'),
  },
}
CALCS = {
  'tok': {
    'Calculation_APXAI_DAYS': ('Months Shift', 'integer', 'measure', 'quantitative', 'DATEDIFF("month", #2026-12-01#, TODAY())', None),
    'Calculation_APXAI_ADJ_DATE': ('Adjusted Date', 'datetime', 'dimension', 'ordinal', 'DATETIME(DATEADD("month", [Calculation_APXAI_DAYS], [Date]))', None),
    'Calculation_APXAI_COST_PER_M': ('Cost per 1M Tokens', 'real', 'measure', 'quantitative', 'SUM([Cost]) / (SUM([Total Tokens]) / 1000000)', 'c"$"#,##0.00'),
    'Calculation_APXAI_VS_BUDGET': ('AI Spend vs Budget', 'real', 'measure', 'quantitative', 'SUM([Cost]) / SUM([AI Budget])', 'p0.0%'),
    'Calculation_APXAI_COST_PER_HR': ('AI Cost per Hour Saved', 'real', 'measure', 'quantitative', 'SUM([Cost]) / SUM([Hours Saved])', 'c"$"#,##0.00'),
  },
}
DS = {'tok': TOK}

def col_decl(kind, f):
    if f in CALCS[kind]:
        cap, dt, role, typ, formula, fmt = CALCS[kind][f]
        fa = f" default-format='{q(fmt)}'" if fmt else ''
        return f"<column caption='{q(cap)}' datatype='{dt}'{fa} name='[{f}]' role='{role}' type='{typ}'><calculation class='tableau' formula='{q(formula)}' /></column>"
    dt, role, typ, *fmt = COLS[kind][f]
    fa = f" default-format='{q(fmt[0])}'" if fmt else ''
    agg = 'Sum' if role == 'measure' else ('Year' if dt == 'date' else 'Count')
    return f"<column aggregation='{agg}' datatype='{dt}'{fa} name='[{f}]' role='{role}' type='{typ}' />"

PALETTES = {}
def datasource_xml(kind):
    d = DS[kind]
    cols = ''.join(col_decl(kind, f) for f in list(COLS[kind]) + list(CALCS[kind]))
    pals = PALETTES.get(kind, {})
    cols += ''.join(f"<column-instance column='[{f}]' derivation='None' name='[none:{f}:nk]' pivot='key' type='nominal' />" for f in pals)
    if pals:
        enc = ''.join(f"<encoding attr='color' field='[none:{f}:nk]' type='palette'>" + ''.join(f"<map to='{c}'><bucket>&quot;{q(v)}&quot;</bucket></map>" for v, c in m.items()) + "</encoding>" for f, m in pals.items())
        cols += f"<style><style-rule element='mark'>{enc}</style-rule></style>"
    return f"""<datasource caption='{q(d['caption'])}' inline='true' name='{d['name']}' version='18.1'>
  <repository-location id='{d['url']}' path='/t/{SITE}/datasources' revision='1.0' site='{SITE}' />
  <connection channel='https' class='sqlproxy' dbname='{d['url']}' directory='dataserver' port='443' server='{SERVER}' username=''>
    <relation name='sqlproxy' table='[sqlproxy]' type='table' />
  </connection>
  <aliases enabled='yes' />
  {cols}
</datasource>"""

DER = {'None': 'none', 'Sum': 'sum', 'Avg': 'avg', 'Max': 'max', 'User': 'usr', 'Month-Trunc': 'tmn', 'Week-Trunc': 'twk', 'Day-Trunc': 'tdy'}
def inst(f, der):
    kind_t = 'nk' if der == 'None' and not f.startswith('Calculation_APXAI_ADJ') else 'qk'
    return f"[{DER[der]}:{f}:{kind_t}]"

class Sheet:
    def __init__(self, name, kind, title, rows, cols, mark, color=None, filters=(), refline=None, sort=None, extra_filters='', label=None, tooltip=None, color_map=None, axis=None, only=None):
        self.__dict__.update(locals())

def sheet_xml(s):
    d = DS[s.kind]['name']
    used = {}  # instance -> (field, der)
    def ref(fd):
        f, der = fd
        i = inst(f, der)
        used[i] = (f, der)
        return f"[{d}].{i}"
    rows = ' / '.join(ref(x) for x in s.rows) if s.rows else ''
    cols = ' / '.join(ref(x) for x in s.cols) if s.cols else ''
    color = ref(s.color) if s.color else None
    label = ref(s.label) if s.label else None
    fl = ''
    slices = ''
    for f in s.filters:
        i = ref((f, 'None'))
        fl += f"<filter class='categorical' column='{i}' context='true'><groupfilter function='level-members' level='{inst(f, 'None')}' user:ui-enumeration='all' user:ui-marker='enumerate' /></filter>"
        slices += f"<column>{i}</column>"
    if s.only:
        f, v = s.only
        i = ref((f, 'None'))
        fl += f"<filter class='categorical' column='{i}'><groupfilter function='member' level='{inst(f, 'None')}' member='&quot;{q(v)}&quot;' user:ui-domain='database' user:ui-enumeration='inclusive' user:ui-marker='enumerate' /></filter>"
    if NOCALCFILTERS:
        s.extra_filters = ''
    if isinstance(s.extra_filters, tuple):
        first, last, fut, per = RD[s.extra_filters[1]]
        i = ref((ADJ, 'None'))
        fl += f"<filter class='relative-date' column='{i}' first-period='{first}' include-future='{fut}' include-null='false' last-period='{last}' period-type-v2='{per}' />"
    else:
        fl += s.extra_filters.replace('DS', d)
    fields = sorted({f for f, _ in used.values()} | set(s.filters))
    deps = ''.join(col_decl(s.kind, f) for f in fields)
    if any(f == ADJ for f in fields):
        deps += col_decl(s.kind, 'Calculation_APXAI_DAYS') + col_decl(s.kind, 'Date')
    deps += ''.join(f"<column-instance column='[{f}]' derivation='{der}' name='{i}' pivot='key' type='{'nominal' if i.endswith(':nk]') else 'quantitative'}' />" for i, (f, der) in sorted(used.items()))
    enc = ''
    if color:
        enc += f"<color column='{color}' />"
    if label:
        enc += f"<text column='{label}' />"
    rl = ''
    if s.refline:
        fd, val, lab = s.refline
        rl = f"<reference-line axis-column='{ref(fd)}' enable-instant-analytics='true' formula='constant' id='refline0' label-type='custom' label='{q(lab)}' scope='per-table' value='{val}' value-column='{ref(fd)}' z-order='1' />"
    sort = ''
    if s.sort:
        dim, meas, direction = s.sort
        sort = f"<computed-sort column='{ref(dim)}' direction='{direction}' using='{ref(meas)}' />"
    style = ''
    if s.axis:
        fd, lo, hi = s.axis
        style = f"<style><style-rule element='axis'><encoding attr='space' class='0' field='{ref(fd)}' field-type='quantitative' max='{hi}' min='{lo}' range-type='fixed' scope='{'cols' if fd in s.cols else 'rows'}' type='space' /></style-rule></style>"
    title = f"<layout-options><title><formatted-text><run fontcolor='#000000' fontsize='13' bold='true'>{q(s.title)}</run></formatted-text></title></layout-options>"
    return f"""<worksheet name='{q(s.name)}'>{title}
  <table>
    <view>
      <datasources><datasource caption='{q(DS[s.kind]['caption'])}' name='{d}' /></datasources>
      <datasource-dependencies datasource='{d}'>{deps}</datasource-dependencies>
      {fl}
      {sort}
      <slices>{slices}</slices>
      <aggregation value='true' />
    </view>
    {style or '<style />'}
    <panes>
      <pane selection-relaxation-option='selection-relaxation-allow'>
        <view><breakdown value='auto' /></view>
        <mark class='{s.mark}' />
        <encodings>{enc}</encodings>
        {rl}
      </pane>
    </panes>
    <rows>{rows}</rows>
    <cols>{cols}</cols>
  </table>
  {sid()}
</worksheet>"""

ADJ = 'Calculation_APXAI_ADJ_DATE'
# Relative-date windows on [Adjusted Date] (first-period, last-period, include-future, period type).
RD = {'FULLMONTHS': ('-23', '-1', 'false', 'month'), 'LASTMONTH': ('-1', '-1', 'false', 'month'), 'LAST6': ('-6', '-1', 'false', 'month')}
WIN = lambda c: ('WINDOW', c)
PROV_COLORS = {'Anthropic': '#D97757', 'OpenAI': '#111614', 'Google': '#4F8A78'}
LINE_COLORS = {'Technology': '#111614', 'Operations': '#4F8A78', 'People & Org': '#B9BE2E', 'Risk & Compliance': '#8C9893'}
TOK_F = ['Engagement Type', 'Provider']
tok_sheets = [
  Sheet('AI Spend by Provider', 'tok', 'AI Token Spend by Provider (monthly)', [('Cost', 'Sum')], [(ADJ, 'Month-Trunc')], 'Area', color=('Provider', 'None'), filters=TOK_F, color_map=PROV_COLORS, extra_filters=WIN('FULLMONTHS')),
  Sheet('AI Spend vs Budget', 'tok', 'AI Spend vs Budget (monthly)', [('Calculation_APXAI_VS_BUDGET', 'User')], [(ADJ, 'Month-Trunc')], 'Bar', filters=TOK_F,
        refline=(('Calculation_APXAI_VS_BUDGET', 'User'), 1, 'Budget'), extra_filters=WIN('FULLMONTHS')),
  Sheet('AI Spend vs Budget by Engagement', 'tok', 'AI Spend vs Budget by Engagement (last month)', [('Engagement Type', 'None')], [('Calculation_APXAI_VS_BUDGET', 'User')], 'Bar', color=('Service Line', 'None'), filters=TOK_F,
        refline=(('Calculation_APXAI_VS_BUDGET', 'User'), 1, 'Budget'), sort=(('Engagement Type', 'None'), ('Calculation_APXAI_VS_BUDGET', 'User'), 'DESC'), color_map=LINE_COLORS, extra_filters=WIN('LASTMONTH')),
  Sheet('AI Spend by Application', 'tok', 'What is driving AI spend: last month by AI application', [('Application', 'None')], [('Cost', 'Sum')], 'Bar', color=('Provider', 'None'), filters=TOK_F,
        sort=(('Application', 'None'), ('Cost', 'Sum'), 'DESC'), color_map=PROV_COLORS, extra_filters=WIN('LASTMONTH')),
  Sheet('Tokens by Model', 'tok', 'Tokens by Model (last month)', [('Model', 'None')], [('Total Tokens', 'Sum')], 'Bar', color=('Provider', 'None'), filters=TOK_F,
        sort=(('Model', 'None'), ('Total Tokens', 'Sum'), 'DESC'), color_map=PROV_COLORS, extra_filters=WIN('LASTMONTH')),
  Sheet('Cost per 1M Tokens', 'tok', 'Cost per 1M Tokens (monthly)', [('Calculation_APXAI_COST_PER_M', 'User')], [(ADJ, 'Month-Trunc')], 'Line', color=('Provider', 'None'), filters=TOK_F, color_map=PROV_COLORS, extra_filters=WIN('FULLMONTHS')),
  Sheet('AI Cost per Hour Saved', 'tok', 'AI Cost per Analyst Hour Saved by Engagement (last 6 months)', [('Engagement Type', 'None')], [('Calculation_APXAI_COST_PER_HR', 'User')], 'Bar', color=('Service Line', 'None'), filters=TOK_F,
        sort=(('Engagement Type', 'None'), ('Calculation_APXAI_COST_PER_HR', 'User'), 'DESC'), color_map=LINE_COLORS, extra_filters=WIN('LAST6')),
]

zid = [100]
def nid():
    zid[0] += 1
    return zid[0]
def zone(name, x, y, w, h):
    return f"<zone h='{h}' id='{nid()}' name='{q(name)}' w='{w}' x='{x}' y='{y}'><zone-style><format attr='border-color' value='#e5e5e5' /><format attr='border-style' value='solid' /><format attr='border-width' value='1' /><format attr='margin' value='4' /><format attr='background-color' value='#ffffff' /></zone-style></zone>"
def dashboard(name, w, h, grid):
    # grid: list of rows, each row: (height_units, [names])   (units of 100000)
    zs = ''
    y = 0
    for rh, names in grid:
        cw = 100000 // len(names)
        for i, n in enumerate(names):
            zs += zone(n, i * cw, y, cw if i < len(names) - 1 else 100000 - i * cw, rh)
        y += rh
    return f"""<dashboard name='{q(name)}'>
  <style />
  <size maxheight='{h}' maxwidth='{w}' minheight='{h}' minwidth='{w}' sizing-mode='fixed' />
  <datasources />
  <zones>
    <zone h='100000' id='{nid()}' type-v2='layout-basic' w='100000' x='0' y='0'>{zs}
      <zone-style><format attr='background-color' value='#f4f4f4' /><format attr='margin' value='8' /></zone-style>
    </zone>
  </zones>
  {sid()}
</dashboard>"""

D1 = 'AI Usage & Spend'
dash1 = dashboard(D1, 1366, 1250, [(26000, ['AI Spend by Provider', 'AI Spend vs Budget']), (26000, ['AI Spend vs Budget by Engagement', 'AI Spend by Application']), (24000, ['Tokens by Model', 'Cost per 1M Tokens']), (24000, ['AI Cost per Hour Saved'])])

sheets = tok_sheets
PALETTES['tok'] = {'Provider': PROV_COLORS, 'Service Line': LINE_COLORS}
windows = ''.join(f"<window class='worksheet' name='{q(s.name)}'><cards><edge name='right'><strip size='160'><card type='color' param='[{DS[s.kind]['name']}].{inst(*s.color)}' /></strip></edge></cards>{sid()}</window>" if s.color else f"<window class='worksheet' name='{q(s.name)}'><cards />{sid()}</window>" for s in sheets)
vps = ''.join(f"<viewpoint name='{q(n)}' />" for n in [s.name for s in sheets])
windows += f"<window class='dashboard' maximized='true' name='{q(D1)}'><viewpoints>{vps}</viewpoints><active id='-1' />{sid()}</window>"

twb = f"""<?xml version='1.0' encoding='utf-8' ?>
<!-- build 20263.26.1201.1541                               -->
<workbook original-version='18.1' source-build='2026.3.0 (20263.26.1009.0417)' source-platform='mac' version='18.1' xmlns:user='http://www.tableausoftware.com/xml/user'>
  <document-format-change-manifest><SheetIdentifierTracking /><SortTagCleanup /><WindowsPersistSimpleIdentifiers /></document-format-change-manifest>
  <preferences />
  <datasources>{datasource_xml('tok')}</datasources>
  <worksheets>{''.join(sheet_xml(s) for s in sheets)}</worksheets>
  <dashboards>{dash1}</dashboards>
  <windows>{windows}</windows>
</workbook>
"""
open(OUT, 'w').write(twb)
print('wrote', OUT, len(twb))
