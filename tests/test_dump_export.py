"""The download worker writes factor values once and delivers companion tables."""
from dataclasses import dataclass
from types import SimpleNamespace
from zipfile import ZipFile

import pandas as pd

from betalens.backtest import BacktestBase, exports
from betalens.analyst.presentation import build_downloads
from dashboard.backend.runs import RunManager


@dataclass
class DummyRisk:
    enabled: bool = False


def test_background_dump_keeps_all_diagnostics_in_download_bundle(tmp_path, monkeypatch):
    monkeypatch.setattr(exports, 'EXCEL_CELL_LIMIT', 2)
    bt = SimpleNamespace(**dict.fromkeys(['symbol','metric','table_name','initial_amount','ftc','ptc',
                                         'start','end','trades','calculation_version'],0))
    bt.risk_config = DummyRisk()
    bt.execution_policy, bt.price_time_map, bt.data_sources = {}, {}, {}
    bt.nav = pd.Series([1.,1.1,1.2], index=pd.bdate_range('2024-01-02',periods=3), name='nav')
    bt.dump_to_excel = lambda path: BacktestBase.dump_to_excel(bt,path)
    factors = pd.DataFrame({'因子值':[1.,2.,3.], '股票代码':['A','B','C']})
    pit = pd.DataFrame({'passed':[True,True,True]})
    stats = pd.DataFrame({'r2':[.1,.2,.3]})
    RunManager._dump_excel(bt,tmp_path,'SAMPLE',factors,pit,stats)
    item = build_downloads(tmp_path,'SAMPLE')['dump']
    assert item['exists'] and item['path'].endswith('.zip')
    with ZipFile(item['path']) as archive:
        extracted = tmp_path/'readback'
        archive.extractall(extracted)
    with pd.ExcelFile(extracted/'SAMPLE_dump.xlsx') as book:
        manifest = pd.read_excel(book, sheet_name='table_manifest')
        assert manifest.table.eq('factor_values').sum() == 1
        for name, expected in [('factor_values',factors),('pit_validation',pit),('neutralize_stats',stats)]:
            actual = exports.read_dump_table(book,name,index_col=None,manifest=manifest)
            pd.testing.assert_frame_equal(actual,expected)
