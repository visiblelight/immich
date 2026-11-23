# 同名城镇识别：交付记录

日期：2026-11-23。范围以 [ADR 0030](../decisions/0030-namesake-place-resolution.md) 为准。用户已验收本地效果并授权生产发布；当日已提交、推送并完成线上验收。下面保留本地与生产各阶段证据。

## 实现与真实数据回放

`places.server.ts` 在已有名称、坐标、国家与省州约束内消歧，无法确定城市时保留共同省州。后台说明同步识别国外省州。

从生产只读取得 704 条已公开照片来源记录和旧规则结果，在本地执行新规则：7 张补全城市与省州，其余 697 张结果相同；所有已有城市归属、有效人工确认均不变，每条旧地点路径仍是新路径的前缀。目标相册 7 张中，5 张从只有国家补全至省州和城镇，另 2 张已有的不同城镇归属保留。该统计仅覆盖当次公开相册来源，不代表全部 Immich 资产或仅文章公开照片。

实时 GPS 与其他来源只读取，不执行回填、重新发布、重编码或 OSS 更新。公开数据及私有诊断保存在忽略目录 `.gallery-local/places-namesake/`，不提交照片清单或原始坐标。

## 本地验收入口

`http://localhost:3102/design/place-namesakes`：提供新旧结果对照、逐图入口和真实共用 Gallery 看图器，图片使用原已公开地址。浏览器已确认目标照片的新旧地点及画面，无控制台错误；截图为私有目录中的 `after.jpg`。

这是本地只读公开图库副本，不是已经恢复的完整本地后台。页面须同时设置 `GALLERY_DESIGN_PREVIEW=1` 和私有 `GALLERY_PLACE_PREVIEW_FILE`；默认生产配置返回 404。实际归属计算使用新服务端 resolver，不在浏览器写死修改结果。正常图库的筛选与权限通过隔离数据库验证，不通过此样稿模拟。

## 验证状态

- `gallery:test`：111 项通过，新增明确胜出、相近候选、冲突省州、缺失来源名称、位置隐私及人工优先案例。
- `gallery:check`：前后台与共用组件 0 错误、0 警告。
- `GALLERY_BUILD_SUBDIR=place-namesakes gallery:build`：前后台构建通过。
- 完整隔离数据库回归：28 个子项中 27 项通过，包含新增城市/省州筛选、后台说明、读取不改变 Immich EXIF，以及完整备份恢复。会员 HTTP 的超限请求首次出现 `UND_ERR_SOCKET`（连接关闭），使整次命令退出 1；没有改动会员产品代码或削弱测试断言。
- 随后 `GALLERY_TEST_FOCUS=community` 在新临时库专项重跑：8 项全部通过，含该 HTTP 用例及会员备份恢复。官方 `runMigrations + getSchemaDrift` 检查为 0 drift；此为 v3.3.3 基线，不是 v3.4.2 升级验证。完整首次日志和专项重跑日志分别保留为私有 `database.log`、`community-recheck.log`，不把首次失败记为一次全绿运行。

本轮原有 `mise.lock` 未修改，工具链与数据库基线均保持不变。另完成了 [Immich v3.4.2 升级预评估](immich-v3.4.2-assessment.md)，没有执行升级。


## 2026-11-23 生产发布与验收

- 应用提交：`488129657c2d4859b44d21a1ae8ea56e7ef0785f`。
- 镜像：`ghcr.io/visiblelight/gallery@sha256:49f413ce3feef4c3ee66e0ff1630f772d8efe820257c4bc3451a802160b10f8c`。
- [CI 45127640621](https://github.com/visiblelight/immich/actions/runs/45127640621)：foundation、image、deploy 全部成功。额外本地构建烟测四种运行/预览组合通过。
- 只更新 Gallery public/admin，无数据库迁移、Immich 升级或宿主维护脚本变更；迁移仍为 0001–0019。Immich 版本接口实测仍是 3.3.3，三个 Gallery 定时任务保持调度。
- 发布后以新容器读取 704 张公开照片，与上线前来源逐项比较、再与已验收本地 resolver 对照，全部一致：7 张补全地点，697 张原结果不变；目标相册 5 张补全、另外 2 张原城市保留。
- 目标相册后台地点待办为 0；城市筛选返回 5 张、省州筛选返回 7 张。线上浏览器核验原照片直链、地点层级和城市点击筛选正常，无浏览器控制台错误。
- 前后台 readiness、相册和省州筛选页面返回 200；后台本地验收路由 `/design/place-namesakes` 在生产返回 404。
- 5,300 个 Immich 原片/衍生文件的内容 SHA-256、大小和修改时间完全一致；27 张源元数据及 Gallery 内容、发布关联、人工确认、迁移记录表的行数/内容指纹完全一致。未重编码或更新 OSS 媒体，本次改变的是 Gallery 展示时的地点计算。

私有验收资料在 `.gallery-local/places-release/`：上线前后文件/表指纹、公开来源及地点快照、验证脚本和汇总、CI 日志与 `production.jpg`。不提交完整资产清单或坐标。发布前根盘约 47G 可用。

此次为纯应用发布，没有执行数据库或媒体恢复。旧应用检查点为 `7ba3dc3b22a93630be71d8bf07835fde73be2e42` / `sha256:c7db47f7cdf97f1c57c60b9b97bbcc26bf02898ebd5ebff775f91fbd69ba4ae7`，当前服务器 previous 指向该组合；未来发布会覆盖 previous，必要时以这里记录的精确版本回退 Gallery 应用。归档文档另用 `[skip ci]` 提交，不再次部署。
