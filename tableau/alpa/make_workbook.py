# Builds the ALPA workbook (three dashboards) over the three ALPA published data sources. Same engine as
# ../managed-services/make_workbook.py (workbook XML written directly, published over REST with publish_workbook.cjs).
# Tableau Agent rule from that build: no worksheet filters on calcs that use TODAY(); date windows are relative-date
# filters on [Adjusted Date] instead.
import html, sys, uuid, os
sid = lambda: f"<simple-id uuid='{{{str(uuid.uuid4()).upper()}}}' />"
q = lambda s: html.escape(str(s), quote=True)
SERVER = '10ax.online.tableau.com'
SITE = 'cbsconnectors'
OUT = sys.argv[1]
NOCALCFILTERS = False

OPS = dict(name='sqlproxy.alpaops', caption='ALPA - Pilot Contract Operations', url='ALPA-PilotContractOperations')
CON = dict(name='sqlproxy.alpacontrib', caption='ALPA - Retirement Contributions', url='ALPA-RetirementContributions')
ROS = dict(name='sqlproxy.alparoster', caption='ALPA - Pilot Roster & Seniority', url='ALPA-PilotRosterSeniority')
D = lambda: ('string', 'dimension', 'nominal')
PCT1 = 'p0.0%'; PCT2 = 'p0.00%'; USD = 'c"$"#,##0;-"$"#,##0'; N0 = 'n#,##0'
COLS = {
  'ops': {
    'Date': ('date', 'dimension', 'ordinal'), 'Record Type': D(), 'Pilot Group': D(), 'Contract Area': D(), 'Provision': D(), 'Base': D(), 'Contract Status': D(),
    'Contract Compliance Rate': ('real', 'measure', 'quantitative', 'p0.000%'), 'Compliance Standard': ('real', 'measure', 'quantitative', PCT2),
    'Staffing Utilization': ('real', 'measure', 'quantitative', PCT1), 'Forecast Staffing Utilization': ('real', 'measure', 'quantitative', PCT1),
    'Fatigue Threshold': ('real', 'measure', 'quantitative', PCT1), 'Reserve Pilots Assigned': ('integer', 'measure', 'quantitative'),
    'Reserve Pilots Needed': ('integer', 'measure', 'quantitative'), 'Credit Hours Paid': ('integer', 'measure', 'quantitative', N0),
    'Credit Hour Guarantee': ('integer', 'measure', 'quantitative', N0), 'Pay Accuracy Rate': ('real', 'measure', 'quantitative', PCT2),
    'Compensation Paid': ('integer', 'measure', 'quantitative', USD), 'Contract Compensation': ('integer', 'measure', 'quantitative', USD),
    'Contract Health Score': ('real', 'measure', 'quantitative', 'n#,##0.0'), 'Grievances Filed': ('integer', 'measure', 'quantitative'),
    'Peer Contract Percentile': ('real', 'measure', 'quantitative', PCT1),
  },
  'con': {
    'Date': ('date', 'dimension', 'ordinal'), 'Pilot Group': D(), 'Fleet': D(), 'Seat': D(), 'Fleet & Seat': D(), 'Base': D(), 'Contribution Type': D(), 'Collected Via': D(),
    'Pilots Covered': ('integer', 'measure', 'quantitative', N0), 'Base Pay': ('real', 'measure', 'quantitative', USD), 'Premium Pay': ('real', 'measure', 'quantitative', USD),
    'Eligible Earnings': ('real', 'measure', 'quantitative', USD), 'Contributions Paid': ('real', 'measure', 'quantitative', USD), 'Contributions Due': ('real', 'measure', 'quantitative', USD),
  },
  'roster': {
    'Pilot ID': D(), 'Pilot Group': D(), 'Base': D(), 'Fleet': D(), 'Seat': D(), 'Fleet & Seat': D(), 'Status': D(),
    'Retirement Year': ('integer', 'dimension', 'ordinal'), 'Longevity Year': ('integer', 'dimension', 'ordinal'),
    'Seniority Number': ('integer', 'measure', 'quantitative', N0), 'Age': ('real', 'measure', 'quantitative', 'n#,##0.0'),
    'Years of Service': ('real', 'measure', 'quantitative', 'n#,##0.0'), 'Years to Retirement': ('real', 'measure', 'quantitative', 'n#,##0.0'),
    'Hourly Rate': ('real', 'measure', 'quantitative', 'c"$"#,##0.00'), 'Projected Annual Pay': ('integer', 'measure', 'quantitative', USD),
  },
}
SHIFT = {
  'Calculation_ALPA_MONTHS': ('Months Shift', 'integer', 'measure', 'quantitative', 'DATEDIFF("month", #2026-12-01#, TODAY())', None),
  'Calculation_ALPA_ADJ_DATE': ('Adjusted Date', 'date', 'dimension', 'ordinal', 'DATEADD("month", [Calculation_ALPA_MONTHS], [Date])', None),
}
CALCS = {
  'ops': {**SHIFT,
    'Calculation_ALPA_COMP_VS_CONTRACT': ('Compensation vs Contract', 'real', 'measure', 'quantitative', 'IF SUM([Compensation Paid]) > 0 THEN SUM([Compensation Paid]) / SUM(IF [Record Type] = "Actual" THEN [Contract Compensation] END) END', PCT1),
    'Calculation_ALPA_RESERVE_GAP': ('Additional Reserve Pilots Needed', 'integer', 'measure', 'quantitative', 'MAX([Reserve Pilots Needed]) - MAX([Reserve Pilots Assigned])', N0),
    'Calculation_ALPA_RC_UTIL': ('Reserve Utilization (Actual + Forecast)', 'real', 'measure', 'quantitative', 'IF [Provision] = "Reserve Coverage" THEN IFNULL([Staffing Utilization], [Forecast Staffing Utilization]) END', PCT1),
  },
  'con': {**SHIFT,
    'Calculation_ALPA_CONTRIB_RATE': ('Contribution Compliance Rate', 'real', 'measure', 'quantitative', 'SUM([Contributions Paid]) / SUM([Contributions Due])', PCT1),
    'Calculation_ALPA_SHORTFALL': ('Contribution Shortfall', 'real', 'measure', 'quantitative', 'SUM([Contributions Due]) - SUM([Contributions Paid])', USD),
    'Calculation_ALPA_EFFECTIVE_RATE': ('Effective DC Contribution Rate', 'real', 'measure', 'quantitative', 'SUM(IF [Contribution Type] = "Employer DC Contribution" THEN [Contributions Paid] END) / SUM(IF [Contribution Type] = "Employer DC Contribution" THEN [Eligible Earnings] END)', PCT2),
  },
  'roster': {
    'Calculation_ALPA_PILOTS': ('Pilots', 'integer', 'measure', 'quantitative', 'COUNTD([Pilot ID])', N0),
    'Calculation_ALPA_RETIRING5': ('Retirements Next 5 Years', 'integer', 'measure', 'quantitative', 'COUNTD(IF [Years to Retirement] < 5 THEN [Pilot ID] END)', N0),
    'Calculation_ALPA_AGE_BAND': ('Age Band', 'string', 'dimension', 'nominal', 'IF [Age] < 35 THEN "25–34" ELSEIF [Age] < 45 THEN "35–44" ELSEIF [Age] < 55 THEN "45–54" ELSEIF [Age] < 60 THEN "55–59" ELSE "60–64" END', None),
    'Calculation_ALPA_NEXT10': ('Retires in the Next 10 Years', 'boolean', 'dimension', 'nominal', '[Years to Retirement] >= 0 AND [Years to Retirement] < 10', None),
  },
}
DS = {'ops': OPS, 'con': CON, 'roster': ROS}

