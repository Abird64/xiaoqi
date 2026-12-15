r"""后端单元测试（软件工程课第六次迭代：软件测试交付物）。

跑法（Linux 开发机）：
    cd backend && .venv/bin/python -m pytest tests/ -v
Windows 组员机：.venv\Scripts\python -m pytest tests\ -v

覆盖：规则两套判定（--sim 链 / 抽检链）、状态机防抖、校准、
存储落库口径、手机上报幂等与只前进规则、HTTP 接入校验。
不覆盖：真机摄像头链路（需真机，见 AC-07 实测记录，不在单测范围）。
"""
