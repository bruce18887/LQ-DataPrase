<DocHeader
  kicker="附录 / 10"
  title="常见问题"
  summary="按真实使用路径整理上传、组合、数据边界、登录、CPK、导出、文件对比、Gage / Buyoff、分析子集与当前网页端能力的常见疑问。"
  :meta="['使用答疑', '当前网页端口径', '快速定位']"
  accent="#d97706"
/>

<details class="faq"><summary>支持哪些上传格式？上传后发生了什么？</summary><div class="faq-a">CSV 单文件 / 多选，以及 ZIP 批量包。ZIP 仍解析为「来源批次」，用于管理同一物理批次的文件；上传后后端自动解析 CP/FT 阶段、测试程序、限值与测试列并写入本地数据库。文件列表可见解析状态与行列规模，失败会给出原因。业务批次号来自文件 LotID 或用户填写，缺失时留空，不从文件名或目录自动猜测。</div></details>

<details class="faq"><summary>组合管理会改变 ZIP / SFTP 的来源批次吗？</summary><div class="faq-a">不会。组合分两类：普通组合是实验室调试数据集，每个文件最多属于一个组合，可选批次号只用于组合内的业务区分；批次组合与来源批次目录一一对应，由导入自动创建，删除批次组合也不会删除批次文件。「来源批次目录」继续管理 ZIP / SFTP 的物理批次。归组或删除普通组合不会删除原文件，删除后文件恢复为未分组；保留的批次可在「未关联批次」区补挂。</div></details>

<details class="faq"><summary>组合的系统标签和手动标签会互相覆盖吗？</summary><div class="faq-a">不会。手动标签与系统标签分开保存、共同展示；系统标签由组合名及可选批次号生成，重命名组合后同步更新，手动标签保持不变。</div></details>

<details class="faq"><summary>文件软隐藏后会被删除吗？怎么找回？</summary><div class="faq-a">不会。软隐藏只把文件从分析、仪表板、导出等选文件下拉中排除，文件与磁盘数据仍保留。到「数据管理 → 文件列表」切换「隐藏状态」为「已隐藏」即可找回并恢复。</div></details>

<details class="faq"><summary>数据存在哪里？会出本机吗？</summary><div class="faq-a">SQLite 数据库 + 本地媒体目录，落盘位置可在「系统设置 → 存储路径」迁移（需重启并迁移存量）。桌面形态完全离线运行；只有主动使用 SFTP 功能时才连接你指定的服务器。介绍书不展示存储路径截图，避免泄露本机路径。</div></details>

<details class="faq"><summary>「记住我（30 天内免登录）」会记住密码吗？</summary><div class="faq-a">不会显示或保存密码明文。勾选后会签发长期刷新会话并记住用户名，30 天内可在有效会话下免重新输入凭据；未勾选仍使用普通会话。个人常用设备可以使用，公共设备不要勾选，使用后正常退出登录。</div></details>

<details class="faq"><summary>顶栏铃铛是作业通知中心吗？</summary><div class="faq-a">不是。铃铛用于打开发布更新速览，展示当前版本重点变化，并提供「查看完整版本」入口；导出、上传等作业进度仍在对应按钮旁的进度 chip 或作业状态中查看。</div></details>

<details class="faq"><summary>CPK 的 A/B/C/D 级怎么划？能改吗？</summary><div class="faq-a">默认 A≥1.67、B≥1.33、C≥1.0、D&lt;1.0。「系统设置 → CPK 阈值」可自定义，改完全平台分级、告警与导出同步生效（见 §8）。示例 RCONT_01 的 CPK 0.7945 落在 D 级（不足）。</div></details>

<details class="faq"><summary>有「导出中心」或任务列表页吗？</summary><div class="faq-a">没有独立页面。批量导出 Excel / PPT 走后台作业队列，进度以按钮旁的进度 chip 显示，完成后可下载；页面可继续操作。单文件导出 Excel 同样走作业、CSV 为同步下载。</div></details>

