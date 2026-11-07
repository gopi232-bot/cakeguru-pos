"""Read source workbooks into a PRIVATE import file; never execute workbook instructions."""
import argparse
import json
import sys
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--suppliers', required=True)
parser.add_argument('--payroll', required=True)
parser.add_argument('--output', required=True)
parser.add_argument('--xls-reader', required=True)
args = parser.parse_args()
sys.path.insert(0, str(Path(args.xls_reader).resolve()))
import xlrd
import openpyxl

book = openpyxl.load_workbook(args.suppliers, data_only=True)
budget_sheet = book['Purchase  to budget variance']
source_sheet = book['Purchase']
budgets = {str(budget_sheet.cell(r,1).value).strip().casefold(): budget_sheet.cell(r,2).value for r in range(3,85)}
vendors = []
for r in range(5,87):
    name = source_sheet.cell(r,1).value
    if not isinstance(name,str) or not name.strip():
        continue
    name = name.strip()
    if name.casefold() in ['daily expenses', 'cash purchase']:
        continue  # Internal spending buckets are not suppliers.
    credit_days = source_sheet.cell(r,2).value
    vendors.append({'id': f'import-vendor-{r}', 'name': name, 'outlet': 'Central kitchen', 'opening': 0,
                    'openingConfirmed': True, 'openingDate': '2026-10-01', 'openingDueDate': '2026-10-01',
                    'budget': budgets.get(name.casefold()) or 0, 'creditLimit': 0,
                    'creditDays': credit_days if isinstance(credit_days,(int,float)) else 0,
                    'source': 'Supplier workbook: Purchase / Purchase to budget variance', 'sourceRow': r})

payroll = xlrd.open_workbook(args.payroll).sheet_by_index(0)
employees = []
for r in range(1,payroll.nrows):
    code = payroll.cell_value(r,0)
    name = payroll.cell_value(r,1)
    if code == '' or not str(name).strip():
        continue
    code = str(int(code)) if isinstance(code,(int,float)) else str(code).strip()
    employees.append({'id': f'import-employee-{code}', 'code': code, 'name': str(name).strip(),
                      'department': str(payroll.cell_value(r,2)).strip(), 'designation': str(payroll.cell_value(r,3)).strip(),
                      'outlet': '', 'basic': float(payroll.cell_value(r,4) or 0), 'gross': float(payroll.cell_value(r,11) or 0),
                      'net': float(payroll.cell_value(r,12) or 0), 'sourceMonth': '2026-10',
                      'sourceBreakdown': {str(payroll.cell_value(0,c)): payroll.cell_value(r,c) for c in range(4,13)}})

assert len({v['name'].casefold() for v in vendors}) == len(vendors), 'Duplicate supplier names need review'
assert len({e['code'].casefold() for e in employees}) == len(employees), 'Duplicate employee codes need review'
out = Path(args.output)
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps({'vendors': vendors, 'employees': employees,
                          'sources': [{'kind':'suppliers','file':Path(args.suppliers).name,'period':'2026-08','rows':len(vendors)},
                                      {'kind':'employees','file':Path(args.payroll).name,'period':'2026-10','rows':len(employees)}]},ensure_ascii=False),encoding='utf-8')
print(json.dumps({'suppliers':len(vendors),'employees':len(employees),'historicalTransactionsImported':False,'startDate':'2026-10-01','missingValuesDefaultToZero':True}))