def col_decl(kind, f):
    if f in CALCS[kind]:
        cap, dt, role, typ, formula, fmt = CALCS[kind][f]
        fa = f" default-format='{q(fmt)}'" if fmt else ''
        return f"<column caption='{q(cap)}' datatype='{dt}'{fa} name='[{q(f)}]' role='{role}' type='{typ}'><calculation class='tableau' formula='{q(formula)}' /></column>"
    dt, role, typ, *fmt = COLS[kind][f]
    fa = f" default-format='{q(fmt[0])}'" if fmt else ''
    agg = 'Sum' if role == 'measure' else ('Year' if dt == 'date' else 'Count')
    return f"<column aggregation='{agg}' datatype='{dt}'{fa} name='[{q(f)}]' role='{role}' type='{typ}' />"

PALETTES = {}
def datasource_xml(kind):
    d = DS[kind]
    cols = ''.join(col_decl(kind, f) for f in list(COLS[kind]) + list(CALCS[kind]))
    pals = PALETTES.get(kind, {})
    cols += ''.join(f"<column-instance column='[{q(f)}]' derivation='None' name='[none:{q(f)}:nk]' pivot='key' type='nominal' />" for f in pals)
    if pals:
        enc = ''.join(f"<encoding attr='color' field='[none:{q(f)}:nk]' type='palette'>" + ''.join(f"<map to='{c}'><bucket>&quot;{q(v)}&quot;</bucket></map>" for v, c in m.items()) + "</encoding>" for f, m in pals.items())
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
    kind_t = 'nk' if der == 'None' and not f.startswith('Calculation_ALPA_ADJ') else 'qk'
    return f"[{DER[der]}:{q(f)}:{kind_t}]"

