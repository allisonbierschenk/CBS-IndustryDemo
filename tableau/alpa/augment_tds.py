# Takes Tableau's own .tds for a hyper-published ALPA data source and inserts calcs, formats and (unless --no-rls) the
# row-level-security data-source filters. Usage: python augment_tds.py <tds> <out.tdsx> <hyper> ops|contrib|roster [--no-rls]
# RLS uses the portal's existing JWT attribute names: "client name" = [Pilot Group]; for ops also
# "service tower" = [Contract Area] and "service" = [Provision].
import sys, re, html, zipfile, os
src_tds, out_tdsx, hyper, kind = sys.argv[1:5]
RLS = '--no-rls' not in sys.argv
q = lambda s: html.escape(s, quote=True)
s = open(src_tds).read()
def calc(cid, caption, formula, datatype, role, typ, fmt=None):
    f = f" default-format='{q(fmt)}'" if fmt else ''
    return f"  <column caption='{q(caption)}' datatype='{datatype}'{f} name='[{cid}]' role='{role}' type='{typ}'>\n    <calculation class='tableau' formula='{q(formula)}' />\n  </column>\n"
def col(n, datatype, role, typ, fmt=None):
    f = f" default-format='{q(fmt)}'" if fmt else ''
    return f"  <column datatype='{datatype}'{f} name='[{n}]' role='{role}' type='{typ}' />\n"
PCT2 = 'p0.00%'; PCT1 = 'p0.0%'; PCT3 = 'p0.000%'; USD = 'c"$"#,##0;-"$"#,##0'; N0 = 'n#,##0'; N1 = 'n#,##0.0'
b = calc('Calculation_ALPA_RLS_GROUP', 'Pilot Group RLS', 'ISMEMBEROF("admin")\nOR USERATTRIBUTEINCLUDES("client name", [Pilot Group])', 'boolean', 'dimension', 'nominal')
filters = ['Calculation_ALPA_RLS_GROUP']
if kind in ('ops', 'contrib'):
    # Same date shift as the managed-services build: the data's "today" (Dec 2026) tracks the real today, by whole months.
    b += calc('Calculation_ALPA_MONTHS', 'Months Shift', 'DATEDIFF("month", #2026-12-01#, TODAY())', 'integer', 'measure', 'quantitative')
    b += calc('Calculation_ALPA_ADJ_DATE', 'Adjusted Date', 'DATETIME(DATEADD("month", [Calculation_ALPA_MONTHS], [Date]))', 'datetime', 'dimension', 'ordinal')
if kind == 'ops':
    b += calc('Calculation_ALPA_RLS_SCOPE', 'Scope RLS (contract area / provision)', 'ISMEMBEROF("admin")\nOR USERATTRIBUTEINCLUDES("service tower", [Contract Area])\nAND USERATTRIBUTEINCLUDES("service", [Provision])', 'boolean', 'dimension', 'nominal')
    b += calc('Calculation_ALPA_COMP_VS_CONTRACT', 'Compensation vs Contract', 'IF SUM([Compensation Paid]) > 0 THEN SUM([Compensation Paid]) / SUM(IF [Record Type] = "Actual" THEN [Contract Compensation] END) END', 'real', 'measure', 'quantitative', PCT1)
    b += calc('Calculation_ALPA_CREDIT_VS_GUAR', 'Credit Hours vs Guarantee', 'SUM([Credit Hours Paid]) / SUM(IF NOT ISNULL([Credit Hours Paid]) THEN [Credit Hour Guarantee] END)', 'real', 'measure', 'quantitative', PCT1)
    b += calc('Calculation_ALPA_RESERVE_GAP', 'Additional Reserve Pilots Needed', 'MAX([Reserve Pilots Needed]) - MAX([Reserve Pilots Assigned])', 'integer', 'measure', 'quantitative', N0)
    b += calc('Calculation_ALPA_UTIL_ALL', 'Staffing Utilization (Actual + Forecast)', 'IFNULL([Staffing Utilization], [Forecast Staffing Utilization])', 'real', 'measure', 'quantitative', PCT1)
    for n, fmt in [('Contract Compliance Rate', PCT3), ('Compliance Standard', PCT2), ('Staffing Utilization', PCT1), ('Forecast Staffing Utilization', PCT1),
                   ('Fatigue Threshold', PCT1), ('Pay Accuracy Rate', PCT2), ('Peer Contract Percentile', PCT1), ('Peer Contract Target', PCT1), ('Contract Health Score', N1)]:
        b += col(n, 'real', 'measure', 'quantitative', fmt)
    for n in ['Compensation Paid', 'Contract Compensation']: b += col(n, 'integer', 'measure', 'quantitative', USD)
    for n in ['Credit Hours Paid', 'Credit Hour Guarantee', 'Pay Transactions', 'Pay Transactions Correct']: b += col(n, 'integer', 'measure', 'quantitative', N0)
    filters.append('Calculation_ALPA_RLS_SCOPE')
