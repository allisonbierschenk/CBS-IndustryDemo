# Builds a .hyper extract from one of the ALPA CSVs. Column types are inferred: ISO dates → date,
# whole numbers → big int, other numbers → double, the rest → text.  Usage: python build_hyper.py <csv> <out.hyper>
import csv, sys, datetime, re
from tableauhyperapi import HyperProcess, Telemetry, Connection, CreateMode, TableDefinition, SqlType, TableName, Inserter, NULLABLE
src, out = sys.argv[1], sys.argv[2]
rows = list(csv.DictReader(open(src)))
cols = list(rows[0].keys())
DATE = re.compile(r'^\d{4}-\d{2}-\d{2}$'); INT = re.compile(r'^-?\d+$'); NUM = re.compile(r'^-?\d+(\.\d+)?$')
TEXT_ALWAYS = {'Record ID', 'Snapshot ID', 'Pilot ID'}
def kind(c):
    vals = [r[c] for r in rows if r[c] != '']
    if c in TEXT_ALWAYS or not vals: return 'text'
    if all(DATE.match(v) for v in vals): return 'date'
    if all(INT.match(v) for v in vals) and not c.endswith(('Rate', 'Utilization', 'Percentile', 'Threshold', 'Standard', 'Target')): return 'int'
    if all(NUM.match(v) for v in vals): return 'double'
    return 'text'
K = {c: kind(c) for c in cols}
SQL = {'text': SqlType.text(), 'date': SqlType.date(), 'int': SqlType.big_int(), 'double': SqlType.double()}
table = TableName('Extract', 'Extract')
td = TableDefinition(table, [TableDefinition.Column(c, SQL[K[c]], NULLABLE) for c in cols])
def conv(c, v):
    if v == '': return None
    k = K[c]
    return datetime.date.fromisoformat(v) if k == 'date' else int(v) if k == 'int' else float(v) if k == 'double' else v
with HyperProcess(Telemetry.DO_NOT_SEND_USAGE_DATA_TO_TABLEAU) as hp:
    with Connection(hp.endpoint, out, CreateMode.CREATE_AND_REPLACE) as con:
        con.catalog.create_schema('Extract')
        con.catalog.create_table(td)
        with Inserter(con, td) as ins:
            ins.add_rows([[conv(c, r[c]) for c in cols] for r in rows])
            ins.execute()
        print(out, con.execute_scalar_query(f'SELECT COUNT(*) FROM {table}'), {k: [c for c in cols if K[c] == k] for k in ('date', 'int')})