class Sheet:
    def __init__(self, name, kind, title, rows, cols, mark, color=None, filters=(), refline=None, sort=None, extra_filters='', label=None, tooltip=None, color_map=None, axis=None, only=None, hcc=False, flags=()):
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
    for flag in s.flags:  # boolean calc must be true (no TODAY() in these, so Tableau Agent still works)
        i = ref((flag, 'None'))
        fl += f"<filter class='categorical' column='{i}'><groupfilter function='member' level='{inst(flag, 'None')}' member='true' user:ui-domain='database' user:ui-enumeration='inclusive' user:ui-marker='enumerate' /></filter>"
    if isinstance(s.extra_filters, tuple):
        first, last, fut, per = RD[s.extra_filters[1]]
        i = ref((ADJ, 'None'))
        fl += f"<filter class='relative-date' column='{i}' first-period='{first}' include-future='{fut}' include-null='false' last-period='{last}' period-type-v2='{per}' />"
    else:
        fl += s.extra_filters.replace('DS', d)
    fields = sorted({f for f, _ in used.values()} | set(s.filters))
    deps = ''.join(col_decl(s.kind, f) for f in fields)
    # The date-shifted sources: [Adjusted Date] (and what it's built from) whenever a sheet uses it or a date window.
    if s.kind != 'roster' and (isinstance(s.extra_filters, tuple) or 'Calculation_ALPA_ADJ_DATE' in fields):
        if 'Calculation_ALPA_ADJ_DATE' not in fields:
            deps += col_decl(s.kind, 'Calculation_ALPA_ADJ_DATE')
        deps += col_decl(s.kind, 'Calculation_ALPA_MONTHS') + ('' if 'Date' in fields else col_decl(s.kind, 'Date'))
    deps += ''.join(f"<column-instance column='[{q(f)}]' derivation='{der}' name='{i}' pivot='key' type='{'nominal' if i.endswith(':nk]') else 'quantitative'}' />" for i, (f, der) in sorted(used.items()))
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
    title = f"<layout-options><title><formatted-text><run fontcolor='#0B2545' fontsize='13' bold='true'>{q(s.title)}</run></formatted-text></title></layout-options>"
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
        {'' if s.color else "<style><style-rule element='mark'><format attr='mark-color' value='#0B2545' /></style-rule></style>"}
      </pane>
    </panes>
    <rows>{rows}</rows>
    <cols>{cols}</cols>
  </table>
  {sid()}
