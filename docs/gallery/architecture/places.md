# 地点词典与筛选数据字典

迁移：`0012_places_and_tag_visibility.sql`。两张新增 Gallery 表，无 Immich 外键，不修改 Immich 数据或媒体。

| 表 | 字段 | 含义与约束 |
|---|---|---|
| place_label | id text PK，1–80字符 | 稳定编号：country:AM、region:616051、city:616052 |
| place_label | name_zh、name_en text NOT NULL DEFAULT ''，各≤120 | 空值使用离线名称 |
| place_label | aliases text[] NOT NULL DEFAULT '{}' | 服务限制≤30项、每项≤120字符 |
| place_label | canonical_id text nullable | 同国家同级合并目标；服务阻止循环，清空解除合并 |
| place_label | version bigint DEFAULT 1；updated_at timestamptz | 乐观锁与更新时间 |
| photo_place | asset_id uuid PK | 外部资源身份，无跨 schema 外键 |
| photo_place | place_id text NOT NULL | 仅允许当前 GPS 国家内的地点 |
| photo_place | latitude、longitude double precision | 确认时坐标指纹，各限制 [-90,90]、[-180,180]；不作为展示 GPS 来源 |
| photo_place | version bigint DEFAULT 1；updated_at timestamptz | 乐观锁与更新时间 |

gallery_admin 可维护两表，服务校验管理员身份、site 行锁、来源授权及乐观版本，并写 audit_event。公开角色无基础表读写权限。

`public_place_label` 为只读 security-barrier 词典视图，不含照片坐标。`published_photo_place_source` 以 published_photo 为访问门槛，再接来源元数据；city/state 只在精确模式输出，人工归属还须匹配当前坐标。祖先发布、来源范围及资源状态检查全部保留。

词典和空间格网首次使用时加载；照片归属每次从实时来源推导，请求内缓存重复判断。单相册只读取当前册，避免全库解析。合并前 URL 解析到目标编号。

feed 先从合资格照片中按 Asset 去重，生成筛选证据与候选，最后分页48张。跨册位置取最保守模式；任一公开关联不展示 EXIF 时，去重结果不进入设备筛选。当前用于个人作品图库，未验收十万级作品的多维聚合容量。

0012 同时重建 article_source_photo 的标签投影和 published_tag，仅输出 active 标签，不删除 photo_tag/photo_release_tag。

离线数据许可和复现步骤见 [数据说明](../../../packages/gallery-db/data/places-README.md)。

2026-10-17：无新增迁移。`photo_place` 的国家校验扩展为严格国家匹配，或边界未命中时经限距、唯一国家检查的沿海候选（1km 内唯一候选、5km 内无其它国家）；候选本身不进入公开归属，必须人工确认。人工记录仍须匹配实时 GPS。批量请求仅限 1–100 张同坐标照片，逐张检查授权与版本，在同一事务中保存并各记一条审计。公开去过使用与地点筛选相同的有效归属，并采用跨相册最保守的位置策略。近似模式不采用沿海人工归属推断，隐藏模式不输出地点。

2026-11-15 本地候选（ADR 0029）：新增有来源城镇/州交叉证明的近岸自动归属。严格国家判定未命中时，2km 内唯一国家且 5km 内无其它国家边界，并且 5km 内唯一城镇同时匹配来源城镇与州，方可自动使用。省界、隐藏、近似和人工归属保护不变。无数据库迁移，不写入 GPS 或照片人工地点表。

2026-11-23 已发布（[ADR 0030](../decisions/0030-namesake-place-resolution.md)）：同名城镇先按来源省州约束、规范 ID 去重；同省州且来源一致时保留省州，在最近候选 ≤5km、与次近至少相差 5km 且次近 ≥3 倍距离时自动消歧。中国仍要求独立省界一致；没有全球省界推断、GPS 复制或数据库迁移。后台省州说明兼容国外 region。生产验收见[交付记录](../delivery/namesake-places.md)。

2026-11-30 本地候选（[ADR 0031](../decisions/0031-camera-metadata-and-china-divisions.md)）：中国大陆精确位置增加市县离线边界，标识 `city:CN-XXXX`、`district:CN-XXXXXX`，省份仍使用原 CN-XX。只有当前有效 GPS、独立省界及市县路径一致才应用，人工有效归属优先；隐藏/近似不暴露细级别，近边界不强行判断。没有地点表迁移或写入，数据来源、坐标系和加载策略见[边界数据说明](../../../packages/gallery-db/data/china-divisions/README.md)。行政名称允许维护，固定行政身份不能合并到其他地区。

新地点路径用于公开信息、搜索与筛选；旧 GeoNames 城市筛选仍按原规则匹配同一合格来源，不改变公开资格。国家/省级 ID 与人工到访成员保持原有语义。数据代表当前固定版本区划，不推断历史行政区划。
