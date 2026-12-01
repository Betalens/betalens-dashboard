"""Exercise actual report rendering with the system's Chinese font."""
import logging
import warnings

import matplotlib
import pandas as pd
import pytest

from dashboard.backend import fonts


def test_reports_render_chinese_without_missing_font_or_glyph_warnings(caplog):
    if fonts._chinese_font_path() is None:
        pytest.skip("requires an installed Chinese system font")
    with matplotlib.rc_context(), warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        with caplog.at_level(logging.WARNING, logger="matplotlib.font_manager"):
            family = fonts.configure_matplotlib_fonts()
            from betalens.analyst.plotting import plot_nav

            image = plot_nav(pd.Series([1., .95, 1.1], index=pd.date_range("2025-01-01", periods=3)),
                             title="选美因子累计收益净值曲线")
        assert family == matplotlib.rcParams["font.sans-serif"][0]
        assert image.startswith(b"\x89PNG\r\n\x1a\n")
        assert not any("Glyph" in str(w.message) and "missing" in str(w.message) for w in caught)
        assert not any("findfont" in r.message or "not found" in r.message for r in caplog.records)


def test_missing_chinese_font_reports_the_problem_without_retaining_simhei(monkeypatch):
    monkeypatch.setattr(fonts, "_chinese_font_path", lambda: None)
    with matplotlib.rc_context(), pytest.warns(RuntimeWarning, match="未找到可显示中文的系统字体"):
        assert fonts.configure_matplotlib_fonts() is None
        assert matplotlib.rcParams["font.sans-serif"] == ["DejaVu Sans"]
