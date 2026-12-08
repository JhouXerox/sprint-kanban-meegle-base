# Sprint Kanban for Meegle

通过本机 `meegle` CLI 查看飞书项目迭代。前端使用 React、TypeScript 和 shadcn/ui。

## 启动

1. 安装 Node.js 22.12 或更新版本。安装 `meegle` CLI。
2. 运行 `meegle auth login --host project.feishu.cn`。
3. 将 `.env.example` 复制为 `.env.local`。填写空间、迭代类型、排期字段和关系配置。
4. 在项目目录运行以下命令。

```sh
npm ci
npm run dev
```

在浏览器打开 <http://127.0.0.1:5177/>。启动命令同时提供页面和本机 CLI 接口。Vite 仅监听回环地址。飞书登录仍由 `meegle` 管理。

## 飞书项目配置

| 配置项 | 取值 |
| --- | --- |
| `SPRINT_KANBAN_PROJECT_KEY` | `meegle project search` 返回的空间 key。 |
| `SPRINT_KANBAN_ITERATION_TYPE` | `meegle workitem meta-types` 返回的迭代工作项类型 key。 |
| `SPRINT_KANBAN_ITERATION_SCHEDULE_FIELD` | 迭代类型的结构化起止日期字段。用 `workitem meta-fields` 核对。 |
| `SPRINT_KANBAN_STORY_RELATION` | 从迭代反查需求的关系 key。用 `relation meta-definitions` 核对。 |
| `SPRINT_KANBAN_ISSUE_RELATION` | 从迭代反查缺陷的关系 key。用 `relation meta-definitions` 核对。 |
| `SPRINT_KANBAN_ISSUE_SCHEDULE_FIELD` | 缺陷的计划排期字段。用 `workitem meta-fields` 核对。 |
| `SPRINT_KANBAN_DEFAULT_ITERATION` | 可选。默认打开的迭代工作项 ID。 |

需求和缺陷使用 `story` 和 `issue`。节点流需求通过 `workflow get-node` 读取子任务。需求排期使用 `schedule`。子任务排期通过所属流程节点读取。责任人保留当前工作项自己的名单。

## 看板与排期

- **站会看板**按阶段分列。可以按迭代、类型和责任人筛选。
- **迭代跟踪**显示当前范围的完成情况。完成率剔除已终止的工作项。
- **风险队列**显示已有证据的风险。包括阻塞、逾期、节点延期、排期不完整和未映射。
- **甘特图**按需求折叠任务。选择任一行可以查看责任人和排期。

任务排期不完整时，在该行的时间轴上拖选区间。区间的首尾两天分别成为计划开始日和结束日。拖动已有时间条的中间区域可平移，起止日期同时移动，天数保持不变。拖动两端可调整天数。拖动时预览，松开后应用到看板。按 `Esc` 可以取消。单击时间条可打开详情。

时间轴在迭代前后各显示 15 天。拖选和调整排期都可以使用这些日期。打开甘特图时定位到迭代开始。浏览其他日期后，可以用「回到迭代开始」返回。

甘特图分别按名称排列需求和每条需求下的任务。同名项按工作项 ID 排列。未排期的工作项仍显示估分。需求显示节点估分合计。拖动左侧表头的右边界可以调整标题列宽。标题可以换行，列宽保存在当前浏览器。

选择「写回飞书」后，应用用一个批次提交排期。迭代快照失效时，应用只检查迭代归属和本批任务的所属需求。每条排期写入前后都会回读。同一需求下的写入顺序执行，不同需求可以并行。失败的排期保留在本地草稿中。

需求详情支持选择流程节点创建任务，也支持完成或回滚节点。任务详情支持完成、重新打开和删除任务。删除前会显示要删除的任务并请用户确认。

创建和删除任务通过飞书计划表执行。看板只发布本次新增或删除的任务行。整条需求的删除在飞书项目中操作。

目前显示选定迭代的当前快照。期初承诺、范围变更、燃尽和周期时间需要另行验证历史口径。

## 检查

```sh
npm run lint
npm run build
npm run preview
```

预览地址为 <http://127.0.0.1:4177/>。预览进程同样需要本机的配置和 CLI。静态文件独立托管时无法调用本机 CLI。
