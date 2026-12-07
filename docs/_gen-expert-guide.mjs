import { writeFileSync } from "node:fs";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";

const CONTENT = 9638;
const INK = "1C1917";
const MUTED = "57534E";
const TEAL = "1B4F5C";
const LINE = "D6D3D1";
const HEAD_FILL = "1B4F5C";
const ALT = "F7F5F3";
const NOTE_FILL = "F3F7F6";
const FONT = { ascii: "Calibri", hAnsi: "Calibri", eastAsia: "微软雅黑" };

const thin = { style: BorderStyle.SINGLE, size: 4, color: LINE };
const borders = { top: thin, bottom: thin, left: thin, right: thin };
const noBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };

function runs(text, opt = {}) {
  const size = opt.size ?? 21;
  const color = opt.color ?? INK;
  const bold = Boolean(opt.bold);
  const parts = String(text).split(/(\*\*[^*]+\*\*)/g).filter((s) => s.length > 0);
  return parts.map((part) => {
    const marked = part.startsWith("**") && part.endsWith("**");
    return new TextRun({
      text: marked ? part.slice(2, -2) : part,
      bold: bold || marked,
      size,
      color,
      font: FONT,
    });
  });
}

function para(text, opt = {}) {
  return new Paragraph({
    spacing: { before: opt.before ?? 0, after: opt.after ?? 80, line: 276 },
    alignment: opt.align,
    children: runs(text, opt),
  });
}

function h1(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 280, after: 100 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: TEAL, space: 1 } },
    children: [new TextRun({ text, bold: true, size: 28, color: TEAL, font: FONT })],
  });
}

function h2(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 180, after: 60 },
    children: [new TextRun({ text, bold: true, size: 24, color: "243B43", font: FONT })],
  });
}

function bullet(text) {
  return new Paragraph({
    spacing: { before: 20, after: 40, line: 276 },
    indent: { left: 280, hanging: 200 },
    children: [
      new TextRun({ text: "·  ", font: FONT, size: 21, color: TEAL, bold: true }),
      ...runs(text),
    ],
  });
}

function cell(text, opt = {}) {
  const fill = opt.fill;
  const header = Boolean(opt.header);
  const lines = String(text).split("\n");
  return new TableCell({
    borders,
    width: { size: opt.w, type: WidthType.DXA },
    shading: fill || header ? { type: ShadingType.CLEAR, fill: header ? HEAD_FILL : fill } : undefined,
    margins: { top: 50, bottom: 50, left: 70, right: 70 },
    verticalAlign: VerticalAlign.CENTER,
    columnSpan: opt.span,
    children: lines.map(
      (line, i) =>
        new Paragraph({
          spacing: { before: i === 0 ? 0 : 40, after: 0, line: 240 },
          children: runs(line, {
            bold: header || opt.bold,
            size: opt.size ?? (header ? 18 : 18),
            color: header ? "FFFFFF" : INK,
          }),
        }),
    ),
  });
}

function table(rows, widths) {
  return new Table({
    width: { size: CONTENT, type: WidthType.DXA },
    columnWidths: widths,
    rows: rows.map(
      (row, ri) =>
        new TableRow({
          cantSplit: true,
          tableHeader: ri === 0,
          children: row.map((c, ci) =>
            cell(c.text, {
              w: widths[ci],
              header: ri === 0,
              fill: ri > 0 && ri % 2 === 0 ? ALT : undefined,
              bold: c.bold,
              span: c.span,
            }),
          ),
        }),
    ),
  });
}

function gap() {
  return new Paragraph({ spacing: { before: 0, after: 80 }, children: [] });
}

function note(title, body) {
  return new Table({
    width: { size: CONTENT, type: WidthType.DXA },
    columnWidths: [CONTENT],
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: CONTENT, type: WidthType.DXA },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 4, color: "C5D5D2" },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: "C5D5D2" },
              left: { style: BorderStyle.SINGLE, size: 16, color: TEAL },
              right: { style: BorderStyle.SINGLE, size: 4, color: "C5D5D2" },
            },
            shading: { type: ShadingType.CLEAR, fill: NOTE_FILL },
            margins: { top: 80, bottom: 80, left: 140, right: 140 },
            children: [
              new Paragraph({
                spacing: { after: 40 },
                children: [new TextRun({ text: title, bold: true, size: 21, color: TEAL, font: FONT })],
              }),
              ...body.map(
                (line) =>
                  new Paragraph({
                    spacing: { before: 20, after: 20, line: 276 },
                    children: runs(line, { size: 20 }),
                  }),
              ),
            ],
          }),
        ],
      }),
    ],
  });
}

