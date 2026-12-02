# Builds a .hyper extract from a CSV (Apex AI Usage & Spend). Usage: python build_hyper.py <csv> <out.hyper> tokens
import csv, sys, datetime
from tableauhyperapi import HyperProcess, Telemetry, Connection, CreateMode, TableDefinition, SqlType, TableName, Inserter, NOT_NULLABLE, NULLABLE
src, out, kind = sys.argv[1], sys.argv[2], sys.argv[3]
rows = list(csv.DictReader(open(src)))
cols = list(rows[0].keys())
STR = {'Record ID','Record Type','Client Name','Subscription Tier','Industry Vertical','Region','Service Tower','Service','Location','Service Status',
       'Snapshot ID','Provider','Model','Application','Business Unit','Collected Via','Engagement Type','Service Line'}
INT = {'Downtime Minutes','Incidents','P1 Incidents','Virtual Servers Provisioned','Virtual Servers Required','MIPS Consumed','MIPS Capacity','Batch Jobs','Batch Jobs On Time','Requests','Input Tokens','Output Tokens','Total Tokens'}
def typ(c):
    if c=='Date': return SqlType.date()
    if c in STR: return SqlType.text()
    if c in INT: return SqlType.big_int()
    return SqlType.double()
table = TableName('Extract','Extract')
td = TableDefinition(table, [TableDefinition.Column(c, typ(c), NULLABLE) for c in cols])
def conv(c, v):
    if v == '': return None
    if c=='Date': return datetime.date.fromisoformat(v)
    if c in STR: return v
    if c in INT: return int(float(v))
    return float(v)
with HyperProcess(Telemetry.DO_NOT_SEND_USAGE_DATA_TO_TABLEAU) as hp:
    with Connection(hp.endpoint, out, CreateMode.CREATE_AND_REPLACE) as con:
        con.catalog.create_schema('Extract')
        con.catalog.create_table(td)
        with Inserter(con, td) as ins:
            ins.add_rows([[conv(c, r[c]) for c in cols] for r in rows])
            ins.execute()
        print(out, con.execute_scalar_query(f'SELECT COUNT(*) FROM {table}'))
