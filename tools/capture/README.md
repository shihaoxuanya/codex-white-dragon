# 离线导出

在动画项目根目录运行。导出程序需要 Node.js 20 或更高版本、Playwright、Sharp、无界面 Chromium 和支持 libx264 及 AAC 的 FFmpeg。桌面启动器和动画预览不依赖这些开发工具。

```powershell
node tools/capture/render.cjs movie --out Codex-Eclipse.mp4 --fps 60
node tools/capture/render.cjs movie --width 2160 --height 1080 --out Codex-Eclipse-Wide.mp4 --fps 60
node tools/capture/render.cjs movie --width 2160 --height 1080 --start 17.6 --duration 12 --silent --crf 10 --out Codex-Eclipse-Coda.mp4
node tools/capture/render.cjs sheet --times 0.75,2.05,3.7,5.25,9.4,11.72,12.57,13.85,17.6 --out proof.png
node tools/capture/render.cjs still --time 15.85 --out poster.png
```

程序以 `?render=1` 打开本地 `animation.html`，等待 `window.filmReady`，然后按时间调用 `window.renderAt(t)` 并读取 `#frame`。主片将 `score.wav` 合入视频，最后对音视频流做一次完整解码检查。尾景不混入音轨，单独校验视频。主片最后约 0.3 秒提高编码质量，尾景用 CRF 10，减少首帧与末帧的细节变化。主片预设时长 17.6 秒，尺寸 1920 × 1080，帧率 60 fps。默认拒绝覆盖已有结果。

| 参数 | 用法 |
| --- | --- |
| `--width 1280 --height 720 --fps 30` | 快速制作低分辨率预览 |
| `--start 17.6 --duration 12 --silent` | 从主片结束处导出一轮无声尾景，不重复下一轮首帧 |
| `--png` | 使用无损 PNG 中间帧，较慢 |
| `--screen` | 截取整个网页，包括画布外的界面元素 |
| `--cols 3 --tile 480` | 指定分镜图列数和每格宽度 |
| `--replace` | 允许覆盖指定的输出文件 |
| `--edge` | 使用本机安装的 Microsoft Edge |
| `--browser "C:\path\to\chrome.exe"` | 指定 Chromium 可执行文件 |
| `--ffmpeg "C:\path\to\ffmpeg.exe"` | 手动指定 FFmpeg，也可设置 `FFMPEG` 环境变量 |

若没有指定 `--out`，结果保存在 `tools/capture/output/playwright` 文件夹。

修改镜头后需重新导出两种画幅的主片和一段共享尾景。调整 `art` 目录下的人物原画后先运行 `node tools/rig-assets.cjs` 更新离线纹理。请先备份已有成片，再按需添加 `--replace`。导出后可复查亮度变化、时间戳和连续重复帧。以下诊断需要 Python、NumPy 和 FFmpeg，浏览器测试还需要上面的 Node.js 环境。

```powershell
python tools/capture/motion.py Codex-Eclipse.mp4
python tools/capture/motion.py Codex-Eclipse-Wide.mp4
python tools/capture/motion.py Codex-Eclipse-Coda.mp4 --start 17.6
node tools/capture/continuity.cjs
python tools/capture/splice.py
node tools/launcher/browser.cjs
```

亮度差能帮助查找闪白和硬切。判断运镜是否连贯还要结合画面观察，尤其留意 3.70 秒星光与龙眼的位置、9.40 秒的曝光和 11.72 秒前后眼睛与手掌的运动方向。`continuity.cjs` 比较 17.6 秒与 29.6 秒的画面、接缝两边的运动量和两个画幅的中央区域。完整浏览器测试会实际等待一轮尾景并检查局部运动、重播、退出和减少动态效果。