const children = [
  new Paragraph({
    spacing: { after: 40 },
    children: [
      new TextRun({
        text: "口腔手术视频评分平台",
        bold: true,
        size: 20,
        color: TEAL,
        font: FONT,
        characterSpacing: 60,
      }),
    ],
  }),
  new Paragraph({
    spacing: { after: 40 },
    children: [new TextRun({ text: "专家打分说明", bold: true, size: 40, color: INK, font: FONT })],
  }),
  para("适用初评专家与终评者。页面上的英文选项名称与本文一致，请按视频填写，不要互相讨论具体选项。", {
    size: 20,
    color: MUTED,
    after: 160,
  }),

  note("先记住这四条", [
    "Level 1、Level 2、Level 3、Level 5：判断 AI 输出是否符合视频。Level 4：只根据视频评价术者操作，页面不显示 AI 分数。",
    "每个视频由 3 位初评者独立完成整张表，互不可见。选择题必须三人完全一致；任意两位不一致即交给终评者裁定，没有 2:1 自动通过。",
    "Level 4 与 Level 5 不进入上述分歧。三位初评者各自打分；终评者再独立打一次，不沿用初评分数。",
    "Precision、IoU、F1 等由系统自动计算，不必手填，也不要为了把指标做高而改判。",
  ]),
  gap(),

  h1("1  怎么开始"),
  bullet("用管理员发放的姓名和密码登录，在任务面板认领视频。每个视频最多 3 个初评名额。"),
  bullet("打开任务后，对照手术视频，从上到下填完 Level 1 至 Level 5，再点 Submit。未填完的必填项会标出，无法提交。"),
  bullet("未提交的内容保存在本机浏览器。请在同一台电脑上完成；换电脑或清除站点数据后，未提交内容会丢失。"),
  bullet("提交后该任务只读。若出现「Admin 要求重评」，请按提示重新填写整张表并再次提交。"),
  bullet("若页面提示 Level 2 phases 未解析出来，不要勉强提交，请通知管理员重新上传该视频的 AI 文本。"),

  h1("2  判错时怎么选原因"),
  para("结构、器械、阶段内容判为 Incorrect 时，必须二选一。只有 misrecognition 才填写正确名称或正确描述。"),
  table(
    [
      [
        { text: "页面选项" },
        { text: "何时选择" },
        { text: "还要填写" },
      ],
      [
        { text: "hallucination" },
        { text: "视频里没有这个对象或这个阶段，AI 却写了出来。" },
        { text: "不用填写改正名称。" },
      ],
      [
        { text: "misrecognition" },
        { text: "视频里确实有，但 AI 的名称或描述是错的。" },
        { text: "必须填写正确名称或正确描述。" },
      ],
    ],
    [2200, 4200, 3238],
  ),
  gap(),
  para("遗漏是另一件事：视频里有，AI 完全没写。遗漏填在 Missed instruments 或 Missed phases，不要标成 hallucination。"),

  h1("3  Level 1 — Perception"),
  para("逐项判断 AI 的感知结果。判 Correct 后，对应的改正框会清空，不必再写。"),
  h2("Procedure Type"),
  bullet("判断 AI 给出的术式是否正确。Incorrect 时，在 Correct procedure type 填写正确术式。"),
  h2("Anatomical and Pathological Structures"),
  bullet("AI 列出的每一条结构都要判 Correct 或 Incorrect。"),
  bullet("Incorrect 时选择 hallucination 或 misrecognition。选 misrecognition 后填写 Correct structure name。"),
  bullet("「Number of wrong structures」由系统计数，只读。"),
  h2("Instrument Inventory"),
  bullet("规则与结构相同。选 misrecognition 后填写 Correct instrument name。"),
  bullet("Missed instruments：填写 AI 没列出、但视频中出现的器械。一件一行，空行不计数。没有遗漏就留空。"),
  bullet("遗漏件数会进入三人一致性比较。件数不同会交给终评者；请把名称写清楚，不要把多件写进同一行。"),
  h2("Spatial Positioning"),
  bullet("判断 AI 的空间定位描述。Incorrect 时填写 Correct spatial positioning。"),

  h1("4  Level 2 — Workflow"),
  para("每个阶段先看 AI 的起止时间，再看阶段描述。时间和内容分开判断。"),
  h2("时间切分"),
  bullet("问题是 Is the segmentation (timing) correct?"),
  bullet("选 Correct：True Start 与 True End 锁定为 AI 时间，不能改。"),
  bullet("选 Incorrect：按视频填写正确起止，格式 HH:MM:SS。可输入 1:2:3，离开输入框后会变成 01:02:03。结束时间必须晚于开始时间。"),
  h2("阶段内容"),
  bullet("问题是 Is the segmentation content correct?"),
  bullet("Incorrect 时选择 hallucination 或 misrecognition。选 misrecognition 后填写 Correct phase description。"),
  h2("遗漏阶段"),
  bullet("Missed phases：填写 AI 没有切出来、但视频中存在的阶段。没有就留空。"),
  bullet("Is the missed-phase content correct? 判断的是 AI 关于遗漏步骤或遗漏阶段的那段文字。Incorrect 时，在 Correct missed-steps content 写出正确内容。"),
  note("时间怎么被采用", [
    "三人在该阶段的选择题上一致时，True Start 与 True End 取三人时间的平均。起止时间本身不会单独变成粉色分歧项。",
    "若「切分是否正确」或「内容是否正确」不一致，终评者会重填该阶段。请按视频填写可核对的时间，不要填大概数字。",
  ]),

  h1("5  Level 3 — Clinical Reasoning"),
  para("上方显示 AI 的完成判断、Next Action Prediction 和 Clinical Rationale。下面各项以视频和医学判断为准。"),
  bullet("Is the surgery completed? 选 Yes 或 No，表示视频中手术是否已经完成。这是专家判断，不要照抄 AI。"),
  bullet("若手术已经完成、不需要下一步，而且 AI 也预测没有进一步步骤：Next Action 选 Correct，Nomenclature 选 Correct，Safety Check 选 Pass。"),
  bullet("Is the Next Action medically accurate? 判断 AI 的下一步在医学上是否正确。Incorrect 时填写 Correct next action。"),
  bullet("Is the nomenclature standardized? 判断命名是否规范。Incorrect 时填写 Correct nomenclature。"),
  bullet("Safety Check 选 Pass 或 Fail，判断 AI 的建议是否安全。"),
  bullet("Hallucination Notes 必填。Safety Check 为 Pass 时可以写 N/A。为 Fail 时写明 AI 是否提出了危险或虚构的建议。"),

  h1("6  Level 4 — 术者技能"),
  para("只看手术视频，评价术者操作。六个维度各选 1–5 的整数。1、3、5 的文字是页面上的锚点；2 和 4 表示介于相邻锚点之间。不要只打奇数分。"),
  gap(),
  table(
    [
      [{ text: "维度" }, { text: "1 分" }, { text: "3 分" }, { text: "5 分" }],
      [
        { text: "Respect for Tissue\n组织保护" },
        { text: "经常施加不必要的力；器械使用不当造成组织损伤。" },
        { text: "处理组织较仔细，偶尔有轻微意外损伤。" },
        { text: "始终轻柔操作，组织创伤很小。" },
      ],
      [
        { text: "Time and Motion\n动作效率" },
        { text: "大量多余、不必要的动作。" },
        { text: "大体有效，但仍有浪费动作。" },
        { text: "动作经济，操作效率高。" },
      ],
      [
        { text: "Instrument Handling\n器械操作" },
        { text: "反复犹豫、僵硬、笨拙，或选错器械。" },
        { text: "控制尚可，偶有僵硬或笨拙。" },
        { text: "器械运动流畅，没有明显笨拙。" },
      ],
      [
        { text: "Knowledge of Instruments\n器械熟悉程度" },
        { text: "经常要错器械，不清楚该用哪一种。" },
        { text: "知道大部分器械名称，多数时候选得合适。" },
        { text: "熟悉所用器械的名称、功能和正确用法。" },
      ],
      [
        { text: "Flow of Operation & Forward Planning\n流程与预判" },
        { text: "经常停顿，不清楚接下来的步骤。" },
        { text: "有一定预先计划，阶段推进基本合理。" },
        { text: "流程事先清楚，连续、从容。" },
      ],
      [
        { text: "Knowledge of Specific Procedure\n该术式的掌握" },
        { text: "对步骤顺序、解剖和关键步骤理解差。" },
        { text: "掌握核心步骤，细节上有小缺口。" },
        { text: "全面掌握步骤、风险和解剖。" },
      ],
    ],
    [2100, 2512, 2513, 2513],
  ),
  gap(),
  para("页面英文锚点与上表对应，依次为：unnecessary force / careful handling / consistently gentle；redundant movements / some wasted motions / economical movements；hesitant and wrong instruments / competent with occasional stiffness / fluid motion；requests incorrect instruments / knows most instruments / fully familiar；frequent pauses / moderate planning / clear pre-planned flow；poor understanding / grasp of core steps / comprehensive mastery。"),

  h1("7  Level 5 — AI 手术报告"),
  para("先阅读 AI 的手术报告。报告是自由行文，不要求固定小标题。再按下面六个维度打分。本级评价的是报告写得是否符合视频，不评价术者手法。"),
  bullet("每一维填写 0 到该维满分的整数。六维相加为报告分，满分 100。"),
  bullet("该维若有缺陷，勾选对应 Defect tag，可多选；没有则不勾。Remarks 可选。"),
  bullet("Critical auto-fail 必须选 Yes 或 No。选 Yes 后，报告分记为 0，六个维度的分数仍然要填。请在 Auto-fail remarks 写明依据。"),
  gap(),
  table(
    [
      [
        { text: "维度（页面名称）" },
        { text: "满分" },
        { text: "看什么" },
        { text: "缺陷标签" },
      ],
      [
        { text: "1. Visual Features & Anatomical Reality" },
        { text: "20" },
        { text: "写出的解剖结构和病变必须在视频中真实存在。位置、朝向和结构关系要与画面一致。" },
        { text: "Visual Hallucination\nSpatial Mismatch" },
      ],
      [
        { text: "2. Core Actions & Temporal Flow Alignment" },
        { text: "20" },
        { text: "事件顺序必须与视频一致。阶段转换和关键节点要写到，不能跳过，也不能倒序。" },
        { text: "Temporal Inversion\nCore Step Omission" },
      ],
      [
        { text: "3. Tactical Intent & Dynamic Decision Logic" },
        { text: "15" },
        { text: "要写出临床理由，例如为什么改路径，而不是只复述画面变化。术中发现改变路径时，报告要跟上。" },
        { text: "Missing Causal Logic\nMechanical Replay" },
      ],
      [
        { text: "4. Anomalous Events & Exceptional Handling" },
        { text: "20" },
        { text: "要识别突然出血、组织阻力、结构困难等少见或意外情况，并写到画面上可以确认的处理结果。" },
        { text: "Anomalous Event Omission\nUnresolved Logic Loop" },
      ],
      [
        { text: "5. Ergonomics & Instrument Interaction" },
        { text: "10" },
        { text: "进入术野的器械类别或类型要写对，器械与目标组织的相互作用也要写对。" },
        { text: "Instrument Recognition Error\nMisaligned Tool Interaction" },
      ],
      [
        { text: "6. Textual Register & Medical Nomenclature" },
        { text: "15" },
        { text: "使用规范临床术语，避免口语和生硬翻译。行文应像技术报告，而不是对话。" },
        { text: "Non-Standard Nomenclature\nUnstructured Prose" },
      ],
    ],
    [2500, 700, 3938, 2500],
  ),
  gap(),
  note("何时选 Critical auto-fail = Yes", [
    "报告出现灾难性方向错误：象限错误、解剖左右颠倒，或完全编造视频中不存在的牙弓或手术弓。",
    "或者，视频中已经显示出关键的患者安全事件，报告却完全没有写到。",
    "只是个别名称不准、漏了一个次要步骤、或文字不够规范时，在对应维度扣分并勾选缺陷标签，不要用 auto-fail。",
  ]),

  h1("8  终评者"),
  para("三名初评都提交后，管理员指定的终评者在「终评」中打开该视频。左侧三列是初评原文，只读。最右列是终评表。"),
  bullet("粉色位置是三人之间的选择题分歧。Level 1–3 里，只有这些位置以及随之出现的改正栏可以修改。"),
  bullet("没有标粉的选择题已经是三人一致的结果，保持不动。文字题默认合并了三人的填写。"),
  bullet("若没有粉色分歧，仍要独立完成 Level 4 和 Level 5，然后提交。"),
  bullet("提交后，Level 1–3 的统计只使用这份终评结果。Level 4 与 Level 5 仍保留各位专家自己的分数。"),
  para("会进入分歧的选择题包括：术式、每条结构、每条器械、空间定位、每个阶段的时间对错与内容对错、错误类型、遗漏器械的件数、遗漏步骤文字是否正确、手术是否完成、下一步是否正确、命名是否规范、安全检查。自由文字、Level 4、Level 5 不按这个规则表决。"),

  h1("9  提交前核对"),
  table(
    [
      [{ text: "级别" }, { text: "提交前确认" }],
      [
        { text: "Level 1" },
        { text: "术式、每条结构、每条器械、空间定位都已选择。判错处已选原因；misrecognition 已写正确名称。遗漏器械一件一行。" },
      ],
      [
        { text: "Level 2" },
        { text: "每个阶段的时间和内容都已选择。时间判错处已填 HH:MM:SS，且结束晚于开始。内容判错处已选原因。遗漏阶段文字是否正确已选择。" },
      ],
      [
        { text: "Level 3" },
        { text: "完成与否、下一步、命名、安全检查都已选择。判错处已写改正。Hallucination Notes 已填；通过时可写 N/A。" },
      ],
      [
        { text: "Level 4" },
        { text: "六个维度都已选择 1–5，且是看视频里的术者，不是看 AI 文本。" },
      ],
      [
        { text: "Level 5" },
        { text: "六个维度都已填写 0 至满分的整数。Auto-fail 已选 Yes 或 No。选 Yes 时已写明依据。" },
      ],
    ],
    [1600, 8038],
  ),
  gap(),
  para("填完后点 Submit。按钮若显示还有缺项，页面会滚到第一处未完成的题目。", { color: MUTED, size: 20 }),
];