elif kind == 'contrib':
    b += calc('Calculation_ALPA_CONTRIB_RATE', 'Contribution Compliance Rate', 'SUM([Contributions Paid]) / SUM([Contributions Due])', 'real', 'measure', 'quantitative', PCT1)
    b += calc('Calculation_ALPA_SHORTFALL', 'Contribution Shortfall', 'SUM([Contributions Due]) - SUM([Contributions Paid])', 'real', 'measure', 'quantitative', USD)
    b += calc('Calculation_ALPA_EFFECTIVE_RATE', 'Effective DC Contribution Rate', 'SUM(IF [Contribution Type] = "Employer DC Contribution" THEN [Contributions Paid] END) / SUM(IF [Contribution Type] = "Employer DC Contribution" THEN [Eligible Earnings] END)', 'real', 'measure', 'quantitative', PCT2)
    for n in ['Base Pay', 'Premium Pay', 'Eligible Earnings', 'Contributions Paid', 'Contributions Due']: b += col(n, 'real', 'measure', 'quantitative', USD)
    b += col('Pilots Covered', 'integer', 'measure', 'quantitative', N0)
else:
    b += calc('Calculation_ALPA_PILOTS', 'Pilots', 'COUNTD([Pilot ID])', 'integer', 'measure', 'quantitative', N0)
    b += calc('Calculation_ALPA_RETIRE5', 'Retires Within 5 Years', '[Years to Retirement] < 5', 'boolean', 'dimension', 'nominal')
    b += calc('Calculation_ALPA_RETIRING5', 'Retirements Next 5 Years', 'COUNTD(IF [Years to Retirement] < 5 THEN [Pilot ID] END)', 'integer', 'measure', 'quantitative', N0)
    b += calc('Calculation_ALPA_AGE_BAND', 'Age Band', 'IF [Age] < 35 THEN "25–34" ELSEIF [Age] < 45 THEN "35–44" ELSEIF [Age] < 55 THEN "45–54" ELSEIF [Age] < 60 THEN "55–59" ELSE "60–64" END', 'string', 'dimension', 'nominal')
    b += col('Retirement Year', 'integer', 'dimension', 'ordinal')
    b += col('Longevity Year', 'integer', 'dimension', 'ordinal')
    b += col('Seniority Number', 'integer', 'measure', 'quantitative', N0)
    b += col('Hourly Rate', 'real', 'measure', 'quantitative', 'c"$"#,##0.00')
    b += col('Projected Annual Pay', 'integer', 'measure', 'quantitative', USD)
flt = ''.join(f"  <filter class='categorical' column='[{c}]' filter-group='2'>\n    <groupfilter function='member' level='[{c}]' member='true' user:ui-domain='database' user:ui-enumeration='inclusive' user:ui-marker='enumerate' />\n  </filter>\n" for c in filters) if RLS else ''
anchor = "  <column datatype='integer' name='[Number of Records]'"
assert anchor in s and "  <layout " in s
s = s.replace(anchor, b + anchor, 1)
s = s.replace("  <layout ", flt + "  <layout ", 1)
s = re.sub(r"<connection class='hyper' dbname='[^']*'", f"<connection class='hyper' dbname='Data/Extracts/{os.path.basename(hyper)}'", s, count=1)
s = re.sub(r"\s*<repository-location [^>]*/>", '', s, count=1)
base = os.path.splitext(os.path.basename(out_tdsx))[0]
with zipfile.ZipFile(out_tdsx, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr(base + '.tds', s)
    z.write(hyper, 'Data/Extracts/' + os.path.basename(hyper))
print('wrote', out_tdsx, 'RLS' if RLS else 'no RLS')
