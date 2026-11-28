# 服务器资源通道

官方数据与图片不再从 GitHub Release 读取。`dmgendfield.cloud` 是唯一维护中的资源源站；旧海外资源 URL 保留路径与查询参数，永久跳转到国内域名。

## 发布结构

- `resources/stable.json`：唯一可变的稳定通道指针，禁止缓存。
- `resources/releases/<releaseVersion>/resource-release-manifest.json`：当前版本总清单。
- 同一版本目录中的数据清单、图片清单、标准数据和 4 MB 图片分片：不可变缓存。
- 根目录 `web-data-manifest.json`、`web-image-manifest.json` 和 `data/default-local-data.json`：兼容旧页面的稳定版别名。
- `assets/images/`：移动端同源图片文件，使用图片版本查询参数并强制重新验证。

稳定指针先绑定一个总清单；总清单再用 SHA-256 绑定数据与图片清单，因此客户端不会把两个发布版本拼在一起。

## 制作资源包

从游戏原表更新资料时，先完成 [AKEData 下载、增量导入与审计](../guides/ake-data-sync.md)，再用已核对的 Share Data 和完整图库制作资源包。

本机运行 `npm run dev` 后打开：

`http://127.0.0.1:3030/#/settings/resource-packager`

选择图片目录和一份完整 Share Data。工具会：

1. 识别 `assets/images`、`images` 或直接图片根目录；
2. 只提取干员、武器、装备、Buff 正式资料库和共享排轴；
3. 校验资料中的图片引用；
4. 为数据、每张图片和图片 ZIP 计算 SHA-256；
5. 根据实际打包时的北京时间与内容根哈希生成版本号；
6. 下载一个 `dmg-resource-release-<version>.zip`。

发布 ZIP 只包含 `resource-release-manifest.json`、`data/default-local-data.json` 和一个完整图片 ZIP。把这一个文件交给 Codex 即可。

命令行提供同一套实现：

```bash
npm run resource:build -- --share-data <share.json> --images <image-directory> --output .runtime/resource-releases
npm run resource:verify -- .runtime/resource-releases/dmg-resource-release-<version>.zip
npm run resource:materialize -- --bundle .runtime/resource-releases/dmg-resource-release-<version>.zip --public public
```

发包时可用 `--notes "更新说明"` 或 `--notes-file <UTF-8文本文件>` 写入一行更新说明。说明随版本发布清单校验，桌面用户看到资料更新提示时会一起显示。

## 客户端策略

- 桌面端在「数据与更新」提供「更新并应用官方资料」和仅下载操作。确认更新并应用后，同一次操作读取最新稳定通道、校验资料、保存到 Share Data、将当前资料备份到 Local Data，再应用新版。首次安装应用官方资料，后续由用户确认。
- 桌面页复用启动时读取的稳定通道，窗口重新获得焦点时最多每十分钟再检查一次。提醒比较当前应用的资料与可校验的服务器资料版本。只重发相同资料内容时无需重复应用。
- 移动端：每次进入读取稳定通道，强制使用同一个最新数据/图片版本；标准数据下载后执行真实 SHA-256 校验。
- 国内 HTTP 移动端：Web Crypto 不可用时使用内置 SHA-256 实现，仍会完成同等内容校验。
- 图片交付：客户端逐文件核对已缓存的路径、大小和 SHA-256。图库相同则复用全部图片，纯追加时只下载新图片，发现旧图变化、删除或缓存校验失败时取完整包。完整包优先取 ZIP 分片，分片不可用时以 8 路并发下载独立图片。
- 海外兼容：Sites 不再重建资源产物；旧 `/resources/*`、`/assets/*` 与清单 URL 同路径跳转到国内源站。

## 发布与回滚

版本格式固定为 `YYYYMMDD.HHmmss.<内容哈希>`。日期和时间必须来自本次实际打包时的北京时间；Share Data 的 `exportedAt` 只作为来源记录，不得用于对外版本命名。内容根 SHA-256 继续负责完整性校验和内容判重。

资源物化后随源码提交构建国内产物，并通过国内服务器的原子目录切换上线；失败时恢复上一时间戳目录。海外 Sites 退役版本保持不变，用户 SQLite 与 Share Data 不参与静态发布。
