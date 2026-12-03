# Takes Tableau's own .tds for the hyper-published "Apex - AI Usage & Spend" data source and adds the calcs and the
# row-level-security data-source filters (same rules as "Apex Consulting - Client Value Intelligence").
# Usage: python augment_tds.py <downloaded.tds> <out.tdsx> <extract.hyper>
import sys, re, html, zipfile, os
src_tds, out_tdsx, hyper = sys.argv[1:4]
q = lambda s: html.escape(s, quote=True)
s = open(src_tds).read()
def calc(cid, caption, formula, datatype, role, typ, fmt=None, desc=None):
    f = f" default-format='{q(fmt)}'" if fmt else ''
    d = f"\n    <desc><formatted-text><run>{q(desc)}</run></formatted-text></desc>" if desc else ''
    return f"  <column caption='{q(caption)}' datatype='{datatype}'{f} name='[{cid}]' role='{role}' type='{typ}'>\n    <calculation class='tableau' formula='{q(formula)}' />{d}\n  </column>\n"
def col(n, datatype, role, typ, fmt, desc=None):
    d = f"<desc><formatted-text><run>{q(desc)}</run></formatted-text></desc>" if desc else ''
    return f"  <column datatype='{datatype}' default-format='{q(fmt)}' name='[{n}]' role='{role}' type='{typ}'>{d}</column>\n"
PCT1 = 'p0.0%'; USD = 'c"$"#,##0;-"$"#,##0'; N0 = 'n#,##0'
b = ''
b += calc('Calculation_APXAI_RLS_CLIENT', 'Client Name RLS', 'ISMEMBEROF("admin")\nOR USERATTRIBUTEINCLUDES("client name", [Client Name])', 'boolean', 'dimension', 'nominal')
b += calc('Calculation_APXAI_RLS_SCOPE', 'Scope RLS (service line / engagement type narrowing)', 'ISMEMBEROF("admin")\nOR USERATTRIBUTEINCLUDES("service line", [Service Line])\nAND USERATTRIBUTEINCLUDES("engagement type", [Engagement Type])', 'boolean', 'dimension', 'nominal')
b += calc('Calculation_APXAI_DAYS', 'Months Shift', 'DATEDIFF("month", #2026-12-01#, TODAY())', 'integer', 'measure', 'quantitative')
b += calc('Calculation_APXAI_ADJ_DATE', 'Adjusted Date', 'DATETIME(DATEADD("month", [Calculation_APXAI_DAYS], [Date]))', 'datetime', 'dimension', 'ordinal', desc='Snapshot date shifted so the latest snapshot is yesterday.')
b += calc('Calculation_APXAI_COST_PER_M', 'Cost per 1M Tokens', 'SUM([Cost]) / (SUM([Total Tokens]) / 1000000)', 'real', 'measure', 'quantitative', 'c"$"#,##0.00', 'AI spend divided by tokens, in millions. Falls when routine traffic moves to smaller models.')
b += calc('Calculation_APXAI_VS_BUDGET', 'AI Spend vs Budget', 'SUM([Cost]) / SUM([AI Budget])', 'real', 'measure', 'quantitative', PCT1, 'AI token spend as a share of the engagement AI budget. Over 100% = over budget.')
b += calc('Calculation_APXAI_COST_PER_HR', 'AI Cost per Hour Saved', 'SUM([Cost]) / SUM([Hours Saved])', 'real', 'measure', 'quantitative', 'c"$"#,##0.00', 'AI spend per analyst hour the AI application saved. Rising = paying more for the same outcome.')
for n, d in [('Cost', 'AI token spend in USD, reported by the provider usage API.'), ('AI Budget', 'Monthly AI budget for the engagement, spread evenly across days (carried on one row per engagement per day).')]:
    b += col(n, 'real', 'measure', 'quantitative', USD, d)
b += col('Hours Saved', 'real', 'measure', 'quantitative', 'n#,##0', 'Analyst hours the AI application saved (requests × measured minutes saved per request).')
for n in ['Requests', 'Input Tokens', 'Output Tokens', 'Total Tokens']:
    b += col(n, 'integer', 'measure', 'quantitative', N0)
filters = ['Calculation_APXAI_RLS_CLIENT', 'Calculation_APXAI_RLS_SCOPE']
flt = ''.join(f"  <filter class='categorical' column='[{c}]' filter-group='2'>\n    <groupfilter function='member' level='[{c}]' member='true' user:ui-domain='database' user:ui-enumeration='inclusive' user:ui-marker='enumerate' />\n  </filter>\n" for c in filters)
assert "  <column datatype='integer' name='[Number of Records]'" in s or "<layout " in s
if "  <column datatype='integer' name='[Number of Records]'" in s:
    s = s.replace("  <column datatype='integer' name='[Number of Records]'", b + "  <column datatype='integer' name='[Number of Records]'", 1)
else:
    s = s.replace("  <layout ", b + "  <layout ", 1)
s = s.replace("  <layout ", flt + "  <layout ", 1)
s = re.sub(r"<connection class='hyper' dbname='[^']*'", f"<connection class='hyper' dbname='Data/Extracts/{os.path.basename(hyper)}'", s, 1)
s = re.sub(r"\s*<repository-location [^>]*/>", '', s, 1)
base = os.path.splitext(os.path.basename(out_tdsx))[0]
with zipfile.ZipFile(out_tdsx, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr(base + '.tds', s)
    z.write(hyper, 'Data/Extracts/' + os.path.basename(hyper))
print('wrote', out_tdsx)