</worksheet>"""

ADJ = 'Calculation_ALPA_ADJ_DATE'
RD = {'F': ('-12', '2', 'true', 'month'), 'A': ('-12', '-1', 'false', 'month'), 'YTD': ('0', '0', 'false', 'year'), 'LAST30': ('-1', '-1', 'false', 'month'), 'LASTMONTH': ('-1', '-1', 'false', 'month'), 'FULL': ('-24', '-1', 'false', 'month')}
WIN = lambda c: ('WINDOW', c)
NAVY, BLUE, SKY, GRAY, GOLD, TEAL = '#0B2545', '#13608C', '#5FB3E3', '#9AA8B5', '#C99A5B', '#2E8B7A'
REC_COLORS = {"Actual": NAVY, "Forecast": BLUE}
AREA_COLORS = {"Scheduling & Work Rules": NAVY, "Pay & Credit": SKY, "Representation": GRAY, "Compensation & Retirement": BLUE}
TYPE_COLORS = {"Employer DC Contribution": NAVY, "Profit Sharing": SKY, "Retiree Health Account": GOLD, "Long-Term Disability": GRAY}
BASE_COLORS = {"DFW base": NAVY, "LAX base": BLUE, "ORD base": SKY, "EWR base": GOLD, "IAH base": GRAY}
SEAT_COLORS = {"Captain": NAVY, "First Officer": SKY}
OPS_F = ['Contract Area', 'Provision']
CON_F = ['Fleet', 'Base']
ROS_F = ['Fleet', 'Base']

ops_sheets = [
  Sheet('Reserve Utilization & Holiday Forecast', 'ops', 'Reserve Coverage (DFW): Reserve Utilization & Holiday Forecast', [('Calculation_ALPA_RC_UTIL', 'Max')], [(ADJ, 'Week-Trunc')], 'Line',
        color=('Record Type', 'None'), filters=OPS_F, refline=(('Calculation_ALPA_RC_UTIL', 'Max'), 0.75, 'Fatigue threshold 75%'), extra_filters=WIN('F'), color_map=REC_COLORS),
  Sheet('Reserve Staffing Plan', 'ops', 'Reserve Pilots Needed at Peak vs 40 Assigned (DFW)', [('Reserve Pilots Needed', 'Max')], [(ADJ, 'Week-Trunc')], 'Line',
        color=('Record Type', 'None'), filters=OPS_F, refline=(('Reserve Pilots Needed', 'Max'), 40, 'Assigned: 40'), extra_filters=WIN('F'), color_map=REC_COLORS),
  Sheet('Contract Compliance by Provision', 'ops', 'Contract Compliance vs 99.95% Standard', [('Provision', 'None')], [('Contract Compliance Rate', 'Avg')], 'Bar', color=('Contract Area', 'None'), filters=OPS_F,
        axis=(('Contract Compliance Rate', 'Avg'), 0.999, 1), refline=(('Contract Compliance Rate', 'Avg'), 0.9995, 'Standard 99.95%'), sort=(('Provision', 'None'), ('Contract Compliance Rate', 'Avg'), 'DESC'), color_map=AREA_COLORS, extra_filters=WIN('A')),
  Sheet('Credit Hours Paid', 'ops', 'Credit Hours Paid per Day vs 5,200 Guarantee', [('Credit Hours Paid', 'Avg')], [(ADJ, 'Month-Trunc')], 'Area', filters=OPS_F,
        refline=(('Credit Hours Paid', 'Avg'), 5200, 'Guarantee 5,200'), extra_filters=WIN('A'), color=('Contract Area', 'None'), color_map=AREA_COLORS),
  Sheet('Compensation vs Contract by Contract Area', 'ops', 'Compensation Paid vs Contract (YTD)', [('Contract Area', 'None')], [('Calculation_ALPA_COMP_VS_CONTRACT', 'User')], 'Bar',
        color=('Contract Area', 'None'), filters=OPS_F, refline=(('Calculation_ALPA_COMP_VS_CONTRACT', 'User'), 1, 'Contract'), color_map=AREA_COLORS, extra_filters=WIN('YTD')),
  Sheet('Provision Performance', 'ops', 'Provision Performance (last month)', [('Provision', 'None')], [('Contract Compliance Rate', 'Avg'), ('Staffing Utilization', 'Avg'), ('Grievances Filed', 'Sum'), ('Contract Health Score', 'Avg')], 'Bar',
        filters=OPS_F, color=('Contract Area', 'None'), color_map=AREA_COLORS, axis=(('Contract Compliance Rate', 'Avg'), 0.999, 1), extra_filters=WIN('LAST30')),
  Sheet('Peer Contract Benchmarks', 'ops', 'Peer Contract Benchmarks (percentile vs other ALPA pilot groups)', [('Contract Area', 'None')], [('Peer Contract Percentile', 'Avg')], 'Bar',
        color=('Contract Area', 'None'), filters=OPS_F, refline=(('Peer Contract Percentile', 'Avg'), 0.75, 'Target: 75th'), color_map=AREA_COLORS, extra_filters=WIN('A')),
]
con_sheets = [
  Sheet('Contributions Paid by Type', 'con', 'Retirement Contributions Paid by Type (monthly)', [('Contributions Paid', 'Sum')], [(ADJ, 'Month-Trunc')], 'Area', color=('Contribution Type', 'None'), filters=CON_F, color_map=TYPE_COLORS, extra_filters=WIN('FULL')),
  Sheet('Contribution Compliance by Month', 'con', 'Contributions Paid vs What the Contract Requires (monthly)', [('Calculation_ALPA_CONTRIB_RATE', 'User')], [(ADJ, 'Month-Trunc')], 'Bar', filters=CON_F,
        refline=(('Calculation_ALPA_CONTRIB_RATE', 'User'), 1, 'Contract'), extra_filters=WIN('FULL'), axis=(('Calculation_ALPA_CONTRIB_RATE', 'User'), 0.9, 1.01)),
  Sheet('Shortfall by Fleet & Seat', 'con', 'Where the shortfall is: last month by fleet & seat', [('Fleet & Seat', 'None')], [('Calculation_ALPA_SHORTFALL', 'User')], 'Bar', color=('Base', 'None'), filters=CON_F,
        sort=(('Fleet & Seat', 'None'), ('Calculation_ALPA_SHORTFALL', 'User'), 'DESC'), color_map=BASE_COLORS, extra_filters=WIN('LASTMONTH')),
  Sheet('Shortfall by Contribution Type', 'con', 'Shortfall by Contribution Type (last month)', [('Contribution Type', 'None')], [('Calculation_ALPA_SHORTFALL', 'User')], 'Bar', color=('Contribution Type', 'None'), filters=CON_F,
        sort=(('Contribution Type', 'None'), ('Calculation_ALPA_SHORTFALL', 'User'), 'DESC'), color_map=TYPE_COLORS, extra_filters=WIN('LASTMONTH')),
  Sheet('Effective Contribution Rate', 'con', 'Employer DC Contribution Rate Paid vs 16% in the Contract (monthly)', [('Calculation_ALPA_EFFECTIVE_RATE', 'User')], [(ADJ, 'Month-Trunc')], 'Line', filters=CON_F, extra_filters=WIN('FULL'),
        refline=(('Calculation_ALPA_EFFECTIVE_RATE', 'User'), 0.16, 'Contract 16%'), axis=(('Calculation_ALPA_EFFECTIVE_RATE', 'User'), 0.12, 0.17)),
  Sheet('Contributions by Base', 'con', 'Contributions Paid by Base (monthly)', [('Contributions Paid', 'Sum')], [(ADJ, 'Month-Trunc')], 'Line', color=('Base', 'None'), filters=CON_F, color_map=BASE_COLORS, extra_filters=WIN('FULL')),
]
ros_sheets = [
  Sheet('Pilots by Fleet & Seat', 'roster', 'Pilots by Fleet & Seat', [('Fleet & Seat', 'None')], [('Calculation_ALPA_PILOTS', 'User')], 'Bar', color=('Base', 'None'), filters=ROS_F,
        sort=(('Fleet & Seat', 'None'), ('Calculation_ALPA_PILOTS', 'User'), 'DESC'), color_map=BASE_COLORS),
  Sheet('Mandatory Retirements by Year', 'roster', 'Mandatory Retirements (age 65) by Year — next 10 years', [('Calculation_ALPA_PILOTS', 'User')], [('Retirement Year', 'None')], 'Bar', color=('Seat', 'None'), filters=ROS_F,
        flags=('Calculation_ALPA_NEXT10',), color_map=SEAT_COLORS),
  Sheet('Retirements Next 5 Years', 'roster', 'Seats Opening: Retirements in the Next 5 Years', [('Fleet & Seat', 'None')], [('Calculation_ALPA_RETIRING5', 'User')], 'Bar', color=('Base', 'None'), filters=ROS_F,
        sort=(('Fleet & Seat', 'None'), ('Calculation_ALPA_RETIRING5', 'User'), 'DESC'), color_map=BASE_COLORS),
  Sheet('Age Profile', 'roster', 'Age Profile of the Pilot Group', [('Calculation_ALPA_AGE_BAND', 'None')], [('Calculation_ALPA_PILOTS', 'User')], 'Bar', color=('Seat', 'None'), filters=ROS_F, color_map=SEAT_COLORS),
  Sheet('Hourly Rate by Fleet & Seat', 'roster', 'Average Hourly Rate by Fleet & Seat', [('Fleet & Seat', 'None')], [('Hourly Rate', 'Avg')], 'Bar', filters=ROS_F,
        sort=(('Fleet & Seat', 'None'), ('Hourly Rate', 'Avg'), 'DESC')),
  Sheet('Pilots by Base', 'roster', 'Pilots by Base', [('Base', 'None')], [('Calculation_ALPA_PILOTS', 'User')], 'Bar', color=('Seat', 'None'), filters=ROS_F,
        sort=(('Base', 'None'), ('Calculation_ALPA_PILOTS', 'User'), 'DESC'), color_map=SEAT_COLORS),
]

zid = [100]
def nid():
    zid[0] += 1
    return zid[0]
def zone(name, x, y, w, h):
    return f"<zone h='{h}' id='{nid()}' name='{q(name)}' w='{w}' x='{x}' y='{y}'><zone-style><format attr='border-color' value='#dfe6ec' /><format attr='border-style' value='solid' /><format attr='border-width' value='1' /><format attr='margin' value='4' /><format attr='background-color' value='#ffffff' /></zone-style></zone>"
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
      <zone-style><format attr='background-color' value='#f4f6f9' /><format attr='margin' value='8' /></zone-style>
    </zone>
  </zones>
  {sid()}
</dashboard>"""