<details class="faq"><summary>PPT 为什么不能做测试项归类？</summary><div class="faq-a">当前的归类分页只落在 Excel 批量导出：PPT 遇到有效分类会按 `groups_not_supported` 拒绝，避免把「分类 + 每页装箱」误做成 PPT 页。请删除分类后正常导 PPT，或改用 Excel；没有归类规则时 PPT 不受影响。</div></details>

<details class="faq"><summary>排队、超时或停止等待，是不是把作业取消了？</summary><div class="faq-a">都不是「用户取消」。排队表示作业还没执行；503 表示重活准入拒绝，不会生成排队作业；前端等到上限后停止轮询，只是本页不再等，后端作业仍会继续。后端看门狗最终超时会把作业标为错误终态，但语义仍是「超时失败」，不是 `cancelled`；显式取消是另一条接口，导出页目前不提供取消按钮。</div></details>

<details class="faq"><summary>批次良率能导出 Excel 吗？</summary><div class="faq-a">加载批次报表后点「导出 Excel」，按批次内真实文件生成 xlsx 并下载；失败会显示后端原因。需要整批 HTML 留档时仍可用「导出 HTML」。</div></details>

<details class="faq"><summary>文件对比的规则 C 到底怎么判？</summary><div class="faq-a">规则 C 是双侧容差：LSL 与 USL 各自相对文件 1 的变化百分比都必须 ≤ 变化容差（默认 30%）。规则 A 要求 Limit Diff 为 0；规则 B 要求文件 2 的 Limit 不更紧。测试值判定另按误差阈值（默认 3%）计超差单元。</div></details>

<details class="faq"><summary>Gage Summary / Buyoff Form 最少要几个文件？默认只选 Bin1 吗？</summary><div class="faq-a">Gage：8 个 Site 槽位中至少 2 个槽位选了文件（同一文件可复用）。Buyoff：FT / QA1 / QA2 三角色中至少 2 个角色分配了文件，且分配互斥。两者的「只选择 Bin1 数据」默认均关闭；Gage 的「忽略无 Limit 测试项」也默认关闭，产物均为 xlsx。</div></details>

<details class="faq"><summary>框选子集怎么用？会影响原图统计吗？</summary><div class="faq-a">主直方图按住左键拖框只取 X 值域，松开后右键选「新建子集直方图」生成子集面板；序列分布拖矩形则直接高亮命中芯片，右键可打开子集。子集是独立视图，不改原图过滤口径。主直方图拖拽是框选，不是缩放。</div></details>

<details class="faq"><summary>排除数据会修改源文件或影响别的页面吗？</summary><div class="faq-a">不会。排除规则只作用于当前文件的单文件分析计算（参数列表、直方图、序列图、QQ、箱线图、子集与 SITE/3D 统计），不写入源文件，也不影响仪表板、查看数据和导出。规则之间取并集、范围含上下限；切换测试项保留，切换文件或换账号清空。全部行被排除时显示中性的「排除后没有剩余数据」，点「清除排除规则」即可复原。</div></details>

<details class="faq"><summary>「仅此项 Fail」和直方图的 Fail 是一回事吗？</summary><div class="faq-a">不是。SITE 卡齿轮里的「仅此项 Fail」不改原 Site 表，而是在它下方追加一张只统计「到达当前测试项且只有该项失败」芯片的小表；多处失败或更早失败的不进入追加表。直方图的 N 与统计卡不变。开启「仅 Bin1」时该开关禁用。</div></details>

<details class="faq"><summary>查看数据表头的「Valid N · Fail N」会随筛选变化吗？</summary><div class="faq-a">不会。在工具栏开启「表头统计」后，两个计数都按整个文件固定计算，不随表格的 Pass/Fail、Site 或列筛选变化；Valid（有效）是到达该测试项且读数有限的芯片数，Fail 是该测试项失败的芯片数，包含同时在多项测试中失败的芯片；读数非有限（空 / ±∞）的芯片按数据缺失，不计为 Fail，红色异常格也只标记有限且越限的读数。关闭开关后回到紧凑表头。</div></details>

