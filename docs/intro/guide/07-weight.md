<DocHeader
  kicker="功能巡礼 / 07"
  title="权重画图"
  summary="读取本地 C 风格权重声明，按测试项分组绘制逐点曲线与均值，对照数值明细并导出 Excel。"
  :meta="['本地解析', '曲线 / 均值', 'Excel 导出']"
  accent="#db2777"
/>

<ChapterNav :items="[
  { label: '交互演示', id: 'weight-demo' },
  { label: '文件格式', id: '文件格式' },
]" />


trim / code 类逐点权重文件：本地载入、逐点曲线 + 同名均值、一键导出；仅本页使用，不写入数据库。

<ShotFigure k="weight" />

## 交互演示 · 粘贴声明即出图 {#weight-demo}

把 C 风格权重声明粘进下面文本框（或改数值），解析器即时重画：同名多条声明 = 同组系列，逐点曲线 + 均值虚线。

<WeightDemo />

## 文件格式

```
double VREF_TRIM[16] = {1.190911,1.192523,...,1.2124};
double IBIAS_TRIM[16] = {10.30453,...,10.72426};
...（每个测试项可有多条声明，即多个系列）
```

<FeatureCards k="weight" accent="#db2777" />