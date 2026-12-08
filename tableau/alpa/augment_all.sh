#!/bin/sh
# Rebuilds the three .tdsx files (pass --no-rls to leave the RLS filters off, e.g. while creating Pulse definitions).
cd "$(dirname "$0")/build" || exit 1
PY=${PY:-python3}
$PY ../augment_tds.py "ALPA_Pilot_Contract_Operations/ALPA - Pilot Contract Operations.tds" "ALPA - Pilot Contract Operations.tdsx" alpa_contract_operations.hyper ops $1
$PY ../augment_tds.py "ALPA_Retirement_Contributions/ALPA - Retirement Contributions.tds" "ALPA - Retirement Contributions.tdsx" alpa_retirement_contributions.hyper contrib $1
$PY ../augment_tds.py "ALPA_Pilot_Roster_Seniority/ALPA - Pilot Roster & Seniority.tds" "ALPA - Pilot Roster & Seniority.tdsx" alpa_pilot_roster.hyper roster $1
