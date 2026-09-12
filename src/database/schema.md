# 数据库 Schema 设计

## 1. 用户表 (users)

| 字段 | 类型 | 说明 |
|------|------|------|
| _id | string | 自动 |
| openid | string | 微信 openid，唯一索引 |
| name | string | 真实姓名 |
| employee_id | string | 工号，唯一 |
| role | string | worker/leader/warehouser/inspector/admin |
| group_id | string | 班组ID |
| phone | string | 手机号 |
| avatar | string | 微信头像 |
| created_at | datetime | |
| last_login | datetime | |

## 2. 刀具表 (tools)

| 字段 | 类型 | 说明 |
|------|------|------|
| code | string | 刀具编号，唯一 |
| name | string | 刀具名称 |
| spec | string | 规格型号 |
| unit | string | 单位 |
| stock | number | 当前库存 |
| safe_stock | number | 安全库存 |
| location | string | 存放位置 |
| status | string | active/disabled |
| created_at | datetime | |
| updated_at | datetime | |

## 3. 刀具申领记录 (tool_claims)

| 字段 | 类型 | 说明 |
|------|------|------|
| user_id | string | 申领人 |
| tool_id | string | 关联刀具ID |
| quantity | number | 申领数量 |
| purpose | string | 用途（工件号） |
| order_id | string | 关联工件订单（可选）|
| status | string | pending/approved/rejected/done |
| approver_id | string | 审批人 |
| approve_time | datetime | |
| warehouse_id | string | 仓库确认人 |
| created_at | datetime | |

## 4. 工件订单表 (orders)

| 字段 | 类型 | 说明 |
|------|------|------|
| order_no | string | 订单号 |
| part_name | string | 工件名称 |
| process | string | 加工工序 |
| user_id | string | 操作工人 |
| machine_id | string | 设备编号 |
| tools_used | array | 关联刀具ID列表 |
| quantity | number | 加工数量 |
| qualified | number | 合格数 |
| status | string | processing/inspection/ok/rewor/scrap |
| start_time | datetime | |
| end_time | datetime | |
| created_at | datetime | |

## 5. 问题记录表 (issues)

| 字段 | 类型 | 说明 |
|------|------|------|
| order_id | string | 关联订单 |
| type | string | dimension/surface/chip/burr/other |
| severity | string | minor/major/critical/fatal |
| description | string | 问题描述 |
| root_cause | string | 原因分析 |
| action | string | rework/scrap/concession |
| reporter_id | string | 质检员 |
| created_at | datetime | |

## 6. 请假表 (leaves)

| 字段 | 类型 | 说明 |
|------|------|------|
| user_id | string | 申请人 |
| type | string | personal/sick/annual/comp |
| start_time | datetime | |
| end_time | datetime | |
| duration | number | 时长（小时）|
| reason | string | |
| status | string | pending/approved/rejected/canceled |
| approver_id | string | |
| created_at | datetime | |

## 7. 仪器借用表 (instrument_borrows)

| 字段 | 类型 | 说明 |
|------|------|------|
| instrument_id | string | 关联仪器 |
| user_id | string | 借用人 |
| borrow_time | datetime | |
| expected_return | datetime | |
| actual_return | datetime | |
| status | string | borrowed/returned/overdue |
| note | string | |

## 8. 仪器表 (instruments)

| 字段 | 类型 | 说明 |
|------|------|------|
| code | string | 编号 |
| name | string | 名称 |
| spec | string | 规格 |
| calibration_date | datetime | 校准日期 |
| calibration_expire | datetime | 校准有效期 |
| status | string | in/out/calibrating/scrap |
| location | string | 存放位置 |