<details class="faq"><summary>仪表板的 Total Fail 和 Only Fail 有什么区别？百分比怎么算？</summary><div class="faq-a">Total Fail 是该测试项失败的芯片数，含同时在其他测试项也失败的芯片，读数非有限（空 / ±∞）的芯片按数据缺失不计入；占比分母是该参数读数有限的芯片数。Only Fail 只统计全部测试项中只有该项失败的芯片，每颗芯片最多只计入一个测试项，占比分母是到达该测试项的有效芯片数。测试项总览为 13 列（Min、Max 之后新增 Range = Max − Min，保留 4 位小数，无有效读数显示 N/A），Top 10 榜单与 HTML 报表标题为「Top 10 Only Fail 测试项」，离线 HTML 报表的总览仍为 12 列、不含 Range；请求不再设 200 参数封顶。</div></details>

<details class="faq"><summary>SFTP 搜索为什么有时显示「引擎 client」？</summary><div class="faq-a">平台优先探测服务器端 grep 加速；服务器不支持 exec、或关键词含非 ASCII 字符等情况下自动回落客户端扫描。状态条会写明回落原因（如「Channel closed.」），结果口径一致，只是速度换兼容。</div></details>

<details class="faq"><summary>晶圆图的 Fail 判定和直方图过滤是一回事吗？</summary><div class="faq-a">不是。晶圆图始终画全部 die，单文件数据筛选不影响它；未选参数时按全部测试项的限值判 Fail，选参数后按该参数判定。直方图 / 统计带则跟随当前过滤与裁剪口径。当前晶圆工具条没有任选测试项的判定参数选择器。</div></details>

<details class="faq"><summary>晶圆图悬停能看什么？CP 重测为什么总数会变少？</summary><div class="faq-a">悬停任一 die 可看 Serial、Bin、Site，以及该点首个与末个 Fail 测试项。CP 同一 X/Y 坐标重测时只取文件中最后一次测试，并注记去重条数；Total 与良率都按 die 计算，原始逐次重测仍可在查看数据中核对。</div></details>

<details class="faq"><summary>直方图提示「内存紧张，已省略 KDE 曲线」，结果还能用吗？</summary><div class="faq-a">能用。这是服务端的内存降级：只省略 KDE 曲线，柱体、N、Mean、STD、CPK 与规格限仍照常给出，不代表文件损坏或整次分析失败。可减少同时运行的搜索 / 导出任务后重试；该提示不区分全量 KDE 与 IQR 裁剪后的 KDE。</div></details>

<details class="faq"><summary>3D Site 对比打不开或没有图，怎么办？</summary><div class="faq-a">先看提示：不支持 WebGL 时不会创建 3D 图，也不会降级成 2D 分组柱，可启用浏览器硬件加速或换支持 WebGL 的环境；文件没有 Site 列时则无法做站点统计，需要换含 Site 的文件。两种情况都不影响同屏直方图。3D 不画 LSL / USL，规格限与 CPK 请看直方图。</div></details>

<details class="faq"><summary>SFTP 预设怎么用？搜索很慢或结果很多时先调什么？</summary><div class="faq-a">填好条件后输入预设名并「存为预设」，下次从「载入预设」选择；载入会整体替换表单，同名保存会覆盖，预设按用户隔离且其他用户不可见。范围太大时先缩递归深度、加跳过目录或时间过滤，再开启「仅列候选」确认范围；候选 / 命中上限默认 5000 / 2000，达到影响完整性的上限会出现不完整提示。并发默认 4、超时默认 600 秒，留空用后端默认值。</div></details>