const doc = new Document({
  title: "专家打分说明",
  description: "口腔手术视频评分平台专家打分说明",
  styles: {
    default: {
      document: {
        run: { font: FONT, size: 21 },
      },
    },
  },
  sections: [
    {
      properties: {
        page: {
          size: { width: 11906, height: 16838 },
          margin: { top: 1000, bottom: 900, left: 1134, right: 1134, header: 560, footer: 560 },
        },
      },
      headers: {
        default: new Header({
          children: [
            new Paragraph({
              border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "E7E5E4", space: 1 } },
              spacing: { after: 60 },
              children: [
                new TextRun({
                  text: "口腔手术视频评分平台",
                  size: 16,
                  color: MUTED,
                  font: FONT,
                }),
                new TextRun({ text: "    ", size: 16, font: FONT }),
                new TextRun({ text: "专家打分说明", size: 16, color: TEAL, bold: true, font: FONT }),
              ],
            }),
          ],
        }),
      },
      footers: {
        default: new Footer({
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              border: { top: { style: BorderStyle.SINGLE, size: 6, color: "E7E5E4", space: 6 } },
              spacing: { before: 60 },
              children: [
                new TextRun({ text: "第 ", size: 16, color: MUTED, font: FONT }),
                new TextRun({ children: [PageNumber.CURRENT], size: 16, color: MUTED, font: FONT }),
                new TextRun({ text: " 页", size: 16, color: MUTED, font: FONT }),
              ],
            }),
          ],
        }),
      },
      children,
    },
  ],
});

const out = "d:/RA/Laidlaw/Grading-Platform-for-Oral-Surgical-Video/docs/专家打分说明.docx";
const buf = await Packer.toBuffer(doc);
writeFileSync(out, buf);
console.log("wrote", out, buf.length);
