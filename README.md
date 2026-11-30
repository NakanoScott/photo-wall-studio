# PhotoWall Studio

一款类 Adobe Lightroom 暗房风格的 **高像素零裁切照片墙排布工具**（支持原生 macOS `.app` 及 Web 浏览器版本）。

## 核心特性
- **Lightroom 暗房风格界面**：深灰无干扰画布视口、底部胶片带（Filmstrip）排序、右侧模块化参数栏。
- **零裁切精确比例排布**：完整保留每一张不同画幅照片的原始比例，外边框保持工整矩形，内部接缝均匀精准。
- **两大工作模式 × 三种画幅方向**：
  - **错落排版**（默认）：`错缝两列`、`错缝三列 / 交错画廊`、`阶梯错落 / 风车交错`，内缝错落不对齐、拒绝呆板十字网格。
  - **规整排版**：`等高分列`、`等宽分行`、`主次画册`。
  - **画幅方向**：`横向矩形 (~3:2)`、`1:1 方画幅`、`竖向画幅 (~3:4)`。
  - 当照片数量不足以凑齐 3 种不同排列方式时，界面自动给出明确提示。
- **自由调整顺序**：支持在底部胶片带拖拽调序、主画布内直接拖拽交换两张照片、反转顺序与随机排序。
- **画框、背景与间距**：内置「白色大边框」「细边框」「无边框」预设、外边框厚度与照片间距无级滑块、6 款摄影装裱色块及自定义取色 / HEX 输入。
- **最高 1 亿像素（100 MP）导出**：
  - 原生 macOS 64 位 CoreGraphics + ImageIO 硬件渲染管线，支持滑块缩限与手动输入（如 `45mp`、`24mp`、`100mp`、`1亿`），支持 **JPEG / HEIC / PNG 无损** 格式、质量调节与实时导出进度条。

## 安装与首次打开说明

前往本仓库的 **[Releases](../../releases)** 下载对应系统版本：

### macOS（Apple Silicon M 系列 + Intel Universal，macOS 13.0+）
1. 下载 `PhotoWall-Studio-v1.1.0-macOS-Universal.dmg` 并双击打开，将 **`PhotoWall Studio.app`** 拖入右侧 **`Applications`** 文件夹。
2. **首次打开提示处理**：由于未购买 Apple 付费开发者证书公证，首次打开如提示“无法验证开发者”或“已损坏”，在「终端」执行一次以下命令移除下载隔离标记后即可永久正常打开：
   ```bash
   xattr -cr "/Applications/PhotoWall Studio.app"
   ```

### Windows（Windows 10 / 11 x64，基于 Tauri v2 + WebView2）
1. 在 Releases 中任选其一：
   - **`PhotoWall-Studio-v1.1.0-Windows-x64-Portable.exe`**：单文件绿色便携版，双击即用、无需安装；
   - **`PhotoWall-Studio-v1.1.0-Windows-x64-Setup.exe`**：标准安装程序（创建开始菜单与桌面快捷方式）。
2. **首次运行提示处理**：如果 Windows SmartScreen 弹出“Windows 已保护你的电脑”，点击 **「更多信息」→「仍要运行」** 即可。

## 本地开发与自行打包
```bash
# 运行排布引擎单元测试
npm test

# 启动本地 Web 预览（http://localhost:5173）
npm run dev

# 编译 Universal 通用版 macOS .app / .dmg / .zip（需安装 Xcode Command Line Tools）
bash macos/build_app.sh --install
```
