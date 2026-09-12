# 数据库 Schema 设计（与实际实现一致，2026-09-12 修正）

> 本文以 `src/cloud-functions/**/index.js` 的实际读写字段为准。此前版本字段名（`employee_id`/`group_id`/`warehouse_id`）、角色（`leader`/`warehouser`/`inspector`）、集合名（`instrument_borrows`/`issues`）均与代码不符，已全部改正。
>
> 云开发数据库是文档型（MongoDB），字段可按需增减；下表列出的是**当前代码实际读写**的字段。

## 0. 集合总览（共 8 个）

| 集合 | 说明 | 主要读写云函数 |
|---|---|---|
| `users` | 用户（员工/管理员） | login、admin_promote、update_profile |
| `tools` | 刀具库存 | tool_claim、tool_claim_admin、dashboard |
| `tool_claims` | 刀具申领/借用/以旧换新记录 | tool_claim、tool_claim_admin |
| `orders` | 工件订单（生产任务） | order_admin、import_orders、worker_submission、order_progress |
| `worker_submissions` | 员工报工记录（订单工序的进度明细） | worker_submission、order_admin、order_progress、dashboard、export_report |
| `leaves` | 请假记录 | leave_submit、leave_admin |
| `instruments` | 测量仪器 | instrument_admin、instrument_submit |
| `instrument_records` | 仪器借用/归还记录 | instrument_submit、instrument_admin |

> 说明：`issues`（质量问题）集合已随"问题溯源"模块一起删除，本项目不再有该集合。

---

## 1. 用户表 `users`

| 字段 | 类型 | 说明 |
|------|------|------|
| `openid` | string | 微信 openid，唯一身份标识 |
| `name` | string | 真实姓名（员工本人填写或管理员录入） |
| `employee_no` | string | 工号 |
| `avatar` | string | 头像（cloud:// fileID 或临时链接） |
| `role` | string | `worker` / `admin` / `super_admin` |
| `modules` | object/null | 管理员可见模块：`{ orders, tools, instruments, leaves }`；超管全开；worker 为 null |
| `work` | boolean | 是否为在职员工（影响某些列表的展示） |
| `status` | string | `active` / `disabled` |
| `createdAt` | datetime | 首次登录时间 |

**角色说明**：
- `worker`（员工）：提交报工、申领/借用刀具、借用仪器、提交请假
- `admin`（管理员）：按 `modules` 字段审批对应模块、维护数据、导出报表
- `super_admin`（超管/老板）：全部模块，可管理其他管理员的晋升与模块授权

---

## 2. 刀具表 `tools`

| 字段 | 类型 | 说明 |
|------|------|------|
| `code` | string | 刀具编号（唯一） |
| `name` | string | 刀具名称 |
| `spec` | string | 规格型号 |
| `unit` | string | 单位（把/支/片） |
| `stock` | number | 当前库存 |
| `safe_stock` | number | 安全库存（低于此值触发预警） |
| `location` | string | 存放位置 |
| `claim_types` | array | 支持的领用方式：`['claim']` / `['claim','borrow']` / `['claim','borrow','exchange']` |
| `status` | string | `active` / `disabled` |

---

## 3. 刀具申领记录 `tool_claims`

| 字段 | 类型 | 说明 |
|------|------|------|
| `userId` | string | 领用人 openid |
| `userName` | string | 领用人姓名 |
| `toolId` | string | 关联刀具 _id |
| `toolName` | string | 刀具名称（冗余，便于列表展示） |
| `toolCode` | string | 刀具编号（冗余） |
| `type` | string | `claim`（申领）/ `borrow`（借用）/ `exchange`（以旧换新） |
| `quantity` | number | 数量 |
| `purpose` | string | 用途（工件号/订单号） |
| `remark` | string | 备注 |
| `oldToolModel` | string | 以旧换新的旧刀型号（仅 exchange） |
| `expectReturnDate` | string | 预计归还日期（仅 borrow） |
| `returnStatus` | string | `none` / `return_requested` / `returned`（仅 borrow） |
| `status` | string | `pending` / `approved` / `rejected` |
| `createdAt` | datetime | 创建时间 |

