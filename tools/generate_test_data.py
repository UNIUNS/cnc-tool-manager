# -*- coding: utf-8 -*-
"""生成分页测试数据（orders/tools/instruments 各 >20 条），输出到 src/database/*-paging.jsonl
用法：python tools/generate_test_data.py
导入：云开发控制台 -> 数据库 -> 对应集合 -> 导入（JSON Lines 格式）
清理：控制台按 order_no 前缀 ORD-TEST / code 前缀 TST- / ITS- 过滤删除
"""
import io
import json
import os

BASE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src", "database")

# ---------- orders: 28 条（24 active + 2 completed + 2 closed） ----------
parts = ["法兰盘", "法兰盘", "法兰盘", "齿轮轴", "齿轮轴", "轴承座", "轴承座", "轴承座",
         "变速箱壳体", "液压泵体", "电机端盖", "连接轴", "阀体", "法兰盖", "底座板", "支架",
         "端盖", "皮带轮", "蜗杆", "链轮", "轴套", "衬套", "定位销", "导向块"]
procs = {"法兰盘": ["正面", "反面"], "齿轮轴": ["正面", "反面", "侧面"], "轴承座": ["正面", "侧面"],
         "变速箱壳体": ["正面", "反面"], "液压泵体": ["正面", "反面"], "电机端盖": ["正面"],
         "连接轴": ["正面", "反面", "侧面"], "阀体": ["正面", "反面"], "法兰盖": ["正面"],
         "底座板": ["正面", "侧面"], "支架": ["正面"], "端盖": ["正面"], "皮带轮": ["正面", "反面"],
         "蜗杆": ["正面", "反面", "侧面"], "链轮": ["正面", "反面"], "轴套": ["正面"], "衬套": ["正面"],
         "定位销": ["正面"], "导向块": ["正面", "反面"]}
orders = []
for i, p in enumerate(parts, 1):
    orders.append({
        "order_no": "ORD-TEST-%03d" % i,
        "part_name": p,
        "total_qty": 100 + (i * 37) % 400,
        "status": "active",
        "created_at": "2026-08-%02dT0%d:00:00.000Z" % (8 - (i % 8), i % 9),
        "processes": procs.get(p, ["正面"]) if i % 4 != 0 else [],
    })
for j, st in enumerate(["completed", "completed", "closed", "closed"]):
    orders.append({
        "order_no": "ORD-TEST-%03d" % (25 + j),
        "part_name": ["已完成件A", "已完成件B", "关闭件A", "关闭件B"][j],
        "total_qty": 200,
        "status": st,
        "created_at": "2026-07-%02dT08:30:00.000Z" % (20 + j),
        "processes": ["正面", "反面"],
    })

# ---------- tools: 25 条（含低库存、多种领用方式） ----------
tool_defs = []
for i in range(1, 9):
    tool_defs.append(("TST-M%02d" % i, "硬质合金铣刀 D%d" % (6 + i % 6), "D%dx%d" % (6 + i % 6, 60 + i * 5), 12 + i, 5, "把", "A1-%02d" % (i % 9 + 1)))
for i in range(1, 9):
    tool_defs.append(("TST-D%02d" % i, "高速钢钻头 D%d" % (2 + i % 8), "D%dx%d" % (2 + i % 8, 50 + i * 3), 20 + i, 8, "支", "A2-%02d" % (i % 9 + 1)))
for i in range(1, 5):
    tool_defs.append(("TST-C%02d" % i, "数控刀片 CNMG1204%02d" % i, "CNMG120408-PM", 60 + i, 25, "片", "B1-%02d" % (i % 9 + 1)))
for i in range(1, 4):
    tool_defs.append(("TST-T%02d" % i, "机用丝锥 M%d" % (4 + i * 2), "M%dx1.25" % (4 + i * 2), 4 + i, 6, "支", "B2-%02d" % (i % 9 + 1)))
for i in range(1, 3):
    tool_defs.append(("TST-H%02d" % i, "铰刀 H7 D%d" % (6 + i), "D%dx%d" % (6 + i, 50 + i * 5), 3 + i, 2, "把", "C1-%02d" % (i % 9 + 1)))

def claim_types(i):
    if i % 4 == 1:
        return ["claim"]
    if i % 4 == 2:
        return ["claim", "exchange"]
    if i % 4 == 3:
        return ["borrow"]
    return ["claim", "borrow", "exchange"]

tools = [{"code": c, "name": n, "spec": s, "stock": st, "safe_stock": sf, "unit": u, "location": l,
          "status": "active", "claim_types": claim_types(i)}
         for i, (c, n, s, st, sf, u, l) in enumerate(tool_defs, 1)]

# ---------- instruments: 25 条（20 in + 3 out + 1 calibrating + 1 scrap） ----------
inst_defs = []
for i in range(1, 7):
    inst_defs.append(("ITS-C%02d" % i, "游标卡尺 0-%dmm" % (100 + i * 50), "0.02mm"))
for i in range(1, 6):
    inst_defs.append(("ITS-M%02d" % i, "外径千分尺 0-%dmm" % (25 + i * 25), "0.001mm"))
for i in range(1, 6):
    inst_defs.append(("ITS-B%02d" % i, "百分表 0-%dmm" % (5 + i * 5), "0.01mm"))
for i in range(1, 4):
    inst_defs.append(("ITS-G%02d" % i, "高度尺 0-%dmm" % (200 + i * 100), "0.02mm"))
for i in range(1, 3):
    inst_defs.append(("ITS-R%02d" % i, "粗糙度仪 Ra%d" % i, "Ra 0.025-6.3um"))
inst_defs += [("ITS-P01", "螺纹塞规 M10x1.5", "6H"), ("ITS-Q01", "直角尺 200x125", "一级"),
              ("ITS-J01", "角度尺 0-320", "2分"), ("ITS-K01", "量块 83件套", "0级")]

instruments = []
for i, (c, n, s) in enumerate(inst_defs, 1):
    instruments.append({"code": c, "name": n, "spec": s, "status": "in",
                        "location": "工具柜" + chr(65 + i % 4) + str(i % 9 + 1),
                        "borrower": "", "borrow_date": None, "purpose": "", "expected_return": None})
for idx, (borrower, bd, purpose, er) in enumerate([
        ("张三", "2026-08-01", "检测ORD-TEST-001", "2026-08-15"),
        ("李四", "2026-08-05", "调试机台M03", "2026-08-20"),
        ("王五", "2026-08-08", "测量阀体", "2026-08-18")]):
    instruments[idx]["status"] = "out"
    instruments[idx]["borrower"] = borrower
    instruments[idx]["borrow_date"] = bd
    instruments[idx]["purpose"] = purpose
    instruments[idx]["expected_return"] = er
instruments[19]["status"] = "calibrating"
instruments[20]["status"] = "scrap"


def write(name, rows):
    path = os.path.join(BASE, name)
    with io.open(path, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(name, len(rows))


write("test-data-orders-paging.jsonl", orders)
write("test-data-tools-paging.jsonl", tools)
write("test-data-instruments-paging.jsonl", instruments)

# 云开发导入后台只认 .json/.csv 后缀，.jsonl 会被拒；故同时输出 .json（内容仍是 JSON Lines，逐行一个对象）
write("test-data-orders-paging.json", orders)
write("test-data-tools-paging.json", tools)
write("test-data-instruments-paging.json", instruments)
