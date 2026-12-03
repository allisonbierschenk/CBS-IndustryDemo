# Builds the Merkle workbook (two dashboards) over the two published data sources.
import html, sys, uuid
sid = lambda: f"<simple-id uuid='{{{str(uuid.uuid4()).upper()}}}' />"
q = lambda s: html.escape(str(s), quote=True)
SERVER = '10ax.online.tableau.com'
SITE = 'cbsconnectors'
OUT = sys.argv[1]
import os
NOCALCFILTERS = os.environ.get('NOCALCFILTERS') == '1'

INFRA = dict(name='sqlproxy.apxmsinfra', caption='Apex Managed Services - Infrastructure Operations', url='ApexManagedServices-InfrastructureOperations')
TOK = dict(name='sqlproxy.apxmstokens', caption='Apex Managed Services - AI Token Usage', url='ApexManagedServices-AITokenUsage')

# field -> (datatype, role, type, default-format?)
COLS = {
  'infra': {
    'Date': ('date', 'dimension', 'ordinal'), 'Record Type': ('string', 'dimension', 'nominal'), 'Client Name': ('string', 'dimension', 'nominal'),
    'Service Tower': ('string', 'dimension', 'nominal'), 'Service': ('string', 'dimension', 'nominal'), 'Location': ('string', 'dimension', 'nominal'),
    'Service Status': ('string', 'dimension', 'nominal'),
    'Availability': ('real', 'measure', 'quantitative', 'p0.000%'), 'Availability Target': ('real', 'measure', 'quantitative', 'p0.00%'),
    'Capacity Utilization': ('real', 'measure', 'quantitative', 'p0.0%'), 'Forecast Utilization': ('real', 'measure', 'quantitative', 'p0.0%'),
    'Capacity Threshold': ('real', 'measure', 'quantitative', 'p0.0%'), 'Virtual Servers Provisioned': ('integer', 'measure', 'quantitative'),
    'Virtual Servers Required': ('integer', 'measure', 'quantitative'), 'MIPS Consumed': ('integer', 'measure', 'quantitative', 'n#,##0'),
    'MIPS Capacity': ('integer', 'measure', 'quantitative', 'n#,##0'), 'Batch On-Time Rate': ('real', 'measure', 'quantitative', 'p0.00%'),
    'Spend': ('real', 'measure', 'quantitative', 'c"$"#,##0;-"$"#,##0'), 'Budget': ('real', 'measure', 'quantitative', 'c"$"#,##0;-"$"#,##0'),
    'Service Health': ('real', 'measure', 'quantitative', 'n#,##0.0'), 'Incidents': ('integer', 'measure', 'quantitative'),
    'Benchmark Percentile': ('real', 'measure', 'quantitative', 'p0.0%'),
  },
  'tok': {
    'Date': ('date', 'dimension', 'ordinal'), 'Client Name': ('string', 'dimension', 'nominal'), 'Provider': ('string', 'dimension', 'nominal'),
    'Model': ('string', 'dimension', 'nominal'), 'Application': ('string', 'dimension', 'nominal'), 'Business Unit': ('string', 'dimension', 'nominal'),
    'Collected Via': ('string', 'dimension', 'nominal'),
    'Total Tokens': ('integer', 'measure', 'quantitative', 'n#,##0'), 'Cost': ('real', 'measure', 'quantitative', 'c"$"#,##0;-"$"#,##0'),
    'AI Budget': ('real', 'measure', 'quantitative', 'c"$"#,##0;-"$"#,##0'), 'Requests': ('integer', 'measure', 'quantitative', 'n#,##0'),
  },
}
CALCS = {
  'infra': {
    'Calculation_APXMS_WIN_F': ('Window: last 12 months + forecast', 'boolean', 'dimension', 'nominal', "[Calculation_APXMS_ADJ_DATE] >= DATEADD('month', -12, DATETRUNC('month', TODAY()))", None),
    'Calculation_APXMS_WIN_A': ('Window: last 12 months', 'boolean', 'dimension', 'nominal', "[Calculation_APXMS_ADJ_DATE] >= DATEADD('month', -12, DATETRUNC('month', TODAY())) AND [Calculation_APXMS_ADJ_DATE] < TODAY()", None),
    'Calculation_APXMS_YTD': ('Window: year to date', 'boolean', 'dimension', 'nominal', "YEAR([Calculation_APXMS_ADJ_DATE]) = YEAR(TODAY()) AND [Calculation_APXMS_ADJ_DATE] < TODAY()", None),
    'Calculation_APXMS_LAST30': ('Window: last 30 days', 'boolean', 'dimension', 'nominal', "[Calculation_APXMS_ADJ_DATE] >= DATEADD('day', -30, TODAY()) AND [Calculation_APXMS_ADJ_DATE] < TODAY()", None),
    'Calculation_APXMS_FULLMONTHS': ('Window: complete months', 'boolean', 'dimension', 'nominal', "[Calculation_APXMS_ADJ_DATE] < DATETRUNC('month', TODAY())", None),
    'Calculation_APXMS_LASTMONTH': ('Window: last full month', 'boolean', 'dimension', 'nominal', "DATETRUNC('month', [Calculation_APXMS_ADJ_DATE]) = DATEADD('month', -1, DATETRUNC('month', TODAY()))", None),
    'Calculation_APXMS_DAYS': ('Months Shift', 'integer', 'measure', 'quantitative', 'DATEDIFF("month", #2026-12-01#, TODAY())', None),
    'Calculation_APXMS_ADJ_DATE': ('Adjusted Date', 'date', 'dimension', 'ordinal', 'DATEADD("month", [Calculation_APXMS_DAYS], [Date])', None),
    'Calculation_APXMS_IS_HCC': ('Is Hybrid Cloud Compute', 'boolean', 'dimension', 'nominal', '[Service] = "Hybrid Cloud Compute"', None),
    'Calculation_APXMS_SPEND_VS_BUDGET': ('Spend vs Budget', 'real', 'measure', 'quantitative', 'IF SUM([Budget]) > 0 AND SUM([Spend]) > 0 THEN SUM([Spend]) / SUM(IF [Record Type] = "Actual" THEN [Budget] END) END', 'p0.0%'),
    'Calculation_APXMS_MIPS_UTIL': ('Mainframe MIPS Utilization', 'real', 'measure', 'quantitative', 'SUM([MIPS Consumed]) / SUM(IF NOT ISNULL([MIPS Consumed]) THEN [MIPS Capacity] END)', 'p0.0%'),
    'Calculation_APXMS_SERVER_GAP': ('Additional Virtual Servers Needed', 'integer', 'measure', 'quantitative', 'MAX([Virtual Servers Required]) - MAX([Virtual Servers Provisioned])', 'n#,##0'),
    'Calculation_APXMS_UTIL_ALL': ('Utilization (Actual + Forecast)', 'real', 'measure', 'quantitative', 'IFNULL([Capacity Utilization], [Forecast Utilization])', 'p0.0%'),
    'Calculation_APXMS_HCC_UTIL': ('Hybrid Cloud Compute Utilization (Actual + Forecast)', 'real', 'measure', 'quantitative', 'IF [Service] = "Hybrid Cloud Compute" THEN IFNULL([Capacity Utilization], [Forecast Utilization]) END', 'p0.0%'),
  },
  'tok': {
    'Calculation_APXMS_WIN_F': ('Window: last 12 months + forecast', 'boolean', 'dimension', 'nominal', "[Calculation_APXMS_ADJ_DATE] >= DATEADD('month', -12, DATETRUNC('month', TODAY()))", None),
    'Calculation_APXMS_WIN_A': ('Window: last 12 months', 'boolean', 'dimension', 'nominal', "[Calculation_APXMS_ADJ_DATE] >= DATEADD('month', -12, DATETRUNC('month', TODAY())) AND [Calculation_APXMS_ADJ_DATE] < TODAY()", None),
    'Calculation_APXMS_YTD': ('Window: year to date', 'boolean', 'dimension', 'nominal', "YEAR([Calculation_APXMS_ADJ_DATE]) = YEAR(TODAY()) AND [Calculation_APXMS_ADJ_DATE] < TODAY()", None),
    'Calculation_APXMS_LAST30': ('Window: last 30 days', 'boolean', 'dimension', 'nominal', "[Calculation_APXMS_ADJ_DATE] >= DATEADD('day', -30, TODAY()) AND [Calculation_APXMS_ADJ_DATE] < TODAY()", None),
    'Calculation_APXMS_FULLMONTHS': ('Window: complete months', 'boolean', 'dimension', 'nominal', "[Calculation_APXMS_ADJ_DATE] < DATETRUNC('month', TODAY())", None),
    'Calculation_APXMS_LASTMONTH': ('Window: last full month', 'boolean', 'dimension', 'nominal', "DATETRUNC('month', [Calculation_APXMS_ADJ_DATE]) = DATEADD('month', -1, DATETRUNC('month', TODAY()))", None),
    'Calculation_APXMS_DAYS': ('Months Shift', 'integer', 'measure', 'quantitative', 'DATEDIFF("month", #2026-12-01#, TODAY())', None),
    'Calculation_APXMS_ADJ_DATE': ('Adjusted Date', 'date', 'dimension', 'ordinal', 'DATEADD("month", [Calculation_APXMS_DAYS], [Date])', None),
    'Calculation_APXMS_COST_PER_M': ('Cost per 1M Tokens', 'real', 'measure', 'quantitative', 'SUM([Cost]) / (SUM([Total Tokens]) / 1000000)', 'c"$"#,##0.00'),
    'Calculation_APXMS_AI_VS_BUDGET': ('AI Spend vs Budget', 'real', 'measure', 'quantitative', 'SUM([Cost]) / SUM([AI Budget])', 'p0.0%'),
  },
}
DS = {'infra': INFRA, 'tok': TOK}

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
    kind_t = 'nk' if der == 'None' and not f.startswith('Calculation_APXMS_ADJ') else 'qk'
    return f"[{DER[der]}:{f}:{kind_t}]"

