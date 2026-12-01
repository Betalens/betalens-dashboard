"""Use an installed Chinese font for server-side Matplotlib reports."""
from __future__ import annotations

import importlib
from pathlib import Path
import subprocess
import warnings


def _chinese_font_path() -> str | None:
    from matplotlib import font_manager

    candidates: list[str] = []
    try:
        # Ask fontconfig for this Linux user's default Chinese sans-serif font.
        match = subprocess.run(
            ["fc-match", "--format=%{file}", "sans-serif:lang=zh-cn"],
            capture_output=True, text=True, check=True, timeout=5,
        )
        if match.stdout.strip():
            candidates.append(match.stdout.strip())
    except (OSError, subprocess.SubprocessError):
        pass
    candidates.extend(font.fname for font in font_manager.fontManager.ttflist)
    for path in dict.fromkeys(candidates):
        if not Path(path).is_file():
            continue
        try:
            characters = font_manager.get_font(path).get_charmap()
        except (OSError, RuntimeError):
            continue
        if all(ord(char) in characters for char in "中文选美因子累计收益净值回撤"):
            return path
    return None


def configure_matplotlib_fonts() -> str | None:
    """Configure after legacy plotting imports have set their Windows defaults."""
    import matplotlib

    matplotlib.use("Agg")
    # These shared modules set SimHei on first import. Load them before applying
    # the Dashboard's environment-specific font, including lazily used reports.
    for module in (
        "betalens.factor.stats",
        "betalens.analyst.plotting",
        "betalens.eventstudy.eventstudy",
    ):
        importlib.import_module(module)
    from matplotlib import font_manager

    path = _chinese_font_path()
    matplotlib.rcParams["font.family"] = ["sans-serif"]
    matplotlib.rcParams["axes.unicode_minus"] = False
    if path is None:
        matplotlib.rcParams["font.sans-serif"] = ["DejaVu Sans"]
        warnings.warn(
            "未找到可显示中文的系统字体；请安装 Noto CJK 等中文字体后重试。",
            RuntimeWarning, stacklevel=2,
        )
        return None
    # fontconfig can see a newly installed user font before Matplotlib's cached
    # font list does. Register that exact installed file in the current process.
    font_manager.fontManager.addfont(path)
    family = font_manager.FontProperties(fname=path).get_name()
    matplotlib.rcParams["font.sans-serif"] = [family, "DejaVu Sans"]
    return family