<details class="faq"><summary>忘记密码或拿到临时密码后，怎么自己改密？</summary><div class="faq-a">登录后从右上角账号菜单进入「个人资料 → 修改密码」，输入当前密码；新密码至少 8 位且两次输入一致。修改成功后当前登录立即失效，系统回到登录页，请使用新密码重新登录。管理员重置的临时密码也在这里修改；忘记旧密码时联系管理员重置。</div></details>

<details class="faq"><summary>首次启动选择本机或服务器后，历史会跟着过去吗？</summary><div class="faq-a">不会。本机与服务器各自保存分析历史、批报告和数据，切换连接只换后端，不迁移也不合并。首次选择点「开始使用」，后续修改点「保存并重启」，两种都需要重启应用；需要留档的结果请先导出。浏览器只能直接访问所选服务器地址，不能切换桌面连接方式。</div></details>

<details class="faq"><summary>审计统计带的数字为什么不受筛选影响？统计失败会连累列表吗？</summary><div class="faq-a">统计带固定展示近 7 个自然日的事件、登录失败、账号锁定与账号变更，下方事件 / 账号 / 日期筛选只查询列表，两者故意解耦；「今日 / 近 7 天 / 近 30 天」快捷区间用于列表日期条件。统计请求失败只把统计带换成「统计不可用」，不会清空审计列表；列表请求失败则显示独立的加载失败空态，并保留筛选条件供重试。</div></details>

<details class="faq"><summary>哪些设置改完要重启？</summary><div class="faq-a">连接形态（本机内嵌 / 远端）与存储路径需重启（路径还会触发存量迁移）。渲染器、DPI、表格行为、CPK 阈值、导出模板、SFTP 超时均为保存即生效。</div></details>

<details class="faq"><summary>密码输错被限流怎么办？</summary><div class="faq-a">同一账号连续 5 次失败会锁定 15 分钟，审计中记录原因与剩余尝试次数。等待提示时间，或联系管理员在「用户管理」解锁；限流与审计正是为了防止暴力尝试。</div></details>

<details class="faq"><summary>管理员在跨用户文件页能看到全部用户的占用和格式吗？</summary><div class="faq-a">可以。页面顶部汇总所有启用用户的数据占用、作业占用、总占用、文件数与格式分布；选择用户后可继续分页浏览文件元数据。本页没有查看、下载、删除或编辑入口；需要处理文件时，由文件所有者登录后到「数据管理」操作。</div></details>

<details class="faq"><summary>权重文件会进数据库吗？支持哪些输入和导出？</summary><div class="faq-a">不会。权重画图（Trim Weight 工作台）只在本页读取本地文件——Trim Table（.txt / .csv）、ATE datalog（.csv）与权重表（.csv / .xlsx），不写 DataFile、不写入数据库、不进入数据管理清单，刷新即丢。应用内导出含 Excel、Trim Table（缺失写 NAN 并带 flip@N 注释）、对比 CSV、datalog 权重 CSV 与 HTML 图示报告；HTML 报告内嵌原始数据，外发前请确认保密要求。</div></details>

<style>
details.faq { border: 1px solid var(--vp-c-border); border-radius: 11px; background: var(--vp-c-bg); margin: 10px 0; overflow: hidden; }
details.faq summary { cursor: pointer; padding: 14px 18px; font-weight: 600; font-size: 14.5px; list-style: none; display: flex; align-items: center; gap: 12px; }
details.faq summary:hover { background: var(--vp-c-bg-soft); }
details.faq summary::before { content: ""; flex: none; width: 8px; height: 8px; border-right: 2px solid var(--vp-c-brand-1); border-bottom: 2px solid var(--vp-c-brand-1); transform: rotate(-45deg); transition: transform .25s; }
details.faq[open] summary::before { transform: rotate(45deg); }
details.faq .faq-a { padding: 0 18px 16px 38px; font-size: 14px; color: var(--vp-c-text-2); }
</style>