class Sheet:
    def __init__(self, name, kind, title, rows, cols, mark, color=None, filters=(), refline=None, sort=None, extra_filters='', label=None, tooltip=None, color_map=None, axis=None, only=None, hcc=False):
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
        s.hcc = False
        s.extra_filters = ''
    if s.hcc:
        i = ref(('Calculation_APXMS_IS_HCC', 'None'))
        fl += f"<filter class='categorical' column='{i}'><groupfilter function='member' level='{inst('Calculation_APXMS_IS_HCC', 'None')}' member='true' user:ui-domain='database' user:ui-enumeration='inclusive' user:ui-marker='enumerate' /></filter>"
    if isinstance(s.extra_filters, tuple):
        first, last, fut, per = RD[s.extra_filters[1]]
        i = ref((ADJ, 'None'))
        fl += f"<filter class='relative-date' column='{i}' first-period='{first}' include-future='{fut}' include-null='false' last-period='{last}' period-type-v2='{per}' />"
    else:
        fl += s.extra_filters.replace('DS', d)
    fields = sorted({f for f, _ in used.values()} | set(s.filters))
    deps = ''.join(col_decl(s.kind, f) for f in fields)
    if any(f.startswith('Calculation_APXMS_WIN') or f in ('Calculation_APXMS_YTD','Calculation_APXMS_LAST30','Calculation_APXMS_LASTMONTH','Calculation_APXMS_FULLMONTHS') for f in fields) and 'Calculation_APXMS_ADJ_DATE' not in fields:
        deps += col_decl(s.kind, 'Calculation_APXMS_ADJ_DATE')
    if any(f == 'Calculation_APXMS_ADJ_DATE' or f.startswith('Calculation_APXMS_WIN') or f in ('Calculation_APXMS_YTD','Calculation_APXMS_LAST30','Calculation_APXMS_LASTMONTH','Calculation_APXMS_FULLMONTHS') for f in fields):
        deps += col_decl(s.kind, 'Calculation_APXMS_DAYS') + col_decl(s.kind, 'Date')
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
    title = f"<layout-options><title><formatted-text><run fontcolor='#0A1E50' fontsize='13' bold='true'>{q(s.title)}</run></formatted-text></title></layout-options>"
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
        {'' if s.color else "<style><style-rule element='mark'><format attr='mark-color' value='#0A1E50' /></style-rule></style>"}
      </pane>
    </panes>
    <rows>{rows}</rows>
    <cols>{cols}</cols>
  </table>
  {sid()}
