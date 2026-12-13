# 🎓 Smart Mistake Lab（智能错题本）

🌐 [English](README.en.md) | [简体中文](README.md)

一款基于 **AI 视觉识别**的多学科错题管理工具。支持**数学、物理、化学、英语、语文**五大学科，通过自动化流程简化错题整理。一键扫描本地图片文件夹，AI 自动识别题目内容并按学科分类打标签，支持详细的解答编辑、灵活的学习追踪、超时督促提醒等功能。

<div align="center">

https://github.com/user-attachments/assets/1de530cd-a875-4edb-957f-4757d01ee6d7

</div>

**核心特色**：

- 🤖 **AI 智能识别** — 自动提取题目文字、知识点标签、解题思路和难度；题目标题由用户编辑
- 📂 **学科自动分类** — 按目录结构自动识别学科，无需手动标记
- 💡 **专科知识库** — 每个学科内置 100+ 核心知识点库，物理/数学/化学另含中考考点与解题模型/易错提醒（209/50、211/169、67/43），分析更精准
- 🔍 **强大检索** — 支持关键词、标签、日期、掌握程度多维筛选
- 📌 **重点练管理** — 标记薄弱题目，自动超时督促与鼓励语生成
- 👨‍👩‍👧 **多学生账户** — 按学生隔离错题库，支持全家 AI 用量合计
- 📊 **学习数据** — 记录练习次数、掌握程度和难度评分
- 💾 **本地存储** — 错题元数据保存在 SQLite，题目及解答图片保留在图片目录
- 📚 **学科知识库问答** — 对接 [sida-agent](https://github.com/wubo0067/sida-agent)，支持教材问答、页码溯源和原图查看（详见[「知识库对接」](#-知识库对接sida-agent)）；错题可绑定知识库会话，支持可拖动缩放的浮动对话窗口
- 🗂️ **题集组题与多轮训练** — 智能快组或手动组题，逐题训练（计时、剧透遮罩、二刷巩固），支持打印练习卷（详见[「题集与训练」](#-题集与训练)）
- 📝 **作业卷 AI 整卷批改** — 上传或粘贴多页作业卷照片，AI 以初中老师视角逐题判定、逐步核查并给出扣分点与满分示范；支持人工改判、重批保留人工成果、薄弱点趋势分析与一键收入错题库（详见[「作业卷 AI 批改」](#-作业卷-ai-批改)）

## 功能概览

### 📂 学科目录分类

- **按目录自动归类** — 图片目录下的一级子目录自动识别为学科名称（如 `数学/` `物理/`），无需手动标记
- **学科专属 AI 分析** — 分析时自动使用对应学科的知识点列表生成标签，分析结果更精准
- **分类统计** — 错题库页面按学科页签展示，每学科独立计数，一目了然
- **预设顺序** — 学科页签按 数学 → 物理 → 化学 → 英语 → 语文 排序，未分类图片固定在末尾

### 核心功能

- **📂 目录扫描** — 指定本地图片文件夹，程序自动扫描 jpg / png / gif / webp / bmp 图片，按学科分组展示
- **🔄 索引状态追踪** — 自动判断每张图片是否已被索引，区分"已索引"和"待索引"
- **🔃 刷新扫描** — 在文件夹中加入新图片后，点击刷新按钮即可发现未索引的新图片
- **🤖 AI 分析** — 点击未索引图片，调用大模型提取题目文字、解题思路、知识点标签和难度；标题由用户编辑
- **📝 题目内容提取** — AI 自动从图片中提取题目的题干文字，独立保存为"题目内容"字段，便于复习和搜索
- **🏷️ 标签编辑** — 支持标签的**增加、删除、修改**（双击标签进入编辑模式）
- **🔍 错题库检索** — 按学科切换、按知识点标签筛选、按掌握程度筛选、按关键词搜索已索引的错题（搜索范围包括标题、题目内容、标签、备注），支持日期范围筛选
- **📅 日期视图分组** — 错题库支持按日 / 周 / 月切换分组展示，方便按时间回顾和对比
- **📌 重点练专区** — 独立页面管理重点练题目，默认每学科最多 10 道（可在配置页调整），支持超时提醒和红框高亮
- **🔎 找相似题** — 从题库题目或粘贴的题干查找相似题，可选用文本模型进行语义精排
- **💾 本地数据库** — 图片文件保留在原始目录，元数据存储在 SQLite 数据库中

### 解答功能

- **✏️ 解答编辑** — 每道错题可独立编辑解答/解析，支持纯文本输入
- **🖼️ 图片粘贴** — 在解答区域可直接粘贴（Ctrl+V）剪贴板中的解题图片
- **📎 图片上传** — 点击上传按钮从本地选择解题图片
- **🖼️ 双击查看原图** — 解答缩略图支持双击放大预览，点击遮罩/关闭按钮/Esc 关闭
- **🗑️ 图片删除** — 每个解题图片右上角有删除按钮，可单独移除
- **💾 自动保存** — 解答文本和图片变更后自动保存，无需手动点击保存按钮
- **📸 图片命名规范** — 解答图片自动按 `{原文件名}_sol_{序号}.{扩展名}` 规范命名

### 删除管理

- **🗑️ 仅移除索引** — 只删除错题库中的索引记录，保留原题图片和解答图片等资源，之后可重新索引
- **⚠️ 彻底删除** — 同时删除索引记录、原题图片、解答图片等所有关联资源，不可恢复
- **删除确认弹窗** — 每次删除操作前弹出确认弹窗，明确选择删除方式，防止误操作

### 学习追踪

- **📊 掌握程度** — 每道错题可标记掌握程度（已掌握 / 不熟悉 / 继续练习）
- **⭐ 难度评分** — 每道错题可设置 1–5 星难度（1=简单，5=困难，默认 3），在卡片和详情页直观展示
- **🔄 练习计数** — 自动记录每道错题的练习次数
- **⏰ 最近练习** — 记录最近一次练习的时间
- **📌 重点练管理** — 可将题目标记为重点练，默认每学科最多 10 道（上限可配置）；超过设置的未练习时长后，会在重点练页面显示提醒，并用红色边框高亮
- **📝 备注笔记** — 每道错题可添加自由文本备注

### 📌 重点练使用

1. 在错题卡片详情弹窗中点击 **设为重点练**，即可把当前题目加入重点练列表。
2. 顶部切换到 **重点练** 页面，可以集中查看当前标记的题目，页面会显示重点练数量和超时提醒。
3. 当重点练题目长时间没有练习时，页面会显示督促横幅，并用红色边框高亮相关题目，方便优先处理。
4. 每学科的重点练数量上限可在配置页调整，默认是 10 道；如果不再需要，回到详情页点击 **取消重点练** 即可移除。
5. 重点练页面中的卡片会沿用错题卡片的基础信息，同时额外突出显示超时状态和未练习时长。

### 👥 多学生账户（多人模式）

适合家庭有多个学生的场景：每个学生拥有**完全独立**的错题库、重点练、图片目录配置与 AI Token 统计，数据按人分库存放、互不可见。

- **🎒 学生切换器** — 页面顶部标题旁下拉框一键切换当前学生，切换后所有页面数据自动重载
- **🗂️ 一人一库** — 每个学生对应独立的 SQLite 库文件（`server/data_s<id>.db`），错题、标签、解答、练习记录完全隔离
- **⚙️ 独立配置** — 图片目录、重点练超时阈值等配置按学生独立保存，各学生可指向各自的图片文件夹
- **➕ 学生管理** — 配置页支持添加、重命名、删除学生；删除会一并清除该学生的专属库（图片文件保留），最后一个学生不可删除
- **📊 全家合计** — AI Token 统计支持「当前学生 / 全家合计」两种视图，全家视图展示所有学生的消耗合计及各学生分项
- **🔒 零迁移兼容** — 升级后原有 `data.db` 自动登记为「默认」学生，历史数据无需任何迁移
- **🌐 多设备共享** — 学生身份随请求自动携带（请求头 / 查询参数），多台设备访问同一后端时各自记住当前学生

> ⚠️ 当前为家庭内共享模式，切换学生无需密码，请在可信的局域网环境中使用。

### 🗂️ 题集与训练

将零散错题组成**题集**，进入沉浸式训练模式逐题作答，适合考前集中刷错题。

- **📝 组题方式** — 手动从错题库勾选入集，或用**智能快组**按学科、题数、掌握度、难度区间、优先策略（久未练 / 少练 / 难题 / 随机）和知识点一键抽取，可「换一批」或逐题移出
- **📚 题集管理** — 题集支持重命名、备注、增删条目与上下调整顺序；条目对应的图片文件缺失时可一键清理失效项
- **🎯 逐题训练** — 训练页只显示当前题目，计时器记录总用时（可暂停/隐藏），并自动定期保存用时；答案与解析默认被**剧透遮罩**盖住，先独立思考再按需展开提示、AI 解析或问知识库
- **📈 多轮会话** — 每个题集按轮次记录会话，逐题标记「✅ 已做对 / 🔁 仍需巩固」并同步掌握度，中途退出自动恢复本轮进度；结算后展示做对 / 仍需巩固 / 用时统计
- **🔁 二刷巩固** — 结算页与总览页均可一键将本轮错题生成新的「二刷」题集，开启下一轮针对性训练
- **🖨️ 打印练习卷** — 题集可生成「纯题训练卷」（作答留白可调紧凑/正常/宽松）或「含解析版」A4 练习卷，直接打印或另存为 PDF，适合线下笔头练习

### 💬 错题绑定知识库会话

错题与知识库对话可以**双向打通**，复习时随时把「学」和「练」结合起来。

- **🔗 会话关联** — 在错题详情或训练页打开知识库对话时，新发起的会话会自动关联到当前错题；下次打开同一错题，可在会话下拉框的「本题关联会话」分组中直接回看并续聊（后端也提供解绑接口）
- **🪟 浮动对话窗口** — 知识库对话以浮动小窗展示，支持自由拖动、左右停靠、拉伸缩放与位置记忆（可一键恢复默认），可边看错题边提问
- **📎 附带本题背景** — 开启「附带本题背景」后，**新对话的首轮**会自动把当前错题的学科、标签与题干摘要附在消息中，让回答更贴合本题；也可关闭以纯查教材概念
- **✨ 训练页问知识库** — 题集训练页新增「问知识库」入口，与思路提示、AI 解析并列按需展开，与剧透遮罩互不冲突

### 📝 作业卷 AI 批改

把整份作业卷（多页照片）交给 AI 以**初中一线阅卷老师**的视角统一批改，产出逐题判定、逐步核查、扣分点与满分示范，并可直接把错题框选收入错题库。

- **📤 多页上传与粘贴** — 支持拖拽/选择文件与 **Ctrl+V 连续粘贴**截图，单卷最多 20 页；上传前自动压缩（长边 ≤ 2200px）并可逐页 90° 旋转纠正方向
- **👩‍🏫 整卷联合批改** — 复用「图片识别」视觉模型配置，按页分批送检并把上一批末尾题目作为上下文，避免跨页大题断裂或题号重复；整卷题号自动去重（跨页重号追加「第X页」标注）
- **✅ 四态判定** — 每题判定为 `correct` / `partial` / `wrong` / `blank`，区分选择题 / 填空题 / 解答题；解答题**逐行核查步骤**（`step_checks`），列出全部扣分点（`deduction_points`）并给出规范满分示范（`model_solution`）
- **💬 整卷评语** — 老师口吻的三段式评语（亮点肯定 / 核心失分点 / 提分建议），多批合并时按页码区间分段
- **🖼️ 双栏对照复核** — 详情页左侧原图（可旋转、可切换「本页 / 整卷」范围、按题型或只看错题筛选），右侧逐题卡片；点击题目自动定位到对应页
- **✍️ 人工改判与备注** — 任意题可人工改判（correct / partial / wrong / blank）并写老师备注，正确率即时重算（半对按 0.5 计分）
- **🔁 重批保留人工成果** — 「重新批改」时保留已有人工判定、老师备注与「已入错题库」标记，即使 AI 输出的题号被去重重排也不会丢失
- **✂️ 框选裁图入库** — 在原图上拖框裁剪错题区域（或直接用整页），一键收入错题库；重复导入自动幂等提示
- **📊 历史趋势与薄弱点** — 统计试卷数、总题数、按题数加权的综合正确率与卷均正确率、历次正确率趋势（点击柱子回看该卷）、题型得分对比与高频薄弱知识点 Top 12
- **🗂️ 独立归档** — 作业卷原图归档到独立目录（默认 `server/homework_papers/<学生库名>/<科目>/`，可在配置页自定义），与错题扫描目录完全隔离；删除试卷时可选择是否连同图片一起删除
- **🔒 安全与限流** — 图片按 PNG / JPEG / WebP magic bytes 校验（拒绝伪造扩展名与非白名单格式），限制 20 页 / 单图 15MB / 边长 10000px；路径访问做 realpath 归一化校验防止目录穿越；同一试卷并发批改返回 409

## 📚 知识库对接（sida-agent）

除了管理「学生自己拍下来的错题」，本应用还内置了一个**学科知识库**页签，对接独立的
开源项目 **[wubo0067/sida-agent：中学理科全科知识库问答 Agent](https://github.com/wubo0067/sida-agent)**。
sida-agent 把初中**物理 / 化学 / 数学**教材 / 讲义 PDF 用视觉大模型提取、再用推理大模型
结构化抽取，沉淀为「知识图谱 + 向量库」双库，能对学生提问生成**可溯源到教材页码**的分层讲解。

错题本负责「练」（整理、复习自己的错题），sida-agent 负责「学」（讲解知识点、查公式、看教材原图），
两者互补：遇到不会的知识点，直接在错题本里问知识库，答案能贴出对应教材原图。

### 功能特点

- **💬 多轮对话问答** — 知识库页的「对话」子页可与 sida-agent 连续追问，会话按 `thread_id` 持久化，历史会话可回看续聊；回答经 SSE 逐字流式输出，并可折叠查看模型的「思考过程」。
- **🧮 公式与来源标注** — 回答中的 LaTeX 公式（`$...$` / `$$...$$`）由 KaTeX 渲染，讲解末尾标注「（见《教材名》第 X 页）」，可溯源到具体教材页码。
- **🖼️ 教材原图缩略图行** — 回答关联的教材整页原图会以**一行缩略图**展示在聊天最末，点击任意图即可**放大原图并左右翻页**（箭头按钮 / 键盘 ← / →，支持滚轮缩放、拖拽、1:1），电路图 / 几何图 / 实验装置图不再只靠文字转写。
- **📂 教材清单** — 「教材」子页展示已导入知识库的所有教材（名称 + `pdf_id`）。
- **📥 教材导入（建库）** — 「导入」子页点「选择文件」逐级浏览本机目录挑出教材 PDF（也可直接粘贴绝对路径），再填页码区间与学科即可建库；提交前先做**只读「规模预估」**（0 模型调用，统计将新增多少次视觉 / 推理调用），确认后才真正跑；建库经 SSE 实时展示逐页 / 逐子块进度与真实 token 消耗，支持断点续跑与任务历史回看。
- **🔗 同源代理、零跨域** — 前端统一请求本应用后端的 `/api/agent/*`，由后端用 httpx 转发到 sida-agent 服务，改配置即时生效、不依赖上游 CORS。

### 如何配置

1. **启动 sida-agent 服务**（独立项目，需单独准备其 Python 环境）。在 `sida-agent` 目录下执行：

   ```bash
   uv run python main.py --stage serve --host 127.0.0.1 --port 6173
   ```

   > 若尚未建库，可先用 `--stage build` 灌入教材 PDF，或直接在本应用「知识库 → 导入」子页操作。
   > sida-agent 自身的安装、`.env`（视觉 / 推理模型 Key）、建库细节请见其
   > [项目 README](https://github.com/wubo0067/sida-agent)。

2. **在本应用中填写服务地址**：进入 **配置&统计** 页面 → **知识库服务（sida-agent）** 区块，填写：

   | 字段        | 默认值          | 说明                                              |
   | --------- | ------------ | ----------------------------------------------- |
   | 服务地址 Host | `127.0.0.1`  | sida-agent 监听地址；局域网访问可填 `http://192.168.1.10` 等 |
   | 端口 Port   | `6173`       | sida-agent `--port` 指定的端口                      |

   点击 **保存配置**（保存后会自动测连），或点 **测试连接** 手动验证。连接成功会显示
   「✅ 连接成功 · 图谱 N 节点 / 向量 M 条」。

   > 📌 该配置为**全局配置**（存于 `server/students.db` 的 `global_config` 表），对所有学生共享、
   > 修改后即时生效，无需重启后端。

3. **开始使用**：顶部切换到 **知识库** 页签，在「对话」子页新建会话并向知识库提问，或在「导入」子页灌入新教材。

### 代理接口一览

本应用后端（`server/server.py`）将以下 `/api/agent/*` 端点转发到 sida-agent 的对应 HTTP API：

| 方法     | 路径                                       | 说明                              |
| ------ | ---------------------------------------- | ------------------------------- |
| GET    | `/api/agent/health`                      | 连通性测试（图谱 / 向量规模）                |
| GET    | `/api/agent/books`                       | 已入库教材清单                         |
| GET    | `/api/agent/chat/sessions?limit=&offset=` | 会话清单（透传分页到 sida-agent，SQL 层分批；响应含 `total`/`has_more`） |
| POST   | `/api/agent/chat/sessions`               | 新建会话（返回 `thread_id`）           |
| GET    | `/api/agent/chat/sessions/{id}`          | 某会话的历史消息快照                      |
| POST   | `/api/agent/chat/sessions/{id}/messages` | 发一轮提问，SSE 流式透传（token / reasoning / result） |
| POST   | `/api/agent/build/estimate`              | 建库规模预估（只读、0 模型调用）               |
| POST   | `/api/agent/build`                       | 提交建库任务（存在新调用时 409 返回预估待确认）      |
| GET    | `/api/agent/build/tasks`                 | 建库任务历史                          |
| GET    | `/api/agent/build/tasks/{id}`            | 单个建库任务状态                        |
| GET    | `/api/agent/build/tasks/{id}/events`     | 建库进度 SSE（逐页 / 逐子块）              |

> 📂 另有两个**本机文件浏览**接口（不经过 sida-agent）：`GET /api/fs/roots` 列出可用盘符 / 主目录，
> `GET /api/fs/list?path=<绝对路径>` 列出该目录下的子目录与 PDF 文件。导入页的「选择文件」控件靠它们
> 弥补浏览器无法获取本地文件绝对路径的限制；仅返回名称 / 路径 / 大小，不读取文件内容，适合本地或可信局域网使用。

> ⚠️ **常见问题**：知识库页显示「无法连接 sida-agent 知识库服务」时，请先确认步骤 1 的服务已启动、
> Host / Port 与实际监听一致，再点「测试连接」重试。教材原图缩略图加载不出来，通常是
> sida-agent 未开启 `--stage serve` 的静态图片挂载（`/pdf_images`），或其 `.env` 未配置对外可访问的图片基址。

## 架构概览

```mermaid
graph TD
    subgraph Frontend[前端层 - React & Vite]
        UI[UI 组件: mistake-notebook.jsx]
        HWUI[作业卷批改: HomeworkGradingTab / HomeworkCropImportModal]
        State[状态管理: React Hooks]
    end

    subgraph API_Gateway[后端 API 层 - FastAPI]
        API[API 路由: server.py]
        Middleware[学生上下文中间件: StudentContextMiddleware]
        Proxy[知识库代理: Sida-Agent Proxy]
    end

    subgraph Business_Logic[业务逻辑层 - Python]
        DB_Layer[数据持久化: db.py]
        LLM_Logic[AI 交互逻辑: llm.py]
        Grade_Logic[作业卷批改: grading.py]
        Sim_Logic[相似度检索: similar.py]
        Path_Logic[路径安全处理: path_resolver.py]
    end

    subgraph Data_Storage[数据存储层]
        RegDB[(学生注册表: students.db)]
        GlobalCfg[(全局配置: global_config)]
        StudentDB[(学生专属库: data_s*.db)]
        Images[题目图片资源库]
        HWImages[作业卷原图归档: homework_papers/]
    end

    subgraph External_Services[外部服务]
        LLM_API[LLM API: OpenAI/Anthropic/DeepSeek/Ollama]
        SidaAgent[Sida-Agent 知识库服务]
    end

    UI <-->|HTTP/JSON| API
    HWUI <-->|HTTP/JSON| API
    API --> Middleware
    Middleware --> DB_Layer
    API --> Proxy
    API --> LLM_Logic
    API --> Grade_Logic
    API --> Sim_Logic
    API --> Path_Logic
    Grade_Logic --> LLM_Logic
    DB_Layer --> RegDB
    DB_Layer --> GlobalCfg
    DB_Layer --> StudentDB
    Path_Logic --> Images
    Path_Logic --> HWImages
    LLM_Logic <-->|HTTP/JSON| LLM_API
    Proxy <-->|HTTP/JSON| SidaAgent
```

- **学科目录**：图片目录下的**一级子目录**自动识别为学科名，AI 分析时使用对应学科的知识点列表
- **后端 API 层**：FastAPI 路由处理请求；学生上下文中间件将数据请求路由到当前学生的独立数据库；知识库代理通过 HTTP/JSON 转发到 sida-agent
- **业务逻辑层**：`db.py` 管理持久化，`llm.py` 管理 AI 调用与学科专用 Prompt，`grading.py` 负责作业卷多页联合批改（Prompt 构建、分批送检、响应解析、题号去重、错误脱敏），`similar.py` 执行相似题检索，`path_resolver.py` 处理图片路径
- **外部服务**：**重要的学科知识库由 sida-agent 提供**，后端知识库代理通过 HTTP/JSON 连接 sida-agent，为学生提供教材知识问答、知识检索、页码溯源和教材原图查看；此外，`llm.py` 调用 OpenAI、Anthropic、DeepSeek、Ollama 等 LLM API，负责错题分析等 AI 能力
- **数据存储层**：`students.db` 保存学生注册表和全局配置，`data_s*.db` 按学生隔离错题数据，图片资源保留在配置的图片目录；作业卷原图单独归档到 `server/homework_papers/`（可配置），与错题扫描目录隔离
- **前端**：只负责界面展示与用户交互，不含任何 AI 或 API Key 逻辑
- **Vite 代理**：将 `/api` 请求转发到后端（开发环境免跨域）
- **多学生路由**：`students.db` 只存学生名单；每个请求由中间件按 `X-Student-Id` 头（或 `?sid=` 参数）路由到对应学生的 SQLite 库，并发请求互不串库

## 技术栈

| 层     | 技术                                                            |
| ----- | ------------------------------------------------------------- |
| 前端框架  | React 19 + Vite 7                                             |
| 图标库   | Lucide React                                                  |
| 后端    | Python FastAPI + Uvicorn                                      |
| AI 交互 | Python httpx（`server/llm.py`）                                 |
| 作业卷批改 | Python httpx（`server/grading.py`，复用视觉模型配置与三协议适配）  |
| 日志    | Python logging + RotatingFileHandler（`server/log.py`）         |
| 数据库   | SQLite（通过 Python sqlite3）                                     |
| AI 接口 | 支持图片输入的 OpenAI Chat Completions / Anthropic Messages / Ollama（含 Atomic Chat、LM Studio 等本地 OpenAI 兼容服务） |

## 🚀 快速开始

### 前置要求

| 组件      | 版本要求   | 说明                                |
| ------- | ------ | --------------------------------- |
| Node.js | ≥ 20.19（或 ≥ 22.12） | Vite 7 前端构建和运行；Node 20 需至少 20.19 |
| npm     | ≥ 9    | 前端包管理                             |
| Python  | ≥ 3.10 | 后端服务（由 uv 自动管理）                   |
| uv      | 最新     | Python 包管理器与虚拟环境管理（推荐）            |
| AI 服务   | —      | OpenAI/Claude/Ollama/Atomic Chat 等支持图片输入的模型服务 |

### 安装 uv

项目后端使用 [uv](https://docs.astral.sh/uv/) 管理 Python 虚拟环境与依赖。**未安装 uv 时，请先按操作系统安装**：

#### Windows (PowerShell)

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

#### macOS / Linux

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

安装完成后**重新打开一个终端**，执行 `uv --version` 验证安装成功。

> 其他安装方式（`pip install uv`、`pipx install uv`、`winget install astral-sh.uv`、`scoop install uv` 等）详见 [uv 官方安装文档](https://docs.astral.sh/uv/getting-started/installation/)。

### 第 1 步：克隆项目并初始化依赖

```bash
# 克隆项目
git clone https://github.com/wubo0067/Smart-Mistake-Lab.git
cd Smart-Mistake-Lab

# 初始化前端依赖（生成 node_modules/）
npm install

# 初始化后端依赖：uv sync 会自动创建 server/.venv 虚拟环境，
# 并按 server/pyproject.toml 安装全部 Python 依赖（fastapi / uvicorn / httpx / python-dotenv）
cd server
uv sync
cd ..
```

**依赖初始化说明**：

- **前端**：`npm install` 依据根目录 `package.json` 安装 React / Vite 等前端依赖。
- **后端**：`uv sync` 依据 `server/pyproject.toml` 自动创建 `server/.venv` 虚拟环境并安装依赖；首次运行会下载 Python 运行时与依赖包，请保持网络畅通。
- 后续启动统一使用 `uv run python server.py`（一键脚本 `start.ps1` / `start.bat` / `start.sh` 内部也是调用 uv），**无需手动激活虚拟环境**。
- 若依赖清单有更新（如拉取了新代码），重新执行 `uv sync` 即可同步安装。

请确保在执行 `npm run dev` 时当前目录是 Smart-Mistake-Lab（包含 `package.json` 的目录），否则 npm 会启动失败。

### 第 2 步：配置 AI 服务

在项目根目录创建或编辑 `.env` 文件，配置两套 AI 服务参数（所有密钥仅保存在 `.env`）：

```env
# ---- 图片题目提取配置（视觉模型，必须支持图片输入）----
IMAGE_ANALYSIS_AI_API_URL=http://localhost:11434
IMAGE_ANALYSIS_AI_MODEL=llava
IMAGE_ANALYSIS_API_KEY=sk-your-image-analysis-api-key

# ---- 解题分析配置（文本模型，无需图片输入）----
PROBLEM_AI_API_URL=http://localhost:11434
PROBLEM_API_MODEL=qwen2.5
PROBLEM_API_KEY=sk-your-problem-analysis-api-key
```

> 📌 **重要**：
>
> - **图片题目提取模型**（`IMAGE_ANALYSIS_*`）**必须支持图片输入**（如 GPT-4 Vision、Claude、LLaVA）。
> - **解题分析模型**（`PROBLEM_*`）只需支持文本输入即可，可选用更便宜或更擅长结构化输出的模型。
> - 不同 AI 服务的配置格式详见[「AI 配置（.env）」](#ai-配置env)部分。

### 第 3 步：一键启动（推荐）

项目提供脚本自动启动前后端服务。根据你的操作系统选择对应脚本：

#### Windows (PowerShell)

```powershell
.\start.ps1
```

#### Windows (命令提示符)

```cmd
start.bat
```

#### Linux / macOS

```bash
chmod +x start.sh
./start.sh
```

启动前请先安装 Node.js、npm 和 uv，并按所用脚本准备依赖。各脚本行为并不完全相同：`start.sh` 会检测 Node.js/uv，并在缺少 `node_modules` 或后端虚拟环境时安装依赖；`start.bat` 会检测 Node.js 并尝试安装缺失依赖；`start.ps1` 不会自动检测或安装依赖。后端默认端口为 8765，前端默认端口为 5173。

启动完成后，在浏览器打开 **`http://127.0.0.1:5173`** 即可使用。

#### 高级启动选项

指定 IP 地址（局域网访问）：

```powershell
# Windows PowerShell
.\start.ps1 --ip 192.168.1.10

# Windows CMD
start.bat --ip 192.168.1.10

# Linux/macOS
./start.sh --ip 192.168.1.10
```

脚本参数支持情况：

| 参数 | PowerShell (`start.ps1`) | Linux/macOS (`start.sh`) | Windows CMD (`start.bat`) |
| --- | --- | --- | --- |
| `--ip <地址>` | 支持 | 支持 | 支持 |
| `--no-frontend`（仅启动后端） | 支持 | 支持 | 不支持 |
| `--no-backend`（仅启动前端） | 支持 | 支持 | 不支持 |
| `--port <端口>` | 不支持 | 不支持 | 不支持 |

后端可通过 `cd server` 后执行 `uv run python server.py --port <端口>` 单独指定监听端口；此时还需相应调整 `vite.config.js` 中的 API 代理目标。`--ip` 应填写本机网卡地址，而不是网关地址。

### 第 4 步：手动启动（开发调试）

如果需要分别启动前后端进行开发调试：

```bash
# 终端 1：启动后端 (http://127.0.0.1:8765)
cd server
uv run python server.py

# 终端 2：启动前端 (http://localhost:5173) — 新开一个终端
npm run dev
```

Vite 开发服务器会自动将 `/api` 请求代理到后端，避免跨域问题。

### 生产部署

#### 构建前端

```bash
npm run build      # 输出到 dist/ 目录
npm run preview    # 在本地预览生产构建
```

#### 部署要点

1. **后端服务**：确保后端持续运行（建议用 systemd/supervisor 等进程管理）
2. **反向代理**：配置 Nginx/Apache 将 `/api` 请求转发到后端
3. **HTTPS**：生产环境建议配置 SSL/TLS 证书
4. **环境变量**：在服务器上配置 `.env` 文件中的 AI 服务参数

**Nginx 配置示例**：

```nginx
server {
    listen 80;
    server_name example.com;

    # 前端静态文件
    location / {
        root /path/to/dist;
        try_files $uri $uri/ /index.html;
    }

    # API 代理
    location /api {
        proxy_pass http://127.0.0.1:8765;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

## 配置说明

### 图片目录配置（学科分类）

在应用的 **配置** 页面设置本地存放错题图片的文件夹路径，例如：

```
C:\Users\me\Pictures\错题
```

目录配置保存在后端 SQLite 数据库中，重启后依然生效。**多学生模式下，该配置按学生独立保存**，不同学生可指向各自的图片目录。

同一页面还可以设置 **重点练超时阈值**，用于控制重点练题目多久未练习后触发督促提醒，默认是 48 小时。

**学科分类约定**：图片目录下的**第一级子目录名**自动识别为学科名称。建议按以下结构组织：

```
C:\Users\me\Pictures\错题\
├── 数学\          ← 自动归类为"数学"
│   ├── 01-三角形\
│   │   ├── 错题1.jpg
│   │   └── 错题2.png
│   └── 02-函数\
│       └── 错题3.jpg
├── 物理\          ← 自动归类为"物理"
│   └── 错题4.jpg
├── 化学\          ← 自动归类为"化学"
├── 英语\          ← 自动归类为"英语"
├── 语文\          ← 自动归类为"语文"
├── 未分类的题.png  ← 归类为"未分类"
└── 封面.jpg       ← 归类为"未分类"
```

> 深层子目录（如 `数学/01-三角形/`）不会产生独立学科，其图片归到一级子目录对应的学科。

### 作业卷目录配置（作业卷批改）

在 **配置** 页面还可以设置 **作业卷目录路径**（留空则自动使用默认隔离目录 `server/homework_papers/<学生库名>/`）。

- 作业卷原图按 `<作业卷目录>/<科目>/<日期_paperId_标题>/` 归档，**与错题扫描目录完全隔离**，不会被「扫描」页面当作错题图片索引
- 该配置同样**按学生独立保存**，不同学生可指向各自的作业卷文件夹
- 切换目录后，历史作业卷仍会尝试从旧目录及历史目录记录中定位原图
- `server/homework_papers/` 已加入 `.gitignore`，上传的学生作业照片不会被误提交到仓库

### AI 配置（.env）

AI 参数由后端服务统一管理，通过 `Smart-Mistake-Lab/` 根目录下的 `.env` 文件配置（后端启动时会自动加载，见 `server/server.py`）。系统使用**两套独立配置**，分别用于不同的 AI 任务：

```env
# ---- 图片题目提取配置（视觉模型，必须支持图片输入）----
IMAGE_ANALYSIS_AI_API_URL=https://your-vision-model-host/v1/chat/completions
IMAGE_ANALYSIS_AI_MODEL=your-vision-model
IMAGE_ANALYSIS_API_KEY=sk-your-image-analysis-api-key

# ---- 解题分析配置（文本模型，无需图片输入）----
PROBLEM_AI_API_URL=https://your-text-model-host/v1/chat/completions
PROBLEM_API_MODEL=your-text-model
PROBLEM_API_KEY=sk-your-problem-analysis-api-key

# ---- 通用配置（两套 AI 共用，可选）----
# AI_TIMEOUT=120              # 单次 AI 请求超时（秒），默认 120
# AI_MAX_TOKENS=4096           # 最大输出 token 数，默认 4096
```

> 所有 LLM 配置（URL / 模型名 / API Key）仅存于 `.env`，不会暴露到浏览器端，也不会写入数据库。修改后需重启后端服务（重新运行启动脚本，或手动执行 `uv run python server.py`）。

> 📝 **作业卷批改复用「图片题目提取」这组视觉模型配置**（`IMAGE_ANALYSIS_*`），无需额外配置；批改时会自动把超时提升到至少 180 秒、输出上限提升到至少 6144 token，以容纳整卷 JSON 输出。

#### 配置项说明

| 变量                          |  必填 |   默认值  | 说明                                                    |
| --------------------------- | :-: | :----: | ----------------------------------------------------- |
| `IMAGE_ANALYSIS_AI_API_URL` |  ✅  |    —   | 图片题目提取服务地址（视觉模型）                                      |
| `IMAGE_ANALYSIS_AI_MODEL`   |  ✅  |    —   | 图片题目提取使用的模型名                                          |
| `IMAGE_ANALYSIS_API_KEY`    | 视服务 |    —   | 图片题目提取 API Key（Ollama 可留空）                            |
| `PROBLEM_AI_API_URL`        |  ✅  |    —   | 解题分析服务地址（文本模型）                                        |
| `PROBLEM_API_MODEL`         |  ✅  |    —   | 解题分析使用的模型名                                            |
| `PROBLEM_API_KEY`           | 视服务 |    —   | 解题分析 API Key（Ollama 可留空）                              |
| `AI_TIMEOUT`                |  否  |  `120` | 单次 AI 请求超时（秒）                                         |
| `AI_MAX_TOKENS`             |  否  | `4096` | 模型最大输出 token 数；若分析结果被截断（日志出现 `max_tokens` 截断提示），可调大此值 |
| `AI_PROTOCOL`               |  否  | `auto` | 协议判定覆盖：`auto`/`openai`/`ollama`/`anthropic`。仅在地址语义不明时生效（见下方「支持的 AI 接口格式」） |

职责说明：

- **图片题目提取**（`IMAGE_ANALYSIS_*`）：从错题图片中提取完整题目内容，所用模型**必须支持视觉输入**。
- **解题分析**（`PROBLEM_*`）：基于题目文本生成解题思路（summary）、知识点标签（tags）和难度（difficulty），以及**重点练鼓励语**，所用模型只需支持文本输入。

#### 常见模型配置示例

**OpenAI 兼容服务（GPT-4o / Qwen / GLM / 硅基流动 / vLLM 等）**：

```env
IMAGE_ANALYSIS_AI_API_URL=https://api.openai.com/v1/chat/completions
IMAGE_ANALYSIS_AI_MODEL=gpt-4o
IMAGE_ANALYSIS_API_KEY=sk-xxxxxxxx

PROBLEM_AI_API_URL=https://api.openai.com/v1/chat/completions
PROBLEM_API_MODEL=gpt-4o-mini
PROBLEM_API_KEY=sk-xxxxxxxx
```

**DeepSeek**：

```env
PROBLEM_AI_API_URL=https://api.deepseek.com
PROBLEM_API_MODEL=deepseek-flash
PROBLEM_API_KEY=sk-xxxxxxxx
```

**Anthropic Claude（视觉 + 文本）**：

```env
IMAGE_ANALYSIS_AI_API_URL=https://api.anthropic.com/v1/messages
IMAGE_ANALYSIS_AI_MODEL=claude-sonnet-4-20250514
IMAGE_ANALYSIS_API_KEY=sk-ant-xxxxxxxx

PROBLEM_AI_API_URL=https://api.anthropic.com/v1/messages
PROBLEM_API_MODEL=claude-sonnet-4-20250514
PROBLEM_API_KEY=sk-ant-xxxxxxxx
```

**Ollama 本地部署（无需 API Key）**：

```env
IMAGE_ANALYSIS_AI_API_URL=http://localhost:11434
IMAGE_ANALYSIS_AI_MODEL=qwen3.6-flash

PROBLEM_AI_API_URL=http://localhost:11434
PROBLEM_API_MODEL=deepseek-v4-flash

# 请求超时（秒），默认 120。本地模型处理图片可能需要更长时间
AI_TIMEOUT=600

# 最大输出 token 数量。分析只输出一个 JSON（content 复制题目 + summary + tags），
# 一般 1500 token 内足够；但 DeepSeek 等推理模型（deepseek-v4-flash）会把大部分
# token 消耗在 reasoning_content 推理过程上，若 max_tokens 太小会在推理中途被截断
# （finish_reason=length），导致 content 字段为空、最终 JSON 缺失。因此这里调大。
# 若使用 8K 上下文的本地小模型，请按需调小（如 4096）。
AI_MAX_TOKENS=32768
```

**Atomic Chat / LM Studio 等本地 OpenAI 兼容服务（无需 API Key）**：

这类服务虽然是本机地址，但走的是 OpenAI 兼容协议（Base URL 形如 `http://127.0.0.1:1337/v1`），
不是 Ollama 原生协议，填写时请**保留 `/v1` 后缀**：

```env
# Atomic Chat 本地服务（默认端口 1337）
IMAGE_ANALYSIS_AI_API_URL=http://127.0.0.1:1337/v1
IMAGE_ANALYSIS_AI_MODEL=qwen3.8:27b

PROBLEM_AI_API_URL=http://127.0.0.1:1337/v1
PROBLEM_API_MODEL=deepseek-r1:7b

# 请求超时（秒），本地模型处理图片可能较慢
AI_TIMEOUT=600
AI_MAX_TOKENS=32768
```

> 如果只填写不带 `/v1` 的裸地址（如 `http://127.0.0.1:1337`），或服务使用了其他端口，
> 可通过 `AI_PROTOCOL=openai` 显式指定协议，程序会按 OpenAI 兼容格式补全 `/v1/chat/completions`。

### 支持的 AI 接口格式

| 格式                               | 鉴权方式                              | 适用服务                                     |
| -------------------------------- | --------------------------------- | ---------------------------------------- |
| OpenAI 兼容 `/v1/chat/completions` | `Authorization: Bearer`（可留空）      | 支持图片输入的 OpenAI 兼容模型服务，含 Atomic Chat / LM Studio 等本地服务 |
| Anthropic `/v1/messages`         | `x-api-key` + `anthropic-version` | 支持图片输入的 Claude 模型服务                      |
| Ollama `/api/chat`               | 无                                 | 本地 Ollama 服务（如 `http://localhost:11434`） |

程序会根据接口 URL 自动判断请求格式，规则如下（命中即止）：

1. URL 中显式写出接口路径：`/v1/messages` → Anthropic；`/api/chat` → Ollama；`/chat/completions` → OpenAI 兼容。
2. `AI_PROTOCOL` 环境变量显式指定（`openai` / `ollama` / `anthropic`）时，按指定协议补全路径；`auto`（默认）表示不干预。
3. 本机回环地址且未带子路径（如 `http://localhost:11434`）→ 识别为 Ollama，自动补全 `/api/chat`；
   但 `http://127.0.0.1:1337`（Atomic Chat）与 `http://127.0.0.1:1234`（LM Studio）默认按 OpenAI 兼容处理。
4. 其余 Base URL → OpenAI 兼容，自动补全 `/v1/chat/completions`。若填写的是已带 `/v1` 的 Base URL
   （如 `http://127.0.0.1:1337/v1`），只补 `/chat/completions`，不会出现 `/v1/v1/...` 的重复路径。

## 项目结构

```
Smart-Mistake-Lab/
├── index.html                  # 入口 HTML
├── package.json                # 前端依赖与脚本
├── vite.config.js              # Vite 配置（含 API 代理）
├── .env                        # 环境变量（需自行创建，两套 LLM 配置：IMAGE_ANALYSIS_* / PROBLEM_*，见「AI 配置」）
├── mistake-notebook.jsx        # 主应用组件（含所有页面逻辑与样式）
├── start.ps1                   # Windows PowerShell 一键启动脚本
├── start.bat                   # Windows CMD 一键启动脚本
├── start.sh                    # Linux / macOS 一键启动脚本
├── src/
│   ├── main.jsx                # React 挂载入口
│   ├── App.jsx                 # 组件导出
│   ├── components/
│   │   ├── PracticeSetsTab.jsx   # 题集页签（题集管理、训练、智能快组弹窗）
│   │   ├── PracticePrintSheet.jsx # 题集打印练习卷
│   │   ├── ProblemKbChat.jsx     # 错题浮动知识库对话窗口
│   │   ├── HomeworkGradingTab.jsx    # 作业卷 AI 批改页签（上传、批改、双栏复核、趋势分析）
│   │   └── HomeworkCropImportModal.jsx # 作业卷框选裁图收入错题库弹窗
│   └── utils/                  # 前端工具函数（题集逻辑、知识库上下文构建、作业卷批改辅助等，含单测）
└── server/
    ├── pyproject.toml           # 项目配置与依赖（uv 管理）
    ├── server.py               # FastAPI 后端服务入口（REST API + 图片服务）
    ├── db.py                   # SQLite 数据库操作层（CRUD + 迁移 + 学科查询）
    ├── llm.py                  # AI 交互模块（学科 Prompt 管理、API 调用、响应解析）
    ├── grading.py              # 作业卷 AI 批改引擎（多页 Prompt、分批送检、题号去重、错误脱敏）
    ├── log.py                  # 日志模块（控制台 + 轮转文件输出）
    ├── similar.py              # 相似题本地检索与匹配
    ├── path_resolver.py        # 图片路径解析
    └── tests/                  # 后端 unittest 测试

运行时数据：
  server/data.db                # 默认学生的 SQLite 数据库
  server/students.db            # 学生注册表及全局配置
  server/data_s<id>.db           # 其他学生的专属数据库
  server/homework_papers/       # 作业卷原图归档目录（已 gitignore，可配置到别处）
  logs/server.log               # 服务端日志（单文件 10MB，保留 5 个备份）
```

## API 接口一览

| 方法     | 路径                            | 说明                                                      |
| ------ | ----------------------------- | ------------------------------------------------------- |
| GET    | `/api/health`                 | 健康检查                                                    |
| GET    | `/api/config`                 | 获取配置（图片目录、作业卷目录、重点练超时阈值、知识库会话每批条数 `chat_session_page_size`）  |
| PUT    | `/api/config`                 | 保存配置（图片目录、作业卷目录、重点练超时阈值、知识库会话每批条数 `chat_session_page_size`，默认 20、最大 200） |
| GET    | `/api/ai-config`              | 获取 AI 配置状态（仅展示 .env 中两套配置的 URL/模型/是否已设置 Key，不返回 Key 原文） |
| PUT    | `/api/ai-config`              | 已废弃：LLM 配置仅由 .env 管理，写请求不再生效                            |
| GET    | `/api/scan`                   | 扫描图片目录，按学科分组返回已索引/未索引文件列表（含 `subject_order`）            |
| GET    | `/api/images/all`             | 获取所有已索引图片，支持筛选参数                                        |
|        |                               | - `subject`: 按学科筛选（默认空=全部）                              |
|        |                               | - `query`: 关键词搜索（标题/内容/标签/备注）                           |
|        |                               | - `mastery`: 按掌握程度筛选（mastered / unfamiliar / practice）  |
|        |                               | - `date_enabled`: 是否启用日期范围                              |
|        |                               | - `start_date` / `end_date`: 日期范围（YYYY-MM-DD）           |
|        |                               | 返回 `{items, total_count, filtered_count, subjects}`     |
| POST   | `/api/images/index`           | 将图片标记为已索引（自动推断学科，接收 title/content/tags/difficulty 等）    |
| PUT    | `/api/images/update`          | 更新已索引图片的元数据（含解答、掌握程度、难度、备注等）                            |
| DELETE | `/api/images/delete`          | 从索引中移除图片（参数：`file_path`），不删除文件                          |
| DELETE | `/api/images/purge`           | 彻底删除图片：移除索引 + 删除原题图片 + 解答图片等关联资源（参数：`file_path`）        |
| GET    | `/api/images/focus`           | 获取重点练题目列表、数量及超时状态                                       |
| PUT    | `/api/images/focus`          | 设为/取消重点练（每学科默认最多 10 道，可配置）                         |
| POST   | `/api/images/focus/reminders` | 为请求提供的重点练题目生成鼓励语（不限于超时题）                         |
| POST   | `/api/images/find-similar`   | 按题干或题库题目查找相似题，可选启用 AI 精排                              |
| POST   | `/api/analyze`                | 对指定图片进行 AI 分析，返回 `{content, summary, tags, difficulty}` |
| POST   | `/api/solution-image`         | 上传解答图片，自动按 `{原文件名}_sol_{序号}.{扩展名}` 命名                   |
| DELETE | `/api/solution-image`         | 删除指定路径的解答图片（参数：`path`）                                  |
| GET    | `/api/timeline`               | 获取按天分组的时间线记录（`offset` 按天分页；日/周/月分组是错题库视图） |
| GET    | `/api/image-file`             | 提供图片文件访问服务（参数：`path`，多学生模式下可附 `sid`）                    |
| GET    | `/api/fs/roots`               | 列出本机可浏览的盘符或主目录，供知识库教材导入页选择文件                     |
| GET    | `/api/fs/list`                | 列出目录中的子目录和 PDF 文件，供知识库教材导入页使用                       |
| GET    | `/api/students`               | 获取学生列表与当前学生 id                                            |
| POST   | `/api/students`               | 新建学生（参数：`name`），自动创建其专属库                             |
| PUT    | `/api/students/{id}`          | 重命名学生（参数：`name`）                                          |
| DELETE | `/api/students/{id}`          | 删除学生及其专属库（图片文件保留；最后一个学生不可删除）                        |
| GET    | `/api/token-stats`            | AI Token 消耗统计（参数：`scope=student` 当前学生 / `all` 全家合计+各学生分项） |
| GET    | `/api/practice-sets`          | 题集列表（参数：`subject` / `q` / `status` / `include_archived`） |
| POST   | `/api/practice-sets`          | 新建题集（手动或从其他来源生成，参数：`name` / `subject` / `file_paths` 等） |
| GET    | `/api/practice-sets/{set_id}` | 题集详情（含条目与最近训练会话）                                  |
| PUT    | `/api/practice-sets/{set_id}` | 更新题集（名称、备注、归档状态、条目列表）                             |
| POST   | `/api/practice-sets/{set_id}/items`    | 向题集添加错题条目（参数：`file_paths`）                       |
| DELETE | `/api/practice-sets/{set_id}/items`    | 从题集移除条目（`file_path`）；`cleanup_missing=true` 时清理失效条目 |
| DELETE | `/api/practice-sets/{set_id}`          | 删除题集（不影响错题本身）                                    |
| POST   | `/api/practice-sets/{set_id}/sessions` | 开始/恢复训练会话（`force_new=true` 强制新一轮）                |
| PUT    | `/api/practice-sets/sessions/{session_id}/answer` | 记录某题作答结果（`correct` / `wrong`，可带 `used_hint`）        |
| PUT    | `/api/practice-sets/sessions/{session_id}/duration` | 更新会话累计用时                              |
| PUT    | `/api/practice-sets/sessions/{session_id}/finish`  | 结束训练会话并返回统计                            |
| POST   | `/api/practice-sets/{set_id}/retry-wrong` | 用本轮错题一键生成「二刷」题集（参数：`session_id`）             |
| GET    | `/api/problem-kb-sessions`    | 列出某错题关联的知识库会话（参数：`file_path`）                     |
| POST   | `/api/problem-kb-sessions`    | 关联错题与知识库会话（参数：`file_path` / `thread_id` / `title`） |
| DELETE | `/api/problem-kb-sessions`    | 解除关联（参数：`file_path` / `thread_id`）                 |
| GET    | `/api/homework-image`         | 提供作业卷原图访问服务（参数：`path`，扩展名白名单 png/jpg/webp，可附 `sid`） |
| GET    | `/api/homework/papers`        | 作业卷列表（参数：`subject` / `q`）                        |
| GET    | `/api/homework/analytics`     | 作业卷历史分析（参数：`subject`）：试卷数、总题数、加权正确率、卷均正确率、趋势、题型统计、薄弱点 Top 12 |
| POST   | `/api/homework/papers`        | 创建作业卷并立即 AI 批改（参数：`subject` / `title` / `pages[].data_url` / `pages[].file_name`；最多 20 页） |
| GET    | `/api/homework/papers/{paper_id}` | 作业卷详情（含页面与逐题批改结果）                       |
| POST   | `/api/homework/papers/{paper_id}/regrade` | 重新批改（保留人工判定/备注/已入库标记；并发时返回 409） |
| PUT    | `/api/homework/papers/{paper_id}/questions/{question_id}` | 人工改判 / 老师备注（`manual_verdict` / `teacher_note`），自动重算正确率 |
| POST   | `/api/homework/papers/{paper_id}/questions/{question_id}/import-mistake` | 框选裁图收入错题库（`force=true` 强制重新导入；已导入时返回 `already_imported`） |
| DELETE | `/api/homework/papers/{paper_id}` | 删除作业卷（`delete_files=true` 时连同原图一起删除）    |

> 👥 **多学生请求头**：除 `/api/students` 外，所有数据类接口都按请求头 `X-Student-Id` 路由到对应学生的库；`<img>` 等无法带头的场景可用 `?sid=` 查询参数。未携带时回退到第一个学生（默认库）。

## 使用说明

### 初次使用

1. 按学科组织图片目录（参见"图片目录配置"部分），将错题截图放入对应子目录
2. 运行一键启动脚本（如 `start.ps1`），或分别手动启动后端和前端
3. 打开浏览器访问 `http://127.0.0.1:5173` 或 `http://localhost:5173`（指定 `--ip` 时访问对应的地址）
4. 进入 **配置** 页面，设置图片存放目录路径并保存
5. 确保 `.env` 文件中已配置 `IMAGE_ANALYSIS_AI_API_URL` / `IMAGE_ANALYSIS_AI_MODEL`（图片提取，需视觉模型）以及 `PROBLEM_AI_API_URL` / `PROBLEM_API_MODEL`（解题分析）
6. 切换到 **扫描** 页面，点击 **刷新扫描**，图片会按学科分组展示
7. 点击任意 **待索引** 的图片缩略图
8. 点击 **AI 分析知识点**，等待分析完成（AI 会根据学科自动选择知识点列表）
9. 检查/编辑标题、**题目文字内容**、知识点标签（**双击标签可编辑**，点击 × 可删除）
10. 点击 **保存索引**，该图片标记为已索引并归入对应学科

> 保存索引后切换到错题库页面，会自动跳转到该图片所属的学科页签。

### 错题库浏览

- 切换到 **错题库** 页面，所有已索引的错题以卡片形式展示
- **学科页签栏**：顶部显示全部学科页签，每个页签标注该学科错题数量，点击切换学科
- **学科标题**：当前学科名称后显示"共 N 题，当前筛出 M 题"的统计信息
- 按知识点标签筛选、按关键词搜索（支持标题、题目内容、标签、备注）
- 按掌握程度筛选（全部 / 已掌握 / 不熟悉 / 需练习）
- 支持按添加日期范围筛选（勾选"按添加时间筛选"后选择起止日期）
- 支持按日期视图切换为按日 / 按周 / 按月分组展示，方便查看同一时间段新增的题目
- 搜索条件变化时自动防抖请求后端，无需手动刷新
- 当前学科和筛选条件自动保存在浏览器中

在错题库中点击 **找相似题**，可使用当前题目或粘贴题干进行检索；默认使用本地快速匹配，也可启用 AI 精排。

### 题目详情与解答

点击错题卡片进入详情弹窗，可进行以下操作：

卡片本身会显示题目标题、前几个知识点标签、掌握程度、星级难度和练习次数；如果题目已标记为重点练，还会显示「重点练」标识。

| 功能         | 说明                                    |
| ---------- | ------------------------------------- |
| **编辑标题**   | 点击标题旁的 ✎ 按钮，修改后自动保存                   |
| **题目内容**   | 查看/编辑 AI 提取的题目文字内容，修改后自动保存            |
| **知识点标签**  | 添加、修改（双击）、删除标签                        |
| **解答编辑**   | 在解答文本框中输入解题思路或解析，内容自动保存               |
| **粘贴图片**   | 在解答区域按 Ctrl+V 粘贴剪贴板中的解题图片             |
| **上传图片**   | 点击"添加图片"按钮从本地选择解题图片                   |
| **双击查看原图** | 双击解答缩略图，全屏预览原图，点击遮罩或按 Esc 关闭          |
| **删除图片**   | 悬停解答图片，点击右上角 × 删除                     |
| **难度评分**   | 通过星级设置题目难度（1=简单 \~ 5=困难）              |
| **掌握程度**   | 设置掌握程度（已掌握 / 不熟悉 / 继续练习）              |
| **练习计数**   | 点击"练习 +1"按钮增加练习次数                     |
| **题目翻页**   | 在详情弹窗中可点击左右箭头切换上一题 / 下一题，也支持键盘左右方向键切换 |
| **时间信息**   | 详情页会显示题目添加时间和最近练习时间                   |
| **删除错题**   | 点击删除按钮，弹出确认弹窗选择"仅移除索引"或"彻底删除"         |
| **备注笔记**   | 添加自由文本备注                              |

### 👥 多学生使用

1. 进入 **配置&统计** 页面，在 **学生管理** 区块输入姓名点击 **添加学生**，新学生创建后会自动切换过去
2. 为当前学生设置其专属的 **图片目录路径** 并保存（各学生可指向不同文件夹，如 `D:\小明\错题`、`E:\小红\错题`）
3. 日常使用时，通过页面顶部的 **学生切换器** 下拉框切换当前学生，切换后错题库、重点练、时间线、统计等数据自动重载为该学生的
4. 重命名：在学生列表中点击 ✎ 按钮行内编辑，回车确认
5. 删除：点击 🗑 按钮并确认，会一并删除该学生的错题数据（图片文件保留在磁盘上）；至少需保留一个学生
6. 在 **AI Token 统计** 区块点击「全家合计」，可查看全家消耗总量及各学生分项

### 🗂️ 题集训练使用

1. 顶部切换到 **题集** 页签，点击工具栏的 **智能快组**（按条件自动抽题）或在错题库勾选题目后组成新题集
2. 智能快组中可按学科、题数、掌握度、难度区间、优先策略和知识点筛选，预览后点击 **换一批** 或 ✕ 逐题调整，最后填名称并点击 **创建并开始训练**
3. 点击题集卡片上的 **开始训练**（有未完成轮次时显示 **继续第 N 轮**）进入训练模式：逐题作答，计时器自动累计用时
4. 作答前答案与解析被剧透遮罩盖住；思考完成后可按需展开**思路提示**、**完整 AI 解析**或**问知识库**
5. 每题标记 **✅ 已做对** 或 **🔁 仍需巩固**，并可顺带同步掌握度；中途退出可随时恢复本轮进度
6. 全部完成后点击 **完成本轮结算** 查看做对 / 仍需巩固 / 用时统计；点击 **二刷** 可将本轮错题一键生成新题集继续练
7. 如需线下练习，点击 **打印 / PDF** 生成 A4 练习卷（纯题训练卷可调作答留白，或切换为含解析版）

### 💬 错题关联知识库会话

1. 在错题详情或题集训练页点击 **问知识库** 打开浮动对话窗口
2. 窗口可拖动、左右停靠、拉伸缩放，位置会自动记忆，方便边看错题边提问
3. 开启 **附带本题背景** 后，新对话的首轮会自动携带当前错题的学科、标签与题干摘要（可在顶部开关切换）
4. 新发起的会话会自动关联到当前错题；下次打开同一错题，可在顶部会话下拉框的「本题关联会话」中直接继续对话

### 📝 作业卷批改使用

1. 顶部切换到 **作业卷批改** 页签，在「新建批改」视图选择学科、填写标题（留空自动按科目+日期生成）
2. 拖拽/选择图片文件，或在页面任意位置 **Ctrl+V 连续粘贴**截图（单卷最多 20 页）；方向不对的页可用旋转按钮逐页 90° 纠正
3. 点击 **开始批改**，AI 会按页分批识别并整卷统一批改；批改失败时原卷仍会保存，可稍后点 **重新批改**
4. 批改完成后进入双栏对照视图：左侧原图（可旋转、切换「本页 / 整卷」范围、按题型或只看错题筛选），右侧逐题卡片；点击题目会自动跳到对应页
5. 逐题查看判定、扣分点、步骤核查、错因分析与满分示范；不同意 AI 判定的题可直接 **人工改判** 并写老师备注，正确率即时重算
6. 点击 **重新批改** 可用新模型输出覆盖结果——已有人工判定、备注与「已入错题库」标记会被保留
7. 对典型错题点击 **收入错题库**，在原图上拖框裁剪（或直接用整页）后确认；已导入过的题会提示无需重复收入
8. 点击工具栏的 **趋势分析** 查看历次作业正确率趋势（点击柱子可回看该卷）、题型得分对比与高频薄弱知识点 Top 12

> 💡 作业卷原图默认归档到 `server/homework_papers/<学生库名>/<科目>/`，可在 **配置** 页自定义目录；删除作业卷时可选择是否一并删除原图。

### 日常使用

1. 按学科将新错题图片放入配置的图片目录下的对应子目录（如 `数学/`、`物理/`）
2. 打开应用，进入 **扫描** 页面，点击 **刷新扫描**
3. 新图片会按学科分组出现在"待索引"区域，点击即可分析
4. 切换到 **错题库** 页面，通过学科页签切换浏览不同学科的错题
5. 搜索时输入关键词、选择标签、或按日期范围精确筛选；也可以切换日期视图按日 / 周 / 月分组查看
6. 点击错题卡片查看详情，可编辑解答、标签、掌握程度等，并可用左右箭头切换前后题目
7. 如需集中复习薄弱题目，切换到 **重点练** 页面查看已标记题目和督促提醒

### 标签操作

| 操作   | 方式                     |
| ---- | ---------------------- |
| 添加标签 | 在输入框输入后回车或点击 + 按钮      |
| 修改标签 | 双击标签，或点击编辑按钮 ✎，修改后回车确认 |
| 删除标签 | 点击标签上的 × 按钮            |

### 💡 使用小贴士

- **目录结构**：错题图片按学科放入不同子目录（`数学/` `物理/` `化学/` `英语/` `语文/`），扫描时自动分类
- **深层目录**：一级子目录下的深层目录（如 `数学/几何/三角形/`）不会产生独立学科，图片归到一级学科
- **扫描后自动跳转**：在扫描页面完成分析并保存索引后，切换到错题库页面会自动定位到该学科
- **状态持久化**：当前所处的学科页签和筛选状态保存在浏览器 localStorage 中，刷新页面不会丢失
- **切学科清标签**：切换学科页签时会自动清空已选的知识点标签，避免跨学科筛选混淆
- **作业卷拍照技巧**：整页拍摄、保持纸面平整、避免阴影与反光；字迹模糊处 AI 会如实标注「难以辨认」而不是瞎猜
- **大卷分批**：超过 4 页会自动分批送检，上一批末尾题目会作为上下文传入，避免跨页大题被拆断或题号重复

## ⚡ 最佳实践

### 图片管理

1. **统一的目录结构** — 建立清晰的学科目录，便于长期维护：

   ```
   错题/
   ├── 数学/
   ├── 物理/
   ├── 化学/
   ├── 英语/
   └── 语文/
   ```

2. **命名规范** — 图片文件名可包含日期或简短描述，便于搜索：

   ```
   2025-01-15_三角形的中线定理.jpg
   20250115_求导_难度 5.png
   ```

3. **定期整理** — 每月检查一次待索引图片，及时将新题目加入数据库

### AI 分析优化

1. **选择合适的模型** — 不同模型分析能力有差异：
   - **GPT-4 Vision** — 精准度最高，适合要求严格的学习
   - **Claude 3.5 Sonnet** — 性能均衡，分析稳定
   - **Ollama (LLaVA)** — 免费本地运行，但精准度较低
2. **审核 AI 结果** — AI 有时会：
   - 误读题目中的特殊符号或图形
   - 标签选择不够精准
   - **建议**：完成索引后仔细审查，手动调整不准确的标签
3. **使用学科专属知识点** — 系统已为五大学科内置 100+ 知识点库，确保 AI 分析时选中正确的学科；其中物理、数学、化学学科额外内置中考考点与解题模型/易错提醒（物理 209/50，数学 211/169，化学 67/43），解题模型会作为独立段落注入 Prompt 引导推理，但不会出现在标签中

### 学习追踪

1. **定期回顾** — 利用"重点练"功能标记薄弱题目，集中强化学习
2. **难度评分** — 为不同难度的题目评分，帮助制定复习计划
3. **掌握程度** — 及时更新题目掌握状态，避免重复复习已掌握的内容
4. **备注笔记** — 记录解题思路、常见陷阱、关键公式等，加深记忆

### 重点练管理

1. **合理设置超时阈值** — 默认 48 小时，可根据学习节奏调整
2. **定期清理** — 完全掌握的题目及时移除，为新题目腾出空间
3. **结合鼓励语** — 系统会为超时题目生成个性化鼓励语，利用心理暗示提高学习动力

### 题集训练

1. **考前集中刷错题** — 按学科和知识点用「智能快组」抽取薄弱题组成题集，训练时先独立作答再看解析，效果远好于直接翻答案
2. **善用二刷** — 每轮结算后用「二刷」生成本轮错题的新题集，滚动消灭错题；连续两轮全部「已做对」即可不再纳入新题集
3. **打印练习卷** — 碎片时间或无屏幕场景（如周末模拟）用打印版笔头练习，完成后回到应用按结果标记「已做对 / 仍需巩固」

## 🔧 故障排除

### 启动问题

#### 问题 1：npm 安装失败

**症状**：`npm install` 出错，提示缺少依赖

**解决方案**：

```bash
# 清除缓存并重试
npm cache clean --force
npm install --legacy-peer-deps

# 或者升级 npm
npm install -g npm@latest
npm install
```

#### 问题 2：Python 依赖不足

**症状**：运行 `uv sync` 或 `python server.py` 出错

**解决方案**：

```bash
cd server
uv sync --upgrade  # 强制更新所有依赖
cd ..
```

#### 问题 3：启动脚本执行失败

**症状**：Windows PowerShell 报错"因为在此系统上禁止运行脚本"

**解决方案**（PowerShell）：

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
# 然后重新运行 start.ps1
.\start.ps1
```

### 连接问题

#### 问题 4：前端无法连接后端

**症状**：浏览器控制台报错 `Failed to fetch /api/...`

**解决方案**：

1. 检查后端是否正常运行（应输出 `Uvicorn running on http://127.0.0.1:8765`）
2. 检查防火墙是否阻止了 8765 端口
3. 确保 `vite.config.js` 中的 API 代理配置正确
4. 尝试直接访问 `http://127.0.0.1:8765/api/health` 测试后端

#### 问题 5：指定 IP 后无法访问

**症状**：按 `--ip 192.168.1.10` 启动后，访问该 IP 无法连接

**解决方案**：

1. 确认 IP 地址正确（运行 `ipconfig` 或 `ifconfig` 查看本机 IP）
2. 确保该 IP 确实属于本机网卡（不是网关地址）
3. 检查防火墙是否允许外部连接到该 IP
4. 尝试在同一局域网的其他设备上访问

### AI 分析问题

#### 问题 6：AI 分析失败或超时

**症状**：点击"AI 分析知识点"后长时间无响应或报错

**解决方案**：

1. 检查 `.env` 文件中的配置是否正确：
   - 图片提取：`IMAGE_ANALYSIS_AI_API_URL`、`IMAGE_ANALYSIS_AI_MODEL`（须支持图片输入）
   - 解题分析：`PROBLEM_AI_API_URL`、`PROBLEM_API_MODEL`
   - 若为 Anthropic 端点，还需对应配置 `IMAGE_ANALYSIS_API_KEY` / `PROBLEM_API_KEY`
2. 确保网络连接正常（如使用国外 API，检查是否需要代理）
3. 检查 AI 服务是否在线（访问官网或尝试其他客户端）
4. 查看后端日志：项目根目录下的 `logs/server.log`，获取详细错误信息
5. 尝试用其他模型或 AI 服务测试

#### 问题 7：AI 分析结果不准确

**症状**：提取的题目内容错误、标签不相关

**解决方案**：

1. 检查上传的图片清晰度和质量（图片过糊或过小会影响识别）
2. 确保图片中题目明确（避免手写不清晰、拍摄角度歪斜等）
3. 对于复杂题目，手动检查后编辑标题、内容和标签
4. 考虑更换模型或 AI 服务提升准确度

### 数据库问题

#### 问题 8：无法索引图片或数据丢失

**症状**：索引后刷新页面数据消失、或报错"数据库锁定"

**解决方案**：

1. 检查当前学生对应的数据库文件是否存在且可写（默认学生为 `server/data.db`，其他学生为 `server/data_s<id>.db`）
2. 关闭所有正在访问数据库的进程（停止前端和后端）
3. 不要直接删除数据库文件来排查问题。先备份相关数据库并检查后端日志；只有确认要清空该学生数据时才删除对应数据库文件。多学生注册表位于 `server/students.db`。
4. 查看后端日志获取具体错误信息

#### 问题 9：图片文件无法访问

**症状**：图片缩略图显示失败、或解答图片加载不出来

**解决方案**：

1. 确认图片文件仍存在于原位置（未被移动或删除）
2. 检查文件权限（特别是在 Linux/macOS 上）
3. 确认图片路径不包含特殊字符或中文（如必须包含，需正确编码）

### 性能问题

#### 问题 10：应用加载缓慢或卡顿

**症状**：错题库页面加载慢、搜索响应缓慢

**解决方案**：

1. 减少同时显示的题目数量（使用日期范围或标签筛选）
2. 清理浏览器缓存和 localStorage（开发者工具 → 应用 → 清除数据）
3. 检查后端日志是否有错误或警告
4. 如错题数量很多（>10000），考虑分库存储或优化数据库索引

## ❓ 常见问题

**Q: 如何备份我的错题数据？**

> A: 先停止后端，再备份 `server/` 下的 `data.db`、`data_s<id>.db` 和 `students.db`。题目及解答图片保存在各学生配置的图片目录中，也需一并备份；仅备份数据库不能完整恢复图片。恢复时确保图片目录仍可访问，或重新配置目录。

**Q: 可以在多台设备上共享数据吗？**

> A: 可以。让多台设备通过局域网访问同一个运行中的后端服务即可。不要让多个后端实例直接共用网络存储上的 SQLite 数据库文件；图片目录也必须能被运行后端的机器访问。

**Q: 支持离线使用吗？**

> A: 项目没有提供离线应用缓存。浏览页面和读写数据都需要后端服务可访问；AI 分析还需要所配置的模型服务可访问。使用本机部署的 Ollama 等模型时可以不依赖公网，但模型服务仍需运行。

**Q: 如何删除所有数据重新开始？**

> A: 先停止后端并备份需要保留的数据，再删除 `server/data.db`、`server/data_s<id>.db` 和 `server/students.db` 并重启，系统会重新创建注册表和默认学生。此操作只清除数据库记录，不会删除图片目录中的图片；重新配置图片目录并扫描后，图片会再次显示为待索引。也可在配置页的「学生管理」中删除单个学生（其专属数据库会被删除，图片文件保留）。

**Q: 多学生之间会看到彼此的错题吗？**

> A: 不会。每个学生的错题、重点练、解答、AI 统计都存在各自的库文件中，后端按请求携带的学生身份路由到对应库，跨库不可见。仅「全家合计」的 AI Token 统计会展示所有学生的消耗汇总。

**Q: 支持哪些图片格式？**

> A: 支持 JPG、PNG、GIF、WebP、BMP 等常见格式。其他格式自动忽略。

**Q: 如何导出数据库中的图片数据做运维检查？**

> A: 可在 `server` 目录下执行下面的命令，将 `images` 表中的 `id`、`file_path`、`title`、`subject` 导出为 `images.csv`：

```bash
cd server
python -c "import sqlite3,csv; conn=sqlite3.connect('data.db'); rows=conn.execute('SELECT id,file_path,title,subject FROM images').fetchall(); open('images.csv','w',newline='',encoding='utf-8-sig').write('id,file_path,title,subject\n' + ''.join([','.join(map(str,r))+'\n' for r in rows]))"
```

## 📝 开发与贡献

本项目欢迎贡献！如有 Bug 报告、功能建议或代码改进，请：

1. **提交 Issue** — 描述问题或功能需求
2. **发起 PR** — 提交改进代码
3. **讨论改进** — 参与项目讨论

### 开发环境配置

```bash
# 安装开发依赖（前端）
npm install

# 运行前端开发服务器（含热重载）
npm run dev

# 运行后端开发服务器
cd server
uv run python server.py
```

### 运行测试

后端测试使用 Python 标准库 `unittest`（兼容 `pytest`），在项目根目录执行：

```bash
cd server
uv run python -m unittest discover -s tests
# 或
uv run python -m pytest tests -q
```

前端工具函数单测使用 Node 内置测试运行器：

```bash
node --test src/utils/*.test.js
```

### 项目架构与代码组织

- **前端** — 主应用为单文件组件 (`mistake-notebook.jsx`)，复杂页签拆分为 `src/components/` 下的独立组件（题集、打印卷、知识库对话、作业卷批改、裁图入库弹窗），纯逻辑抽到 `src/utils/` 并附单测
- **后端** — 模块化设计（`db.py` / `llm.py` / `grading.py` / `similar.py` / `path_resolver.py`），易于扩展和维护
- **数据库** — SQLite，轻量级，便于本地测试和部署；所有写操作在异常时 rollback 并在 `finally` 中关闭连接

## 📄 许可证

本项目基于 [MIT License](./LICENSE) 开源发布，可自由使用、复制、修改、合并、发布、分发、再授权及/或销售软件副本。

## 📞 联系方式与反馈

- 提交 Issue 或 PR：[wubo0067/Smart-Mistake-Lab](https://github.com/wubo0067/Smart-Mistake-Lab)
- 反馈邮箱：<wubo0067@hotmail.com>

---

**祝你学习进步！🎉**
