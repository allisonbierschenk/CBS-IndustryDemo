# Takes Tableau's own .tds for a hyper-published data source and inserts our calcs + RLS data-source filters.
import sys, re, html, zipfile, os
src_tds, out_tdsx, hyper, kind = sys.argv[1:5]
q = lambda s: html.escape(s, quote=True)
s = open(src_tds).read()
def calc(cid, caption, formula, datatype, role, typ, fmt=None):
    f = f" default-format='{q(fmt)}'" if fmt else ''
    return f"  <column caption='{q(caption)}' datatype='{datatype}'{f} name='[{cid}]' role='{role}' type='{typ}'>\n    <calculation class='tableau' formula='{q(formula)}' />\n  </column>\n"
def col(n, datatype, role, typ, fmt):
    return f"  <column datatype='{datatype}' default-format='{q(fmt)}' name='[{n}]' role='{role}' type='{typ}' />\n"
PCT='p0.00%'; PCT1='p0.0%'; USD='c"$"#,##0;-"$"#,##0'; N0='n#,##0'
b = ''
b += calc('Calculation_APXMS_RLS_CLIENT', 'Client Name RLS', 'ISMEMBEROF("admin")\nOR USERATTRIBUTEINCLUDES("client name", [Client Name])', 'boolean', 'dimension', 'nominal')
b += calc('Calculation_APXMS_DAYS', 'Months Shift', 'DATEDIFF("month", #2026-12-01#, TODAY())', 'integer', 'measure', 'quantitative')
b += calc('Calculation_APXMS_ADJ_DATE', 'Adjusted Date', 'DATETIME(DATEADD("month", [Calculation_APXMS_DAYS], [Date]))', 'datetime', 'dimension', 'ordinal')
filters = ['Calculation_APXMS_RLS_CLIENT']
if kind == 'infra':
    b += calc('Calculation_APXMS_RLS_SCOPE', 'Scope RLS (service tower / service narrowing)', 'ISMEMBEROF("admin")\nOR USERATTRIBUTEINCLUDES("service tower", [Service Tower])\nAND USERATTRIBUTEINCLUDES("service", [Service])', 'boolean', 'dimension', 'nominal')
    b += calc('Calculation_APXMS_SPEND_VS_BUDGET', 'Spend vs Budget', 'IF SUM([Budget]) > 0 AND SUM([Spend]) > 0 THEN SUM([Spend]) / SUM(IF [Record Type] = "Actual" THEN [Budget] END) END', 'real', 'measure', 'quantitative', PCT1)
    b += calc('Calculation_APXMS_MIPS_UTIL', 'Mainframe MIPS Utilization', 'SUM([MIPS Consumed]) / SUM(IF NOT ISNULL([MIPS Consumed]) THEN [MIPS Capacity] END)', 'real', 'measure', 'quantitative', PCT1)
    b += calc('Calculation_APXMS_SERVER_GAP', 'Additional Virtual Servers Needed', 'MAX([Virtual Servers Required]) - MAX([Virtual Servers Provisioned])', 'integer', 'measure', 'quantitative', N0)
    b += calc('Calculation_APXMS_UTIL_ALL', 'Utilization (Actual + Forecast)', 'IFNULL([Capacity Utilization], [Forecast Utilization])', 'real', 'measure', 'quantitative', PCT1)
    for n, fmt in [('Availability','p0.000%'),('Availability Target','p0.00%'),('Capacity Utilization',PCT1),('Forecast Utilization',PCT1),('Capacity Threshold',PCT1),('Batch On-Time Rate',PCT),('Benchmark Percentile',PCT1),('Benchmark Target',PCT1)]:
        b += col(n, 'real', 'measure', 'quantitative', fmt)
    for n in ['Spend','Budget']: b += col(n, 'real', 'measure', 'quantitative', USD)
    filters.append('Calculation_APXMS_RLS_SCOPE')
else:
    b += calc('Calculation_APXMS_COST_PER_M', 'Cost per 1M Tokens', 'SUM([Cost]) / (SUM([Total Tokens]) / 1000000)', 'real', 'measure', 'quantitative', 'c"$"#,##0.00')
    b += calc('Calculation_APXMS_AI_VS_BUDGET', 'AI Spend vs Budget', 'SUM([Cost]) / SUM([AI Budget])', 'real', 'measure', 'quantitative', PCT1)
    for n in ['Cost','AI Budget']: b += col(n, 'real', 'measure', 'quantitative', USD)
    for n in ['Requests','Input Tokens','Output Tokens','Total Tokens']: b += col(n, 'integer', 'measure', 'quantitative', N0)
flt = ''.join(f"  <filter class='categorical' column='[{c}]' filter-group='2'>\n    <groupfilter function='member' level='[{c}]' member='true' user:ui-domain='database' user:ui-enumeration='inclusive' user:ui-marker='enumerate' />\n  </filter>\n" for c in filters)
# insert calcs before Number of Records column; filters before <layout
s = s.replace("  <column datatype='integer' name='[Number of Records]'", b + "  <column datatype='integer' name='[Number of Records]'", 1)
s = s.replace("  <layout ", flt + "  <layout ", 1)
# point the named connection at the packaged extract
s = re.sub(r"<connection class='hyper' dbname='[^']*'", f"<connection class='hyper' dbname='Data/Extracts/{os.path.basename(hyper)}'", s, 1)
s = re.sub(r"\s*<repository-location [^>]*/>", '', s, 1)
base = os.path.splitext(os.path.basename(out_tdsx))[0]
with zipfile.ZipFile(out_tdsx, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr(base + '.tds', s)
    z.write(hyper, 'Data/Extracts/' + os.path.basename(hyper))
print('wrote', out_tdsx)