</worksheet>"""

ADJ = 'Calculation_APXMS_ADJ_DATE'
RD = {'Calculation_APXMS_WIN_F': ('-12', '2', 'true', 'month'), 'Calculation_APXMS_WIN_A': ('-12', '-1', 'false', 'month'), 'Calculation_APXMS_YTD': ('0', '0', 'false', 'year'), 'Calculation_APXMS_LAST30': ('-1', '-1', 'false', 'month'), 'Calculation_APXMS_LASTMONTH': ('-1', '-1', 'false', 'month'), 'Calculation_APXMS_FULLMONTHS': ('-24', '-1', 'false', 'month')}
WIN = lambda c: ('WINDOW', c)
REC_COLORS = {"Actual": "#0A1E50", "Forecast": "#F23A1D"}
PROV_COLORS = {"Anthropic": "#FF644C", "OpenAI": "#0A1E50", "Google": "#7C93C8"}
TOWER_COLORS = {"Cloud & Infrastructure": "#0A1E50", "Mainframe": "#3E5A9A", "Network & Security": "#9AA3B5", "Applications & AI": "#FF644C"}
INFRA_F = ['Service Tower', 'Service']
TOK_F = ['Provider', 'Business Unit']
# Hide the forecast tail on actual-only charts and keep the last 13 months on trends.
last13 = lambda kind: f"<filter class='relative-date' column='[DS].[none:{ADJ}:qk]' first-period='-12' include-future='{ 'true' if kind == 'f' else 'false'}' include-null='false' last-period='{2 if kind == 'f' else 0}' period-type='month' />"

infra_sheets = [
  Sheet('Service Availability', 'infra', 'Service Availability vs 99.95% SLA', [('Service', 'None')], [('Availability', 'Avg')], 'Bar', color=('Service Tower', 'None'), filters=INFRA_F,
        axis=(('Availability', 'Avg'), 0.999, 1), refline=(('Availability', 'Avg'), 0.9995, 'SLA 99.95%'), sort=(('Service', 'None'), ('Availability', 'Avg'), 'DESC'), color_map=TOWER_COLORS),
  Sheet('Capacity Utilization & Holiday Forecast', 'infra', 'Hybrid Cloud Compute: Utilization & Holiday Forecast', only=None, hcc=False, rows=[('Calculation_APXMS_HCC_UTIL', 'Max')], cols=[(ADJ, 'Week-Trunc')], mark='Line',
        color=('Record Type', 'None'), filters=INFRA_F, refline=(('Calculation_APXMS_HCC_UTIL', 'Max'), 0.75, 'Headroom target 75%'), extra_filters=WIN('Calculation_APXMS_WIN_F'), color_map=REC_COLORS),
  Sheet('Virtual Server Capacity Plan', 'infra', 'Virtual Servers Needed at Peak vs 40 Provisioned (Hybrid Cloud Compute)', only=None, hcc=False, rows=[('Virtual Servers Required', 'Max')], cols=[(ADJ, 'Week-Trunc')], mark='Line',
        color=('Record Type', 'None'), filters=INFRA_F, refline=(('Virtual Servers Required', 'Max'), 40, 'Provisioned: 40'), extra_filters=WIN('Calculation_APXMS_WIN_F'), color_map=REC_COLORS),
  Sheet('Mainframe MIPS Consumption', 'infra', 'Mainframe Processing: MIPS Consumed', [('MIPS Consumed', 'Avg')], [(ADJ, 'Month-Trunc')], 'Area', filters=INFRA_F,
        refline=(('MIPS Consumed', 'Avg'), 5200, 'Installed capacity 5,200 MIPS'), extra_filters=WIN('Calculation_APXMS_WIN_A'), color=('Service Tower', 'None')),
  Sheet('Spend vs Budget by Service Tower', 'infra', 'Infrastructure Spend vs Budget (YTD)', [('Service Tower', 'None')], [('Calculation_APXMS_SPEND_VS_BUDGET', 'User')], 'Bar',
        color=('Service Tower', 'None'), filters=INFRA_F, refline=(('Calculation_APXMS_SPEND_VS_BUDGET', 'User'), 1, 'Budget'), color_map=TOWER_COLORS,
        extra_filters=WIN('Calculation_APXMS_YTD')),
  Sheet('Service Performance', 'infra', 'Service Performance', [('Service', 'None')], [('Availability', 'Avg'), ('Capacity Utilization', 'Avg'), ('Calculation_APXMS_SPEND_VS_BUDGET', 'User'), ('Service Health', 'Avg')], 'Bar',
        filters=INFRA_F, color=('Service Tower', 'None'), color_map=TOWER_COLORS, axis=(('Availability', 'Avg'), 0.999, 1),
        extra_filters=WIN('Calculation_APXMS_LAST30')),
  Sheet('Peer Infrastructure Benchmarks', 'infra', 'Peer Infrastructure Benchmarks (percentile)', [('Service Tower', 'None')], [('Benchmark Percentile', 'Avg')], 'Bar',
        color=('Service Tower', 'None'), filters=INFRA_F, refline=(('Benchmark Percentile', 'Avg'), 0.75, 'Target: 75th'), color_map=TOWER_COLORS),
]
tok_sheets = [
  Sheet('AI Spend by Provider', 'tok', 'AI Token Spend by Provider (monthly)', [('Cost', 'Sum')], [(ADJ, 'Month-Trunc')], 'Area', color=('Provider', 'None'), filters=TOK_F, color_map=PROV_COLORS, extra_filters=WIN('Calculation_APXMS_FULLMONTHS')),
  Sheet('AI Spend vs Budget', 'tok', 'AI Spend vs Budget (monthly)', [('Calculation_APXMS_AI_VS_BUDGET', 'User')], [(ADJ, 'Month-Trunc')], 'Bar', filters=TOK_F,
        refline=(('Calculation_APXMS_AI_VS_BUDGET', 'User'), 1, 'Budget'), extra_filters=WIN('Calculation_APXMS_FULLMONTHS')),
  Sheet('AI Spend by Application', 'tok', 'What is driving AI spend: last month by application', [('Application', 'None')], [('Cost', 'Sum')], 'Bar', color=('Provider', 'None'), filters=TOK_F,
        sort=(('Application', 'None'), ('Cost', 'Sum'), 'DESC'), color_map=PROV_COLORS,
        extra_filters=WIN('Calculation_APXMS_LASTMONTH')),
  Sheet('Tokens by Model', 'tok', 'Tokens by Model (last month)', [('Model', 'None')], [('Total Tokens', 'Sum')], 'Bar', color=('Provider', 'None'), filters=TOK_F,
        sort=(('Model', 'None'), ('Total Tokens', 'Sum'), 'DESC'), color_map=PROV_COLORS,
        extra_filters=WIN('Calculation_APXMS_LASTMONTH')),
  Sheet('Cost per 1M Tokens by Provider', 'tok', 'Cost per 1M Tokens by Provider', [('Provider', 'None')], [('Calculation_APXMS_COST_PER_M', 'User')], 'Bar', color=('Provider', 'None'), filters=TOK_F, color_map=PROV_COLORS),
  Sheet('AI Spend by Business Unit', 'tok', 'AI Spend by Business Unit (monthly)', [('Cost', 'Sum')], [(ADJ, 'Month-Trunc')], 'Line', color=('Business Unit', 'None'), filters=TOK_F, extra_filters=WIN('Calculation_APXMS_FULLMONTHS')),
]

zid = [100]
def nid():
    zid[0] += 1
    return zid[0]
def zone(name, x, y, w, h):
    return f"<zone h='{h}' id='{nid()}' name='{q(name)}' w='{w}' x='{x}' y='{y}'><zone-style><format attr='border-color' value='#e1e5ee' /><format attr='border-style' value='solid' /><format attr='border-width' value='1' /><format attr='margin' value='4' /><format attr='background-color' value='#ffffff' /></zone-style></zone>"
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
      <zone-style><format attr='background-color' value='#f7f8fb' /><format attr='margin' value='8' /></zone-style>
    </zone>
  </zones>
  {sid()}
</dashboard>"""

