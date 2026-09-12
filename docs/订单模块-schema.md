# 订单管理模块 Schema

## worker_submissions（工人提交记录）

| 字段 | 类型 | 说明 |
|------|------|------|
| _id | string | 自动 |
| order_no | string | 订单号 |
| process | string | 正面/反面/正面+反面 |
| machine_no | string | M01 ~ M10 |
| total_qty | number | 完成数量 |
| scrap_qty | number | 报废数量(工人自检) |
| good_qty | number | total_qty - scrap_qty |
| work_hours | number | 实际工时(小时) |
| photos | array | 上传的云存储文件ID列表 |
| worker_id | string | 提交工人openid |
| worker_name | string | 工人姓名 |
| submit_date | string | 提交日期 YYYY-MM-DD |
| status | string | pending/approved |
| admin_comment | string | 审核备注 |
| created_at | date | |
| approved_at | date | |

## orders（主订单数据，管理员导入）

| 字段 | 类型 | 说明 |
|------|------|------|
| _id | string | 自动 |
| order_no | string | 订单号(唯一) |
| part_name | string | 工件名称 |
| total_qty | number | 订单总需求 |
| status | string | active/closed |

## machines（机台配置）

直接在代码里写死：M01 ~ M10
