Dashboard
=========

启动和构建方式见仓库 README。在线与离线前端在同一仓库内共用结果展示组件，离线制品显式导出到核心。

图表资源架构
------------

在线 Dashboard 与离线查看器共用 ECharts Canvas 渲染器。回测入口、
``RunResult`` 和 LMDB 归档格式保持原合同；展示层采用摘要与独立图表资源，
不再提供旧的 ``/result`` 及整包图表接口。

* 在线摘要：``GET /api/runs/{run_id}/summary``。
* 离线摘要：``GET /api/experiments/{id}/summary?scope=total``。
* 单图：对应前缀下的 ``/charts/{chart_id}``；可用资源由摘要的
  ``chartCatalog`` 声明。返回列式 JSON；后台准备时返回 ``202``，客户端可重试。
* 单图支持 ``date_from``、``date_to``、``width``；持仓和交易面板另支持
  ``date``、``page``、``size``。日期必须为 ``YYYY-MM-DD``。
* 明细分页：对应前缀下的 ``/table/{trades|positions}``；
  下载使用 ``/download/{kind}``。离线原始归档表的浏览、下载继续独立提供。

摘要先返回可见指标和目录，首张图优先准备；大表快照在独立 I/O 队列中落盘，
其余图表在视窗附近请求。单独的进程只接收文件引用，读取所需归档表或快照，
不会重新执行回测。服务端以 256 MiB 编码数据预算缓存并合并相同请求，
浏览器以 32 MiB 预算缓存并限制两个并发请求。HTTP 支持 ETag 和 GZip。

长曲线使用共享索引的极值抽样，保留首尾和缺失段边界；统计指标始终基于完整数据。
缩放可请求更细的日期范围，持仓按调仓日期分页；图例、悬停和 PNG 导出由 Canvas 图表提供。

性能验证
--------

先构建两套前端，在本地启动查看器，再使用新建浏览器会话重复测量：

.. code-block:: bash

   node scripts/benchmark-viewer.mjs --url http://127.0.0.1:8020 --factor FACTOR_NAME --samples 30 --output /tmp/viewer-performance.json

脚本报告摘要、首图、缓存切换以及输入事件至绘制的 P50/P95；
浏览器会话冷启动，服务端 worker 与资源缓存可为热状态。验收阈值分别为
1 秒、2 秒、0.5 秒和 100 毫秒。核心仓库的
``tests/benchmark_chart_resources.py --db PATH --ids ID --samples 30``
提供绕过资源缓存的只读归档构造测量。两者的计时范围不同，不能互相替代。