D1 = 'Infrastructure Overview'
D2 = 'AI Token Usage & Spend'
dash1 = dashboard(D1, 1366, 1200, [(33000, ['Capacity Utilization & Holiday Forecast', 'Virtual Server Capacity Plan']), (22000, ['Service Availability', 'Mainframe MIPS Consumption', 'Spend vs Budget by Service Tower']), (25000, ['Service Performance']), (20000, ['Peer Infrastructure Benchmarks'])])
dash2 = dashboard(D2, 1366, 1100, [(34000, ['AI Spend by Provider', 'AI Spend vs Budget']), (33000, ['AI Spend by Application', 'Tokens by Model']), (33000, ['AI Spend by Business Unit', 'Cost per 1M Tokens by Provider'])])

sheets = infra_sheets + tok_sheets
PALETTES['infra'] = {'Service Tower': TOWER_COLORS, 'Record Type': REC_COLORS}
PALETTES['tok'] = {'Provider': PROV_COLORS, "Business Unit": {"Customer Experience": "#FF644C", "Engineering": "#0A1E50", "Finance": "#9AA3B5", "Marketing": "#3E5A9A", "IT Operations": "#F2A08F"}}
windows = ''.join(f"<window class='worksheet' name='{q(s.name)}'><cards><edge name='right'><strip size='160'><card type='color' param='[{DS[s.kind]['name']}].{inst(*s.color)}' /></strip></edge></cards>{sid()}</window>" if s.color else f"<window class='worksheet' name='{q(s.name)}'><cards />{sid()}</window>" for s in sheets)
for dn, names in [(D1, [s.name for s in infra_sheets]), (D2, [s.name for s in tok_sheets])]:
    vps = ''.join(f"<viewpoint name='{q(n)}' />" for n in names)
    windows += f"<window class='dashboard' maximized='true' name='{q(dn)}'><viewpoints>{vps}</viewpoints><active id='-1' />{sid()}</window>"

twb = f"""<?xml version='1.0' encoding='utf-8' ?>
<!-- build 20263.26.1201.1541                               -->
<workbook original-version='18.1' source-build='2026.3.0 (20263.26.1009.0417)' source-platform='mac' version='18.1' xmlns:user='http://www.tableausoftware.com/xml/user'>
  <document-format-change-manifest><SheetIdentifierTracking /><SortTagCleanup /><WindowsPersistSimpleIdentifiers /></document-format-change-manifest>
  <preferences />
  <datasources>{datasource_xml('infra')}{datasource_xml('tok')}</datasources>
  <worksheets>{''.join(sheet_xml(s) for s in sheets)}</worksheets>
  <dashboards>{dash1}{dash2}</dashboards>
  <windows>{windows}</windows>
</workbook>
"""
open(OUT, 'w').write(twb)
print('wrote', OUT, len(twb))