D1 = 'Contract Overview'
D2 = 'Retirement Contributions'
D3 = 'Seniority & Careers'
dash1 = dashboard(D1, 1366, 1200, [(33000, ['Reserve Utilization & Holiday Forecast', 'Reserve Staffing Plan']), (22000, ['Contract Compliance by Provision', 'Credit Hours Paid', 'Compensation vs Contract by Contract Area']), (25000, ['Provision Performance']), (20000, ['Peer Contract Benchmarks'])])
dash2 = dashboard(D2, 1366, 1100, [(34000, ['Contributions Paid by Type', 'Contribution Compliance by Month']), (33000, ['Shortfall by Fleet & Seat', 'Shortfall by Contribution Type']), (33000, ['Contributions by Base', 'Effective Contribution Rate'])])
dash3 = dashboard(D3, 1366, 1100, [(34000, ['Mandatory Retirements by Year', 'Retirements Next 5 Years']), (33000, ['Pilots by Fleet & Seat', 'Pilots by Base']), (33000, ['Age Profile', 'Hourly Rate by Fleet & Seat'])])

sheets = ops_sheets + con_sheets + ros_sheets
PALETTES['ops'] = {'Contract Area': AREA_COLORS, 'Record Type': REC_COLORS}
PALETTES['con'] = {'Contribution Type': TYPE_COLORS, 'Base': BASE_COLORS}
PALETTES['roster'] = {'Base': BASE_COLORS, 'Seat': SEAT_COLORS}
windows = ''.join(f"<window class='worksheet' name='{q(s.name)}'><cards><edge name='right'><strip size='160'><card type='color' param='[{DS[s.kind]['name']}].{inst(*s.color)}' /></strip></edge></cards>{sid()}</window>" if s.color else f"<window class='worksheet' name='{q(s.name)}'><cards />{sid()}</window>" for s in sheets)
for dn, names in [(D1, [s.name for s in ops_sheets]), (D2, [s.name for s in con_sheets]), (D3, [s.name for s in ros_sheets])]:
    vps = ''.join(f"<viewpoint name='{q(n)}' />" for n in names)
    windows += f"<window class='dashboard' maximized='true' name='{q(dn)}'><viewpoints>{vps}</viewpoints><active id='-1' />{sid()}</window>"

twb = f"""<?xml version='1.0' encoding='utf-8' ?>
<!-- build 20263.26.1201.1541                               -->
<workbook original-version='18.1' source-build='2026.3.0 (20263.26.1009.0417)' source-platform='mac' version='18.1' xmlns:user='http://www.tableausoftware.com/xml/user'>
  <document-format-change-manifest><SheetIdentifierTracking /><SortTagCleanup /><WindowsPersistSimpleIdentifiers /></document-format-change-manifest>
  <preferences />
  <datasources>{datasource_xml('ops')}{datasource_xml('con')}{datasource_xml('roster')}</datasources>
  <worksheets>{''.join(sheet_xml(s) for s in sheets)}</worksheets>
  <dashboards>{dash1}{dash2}{dash3}</dashboards>
  <windows>{windows}</windows>
</workbook>
"""
open(OUT, 'w').write(twb)
print('wrote', OUT, len(twb))
