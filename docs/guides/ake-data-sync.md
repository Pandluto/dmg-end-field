# 用 AKEData 更新工作台资料

从当前正式包的完整 Share Data 开始。原表和导入结果保存在本机，正式资源仍按[服务器资源通道](../architecture/resource-delivery.md)打包。

## 下载原表

```sh
npm run data:ake-fetch
```

脚本默认读取 AKEData 的 `latest`，把需要的表存进 `data/ake-cache/<版本>/`。缓存文件通过来源 MD5 和可用的大小校验后复用。版本化 TableCfg 没有列进资源索引时，使用该静态文件的强 ETag 提供的 MD5。可用 `--version <版本>` 指定历史快照，或用 `--expect-version <版本>` 核对来源版本。`fetch-report.json` 列出每个文件的校验依据。

## 导入和核对

```sh
npm run data:ake-import -- <原表目录> <正式ShareData.json> <输出目录>
```

导入补充缺少的干员、武器和装备。同一份原表对同一份资料重跑，会跳过已收录项。需要更正特定条目时，用 `--refresh <ID>` 指定原表 ID 或资料库中的 ID。已有按钮尽量保留原 ID，原 M3 值留在变更过的技能说明里，更多旧值见 `changes.json`。

- `share-data-ake-<版本>.json` 是待核对的完整资料。
- `changes.json` 记录来源版本、新增项、跳过项、旧值、表驱动修正和 `needsReview`。三件套原文、无法确定落点的潜能、缺少完整技能组的干员和低星套装都可以据此定位。
- `image-plan.json` 记录新增图片相对路径、来源、大小与 MD5。将新图校验后合并进上次的完整图库，再打资源包。

战技、连携、终结技优先读取游戏展示倍率，保留展示精度。若原表中某个技能没有伤害行，先核对它是不是进入姿态或治疗等零伤害动作，再给 `scripts/data/ake-policy.json` 的 `zeroDamageAllowlist` 加具体技能 ID 和原因。需要复核的倍率或机制不能凭名称猜落点。米米诺和历史未收录的低星套装的取舍，以及原表 ID 的历史别名，也在这个文件里。管理员、骏卫的已确认修正见 `scripts/data/ake-corrections.json`。

## 审计与发包

用相同原表对正式包重跑时，用默认审计确认字节一致。要审查有意新增或修正的资料，先用演练模式生成差异清单，并逐条核对预期变化及旧排轴结果。

```sh
npm run data:ake-audit -- --ake <原表目录> --candidate <生成的ShareData.json> --published <正式ShareData.json> --timeline-baseline-root <正式源码checkout> --public-pages <公开技能页快照目录> --report <报告.json>
```

加 `--rehearsal --changes <changes.json>` 可记录故意不同的候选结果。演练允许包内容和伤害数值变化，仍检查有来源映射的逐级倍率、基础属性、旧填表 MCP 的字段结构和 28 份旧排轴能否重新计算。只导入武器、装备时也可运行演练。`--public-pages` 可用来交叉核对公开展示页，现有快照覆盖祀、明河、噗切娜和小刻。新增其他干员时，原表逐级审计照常运行。还要复核生成的按钮、技能元素、天赋、潜能、套装及原表取值，并补充该干员的公开页对照。发布资源前，确认差异及图片，按资源发包流程验证产物。
