# Immich v3.4.2 升级预评估

核对日期：2026-11-23，生产版本接口实测为 3.3.3。用户要求判断是否一起升级；当前只完成官方资料与源码差异评估，**未合并上游、未升级现有环境，也未完成候选版本的隔离迁移验证**。

## 结论

建议安排 v3.3.3 → v3.4.2 升级，但与小范围 Gallery 地点修复分开验收和发布检查点。当前候选是否与 Gallery 全面兼容尚未验证，不能把本轮在 v3.3.3 schema 上通过的 Gallery 回归当作 v3.4.2 升级证明。

官方最新稳定版为 [v3.4.2](https://github.com/immich-app/immich/releases/tag/v3.4.2)。[v3.4.0](https://github.com/immich-app/immich/releases/tag/v3.4.0) 包含伙伴共享、公开链接、锁定资产等权限修复，以及 EXIF 条件工作流等改进；v3.4.1、v3.4.2 继续修复性能和界面问题。官方[升级说明](https://docs.immich.app/install/upgrading/)建议最新稳定版，不向旧版本回移补丁，且不支持直接降级，即使同一 minor 版本也不能保证。

## 已核对的具体差异

对照官方 v3.4.2 完整 Git tree 与本地 v3.3.3 基线，共新增 4 个服务端迁移：

| 迁移 | 行为与验证重点 |
|---|---|
| `1792213725597-AddAssetFaceAssetState` | asset_face 新增 ownerId、assetVisibility、assetDeletedAt，回填、触发器、索引及 ANALYZE；需要测回填耗时和资产权限变化 |
| `1792511451454-AddPasskeyTable` | 新增 passkey、auth_challenge 表及索引、触发器 |
| `1792517020180-AddUpdateIdIndexes` | stack、asset_face、workflow 的 updateId 索引 |
| `1792568637987-AddAssetOwnerIdUpdateIdIndex` | asset 的 ownerId/updateId 联合索引 |

另外 5 个已有历史迁移的差异经逐文件核对为格式调整；ORDER 增加新迁移。没有在上述新增迁移中发现删除 Gallery 所依赖的 EXIF/媒体列，但这是静态检查，不能代替官方运行迁移和 schema drift 检查。

- 上游工具链变为 Node **24.22.1** / pnpm **12.15.0**；本项目当前为 **24.21.0 / 11.27.1**。包管理器跨主版本，须在隔离 checkout 安装构建，审查 lockfile，不能覆盖用户保留的 `mise.lock`。
- 官方 Compose 增加 `MACHINE_LEARNING_MODEL_REVISION: v2`，Valkey 9 镜像摘要更新；PostgreSQL 镜像仍为 14/VectorChord 0.4.3。须与项目现有独立 Edge、服务名、卷和只读媒体挂载逐项比较，不能直接替换整份 Compose。
- Gallery 直接读取受限数据库视图，拍摄时间采集器还依赖官方运行时；不仅需要 API 的版本兼容，还要验证视图、源数据访问限制、GPS/EXIF 读取和维护任务。

## 正式升级前尚待完成

1. 独立 checkout、独立工具链、数据库和媒体副本，记录现有数量、人工确认、Gallery 发布关联及媒体校验。
2. 使用官方候选迁移程序升级副本，验证官方 schema drift，再安装/检查全部 Gallery 迁移和实际 runtime 权限。
3. Gallery 全套检查、构建、隔离回归，真实副本核验相册、文章、地点、时间、会员互动、OSS、采集器以及共享/锁定资产公开边界。
4. 演练从配套备份恢复到旧应用与旧数据库，验证媒体/元数据指纹；不能只把 Docker 标签改回旧版当回滚。
5. 验收与发布授权后建立新停写检查点，分别发布并验证。手机客户端按官方兼容建议协调升级。

本次只读评估资料在 `.gallery-local/upgrade-342-assessment/`，未提交官方文件副本，不含凭据。此文不是升级已完成的记录或自动部署授权。
