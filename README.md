# Automotive 3D Workshop · 汽车三维交互工坊

在浏览器中探索车辆外观、座舱、灯光和机械结构的 Three.js 互动展示。项目包含 Porsche 911 RSR 积木机械模型与小米 SU7 Max 数字车型，两款车型使用独立页面和资源。

**[保时捷 911 RSR 在线演示](https://hanbuss.github.io/automotive-3d-workshop/)** · **[小米 SU7 Max 在线演示](https://hanbuss.github.io/automotive-3d-workshop/su7/)**

## 展示内容

| Porsche 911 RSR | 小米 SU7 Max |
|---|---|
| 1,657 件独立机械部件，第一人称驾驶座舱、挡位、轮速与合成声音 | 2024 首代 Max，97 个可交互总成、车漆与座舱配色预览 |
| 车门与舱盖开合、实际车灯、分阶段拆解及随机编号回装 | 前后舱及车门开合、动态尾翼、机械分解与回装 |
| 零件选择、近景观察和实际渲染图集 | 摄影棚、玻璃连廊和户外三维场景，真实地面光斑与阴影 |

两个页面均可拖动旋转、滚轮缩放，并提供桌面与移动端布局。声音需要用户操作后启用。

![Porsche 911 RSR 实际页面模型](public/gallery/exterior.webp)

![SU7 三维摄影棚](public/su7/gallery/studio.webp)

| 三维玻璃连廊 | 实际车灯照射 |
|---|---|
| ![玻璃连廊](public/su7/gallery/corridor.webp) | ![前灯照亮地面](public/su7/gallery/headlights.webp) |

## 使用方式

保时捷页面从「驾驶视角」进入座舱，`I` 启动，`Q` / `E` 换挡，`W` 加速，`S` 或空格制动。车门开合、机械拆解和驾驶输入具有状态互锁。完整操作与原有车型说明见 [Porsche 使用指南](docs/PORSCHE_GUIDE.md)。

SU7 页面左侧提供「配色／车辆／拆解／资料」。在「车辆」内选择场景、切换场景照明、近光和远光、操作前后备箱。场景照明和车灯独立控制。底部提供透视、正面、侧面和背面视角。手机控制面板位于画布下方，可以收起以扩大展示区域。

SU7 的内部结构、灯光配光和材料参数是参考重建与演示拟合。窄长窗口的室内视角会调整镜头视野以显示完整车辆。首次进入 SU7 页面需要下载约 88.5 MB 的车型文件，环境模型按选择加载。

## 技术栈与本地运行

- Three.js 0.187，WebGL 2，PBR 材质，SpotLight、RectAreaLight 和实时阴影。
- glTF / GLB 模型、形态目标和 HDR 环境反射。
- 原生 JavaScript、CSS、Web Audio，Vite 7 多页构建。
- Node.js 内置测试，GitHub Actions 构建，GitHub Pages 静态部署。

需要 Node.js 22.12+ 和支持 WebGL 2 的浏览器。

```sh
git clone https://github.com/hanbuss/automotive-3d-workshop.git
cd automotive-3d-workshop
npm ci
npm test
npm run build
npm run check:publish
npm run preview
```

本地首页为 `http://127.0.0.1:4180/`，SU7 页面为 `http://127.0.0.1:4180/su7/`。开发时使用 `npm run dev`。也可以用 `node scripts/serve.mjs` 托管 `dist/`，该服务支持目录首页和子路径前缀。

## 目录与发布范围

```text
index.html                      Porsche 首页
src/                            原有 Porsche 展示代码
su7/index.html                  SU7 展示入口
su7/src/                        SU7 浏览器展示代码
public/assets/                  原有 Porsche 资源
public/gallery/                 原有 Porsche 图集
public/su7/assets/              SU7 模型与运行清单
public/su7/environments/        三维场景与 HDR
public/su7/gallery/             SU7 实际页面截图
tests/                         展示行为回归
docs/                          使用说明、来源及发布范围
scripts/                       静态服务与发布清单检查
.github/workflows/pages.yml     测试、构建和 Pages 部署
```

仓库仅包含浏览器展示所需内容。完整制作项目、Blender 源文件、建模脚本、私人研究资料、历史验收记录、后端、数据库及凭据不在发布包内。新增 SU7 元数据已移除本机路径、私人修订说明和诊断接口。公开网页所需的前端代码和渲染模型可由浏览器下载。

精确文件清单见 [publication-allowlist.json](publication-allowlist.json)，范围说明见 [发布范围](docs/PUBLISH_SCOPE.md)。CI 在构建后检查清单、文件类型、运行元数据、模型内嵌内容和产物。构建不输出 source map。

推送 `main` 后沿用现有 GitHub Actions 工作流部署 `dist/` 到 Pages。仓库名为 `automotive-3d-workshop`，原有提交历史保留；根页面提供 Porsche 展示，SU7 位于 `/su7/`。

## 来源与使用条件

- Porsche 基础装配来自 LDraw OMR 42096-1，作者 Philippe Hurbain（Philo）。原有来源、作者署名和 CC BY 文本见 [Porsche 模型来源](docs/MODEL_SOURCES.md)、[LDraw 署名](docs/LDRAW_ATTRIBUTION.md) 和 [原有权利说明](docs/RIGHTS_REVIEW.md)。
- SU7 社区参考网格作者为 **s1657270997**，基模采用 **CC BY 4.0**，本展示完成比例、分件和材质等修改。三组反射 HDR 来自 Poly Haven，采用 **CC0**。[SU7 模型和环境来源](docs/SU7_SOURCES.md)
- 运行库的许可说明保存在 [第三方通知](public/THIRD_PARTY_NOTICES.txt)。模型、HDR 和运行库各自适用其授权条款，本仓库没有为自有应用代码与自制资产额外授予统一开源许可。

车型名称用于标识展示内容，项目为独立非官方作品，与相关品牌无隶属或赞助关系。