---

## 4. 工件订单表 `orders`

| 字段 | 类型 | 说明 |
|------|------|------|
| `order_no` | string | 生产单号（导入时查重，唯一） |
| `part_name` | string | 工件名称 |
| `drawing_no` | string | 图纸号 |
| `total_qty` | number | 需求数量 |
| `unit` | string | 单位 |
| `process_requirement` | string | 加工要求（备注） |
| `processes` | array | 工序列表，如 `['正面','反面']`（一道报工同时算多道时用 `+` 连接，存的是工序名数组） |
| `due_date` | string | 交期 |
| `remark` | string | 备注 |
| `customer_code` | string | 客户编码 |
| `customer_order_no` | string | 客户订单号 |
| `status` | string | `active`（进行中）/ `closed`（已关闭）/ `completed`（已完成） |
| `done_by_process` | object | 各工序已审核通过的累计合格数，如 `{ 正面: 120, 反面: 80 }`（批次 2 引入，进度唯一真相） |
| `created_at` | datetime | 创建时间 |
| `closed_at` / `completed_at` | datetime | 关闭/完成时间（视 status） |
| `updated_by` / `updated_at` | string/datetime | 最后编辑人与时间 |

---

## 5. 报工记录 `worker_submissions`

| 字段 | 类型 | 说明 |
|------|------|------|
| `order_id` | string | 关联订单 _id（优先；副本被删则回退按 order_no 定位） |
| `order_no` | string | 生产单号（冗余） |
| `part_name` | string | 工件名称（冗余） |
| `process` | string | 工序，多道用 `+` 连接，如 `正面+反面` |
| `machine_no` | string | 机台号 |
| `total_qty` | number | 完成数量 |
| `scrap_qty` | number | 报废数量 |
| `good_qty` | number | 合格数量（= total - scrap） |
| `work_hours` | number | 工时（小时） |
| `shift` | string | `day`（白班）/ `night`（夜班） |
| `photos` | array | 照片 fileID 列表 |
| `remark` | string | 备注 |
| `worker_id` | string | 员工 openid |
| `worker_name` | string | 员工姓名（冗余） |
| `submit_date` | string | 提交日期（YYYY-MM-DD，月度统计口径） |
| `status` | string | `pending` / `approved` / `rejected` |
| `created_at` | datetime | 创建时间 |

---

## 6. 请假记录 `leaves`

| 字段 | 类型 | 说明 |
|------|------|------|
| `worker_id` | string | 申请人 openid |
| `worker_name` | string | 申请人姓名 |
| `leave_type` | string | 请假类型（`事假`/`病假`/`年假`/`调休`/`其他`，白名单在 `config.js`） |
| `start_date` | string | 开始日期 |
| `end_date` | string | 结束日期 |
| `reason` | string | 事由 |
| `status` | string | `pending` / `approved` / `rejected` |
| `created_at` | datetime | 创建时间 |

---

## 7. 仪器表 `instruments`

| 字段 | 类型 | 说明 |
|------|------|------|
| `code` | string | 仪器编号（唯一） |
| `name` | string | 仪器名称 |
| `spec` | string | 规格型号 |
| `status` | string | `in`（在库）/ `out`（已借出）/ `calibrating`（校准中）/ `scrap`（报废） |
| `created_at` / `updated_at` | datetime | 创建/更新时间 |

---

## 8. 仪器借用记录 `instrument_records`

| 字段 | 类型 | 说明 |
|------|------|------|
| `instrumentId` | string | 关联仪器 _id |
| `instrumentCode` | string | 仪器编号（冗余） |
| `instrumentName` | string | 仪器名称（冗余） |
| `instrumentSpec` | string | 规格（冗余） |
| `userName` | string | 借用人姓名 |
| `purpose` | string | 借用用途 |
| `expectedReturn` | string | 预计归还时间 |
| `status` | string | `pending` / `approved` / `rejected` / `returned` |
| `returnStatus` | string | `''` / `return_requested`（已申请归还待确认） |
| `createdAt` | datetime | 创建时间 |
