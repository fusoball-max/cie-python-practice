window.CIE_SYLLABUS_DATA = {
  overview: {
    title: "中國電子學會 · 全國青少年軟件編程等級考試（Python 1-2級）",
    examTime: "60 分鐘",
    totalScore: "100 分（60 分及格）",
    structure: [
      { part: "單項選擇題", count: "約 25 題", score: "約 50 分", focus: "概念辨析、語法規則、輸出預測、運算優先級、Turtle 參數" },
      { part: "判斷題", count: "約 10 題", score: "約 20 分", focus: "命名合法性、資料型別特性、切片/range 邊界、流程控制正誤" },
      { part: "編程實操題", count: "2 ~ 3 題", score: "約 30 分", focus: "一級重順序運算與 Turtle 繪圖；二級重分支循環、列表/字串/字典綜合應用" }
    ]
  },
  level1: [
    {
      topic: "開發環境與IDLE",
      points: [
        "認識 IDLE、VS Code、Jupyter Notebook 等常見 Python 開發環境",
        "熟練 IDLE 交互式模式（>>>）與腳本式模式（New File / F5 執行 / .py 存檔）切換",
        "掌握單行註解（#）、多行註解與嚴格縮排規範"
      ]
    },
    {
      topic: "變數與命名規則",
      points: [
        "變數命名規則：字母/數字/底線/Unicode、不可數字開頭、不可為保留字、區分大小寫",
        "掌握動態型別賦值與多元交換（x, y = y, x）",
        "認識常見保留字：True, False, None, if, elif, else, for, while, class, def, import 等"
      ]
    },
    {
      topic: "輸入輸出與型別轉換",
      points: [
        "IPO 編程範式：輸入 input() → 處理 → 輸出 print()",
        "牢記 input() 永遠回傳 str，數值計算前必用 int() / float() 轉換",
        "print() 的 sep 與 end 參數控制；type() 檢視資料型別"
      ]
    },
    {
      topic: "運算子與表達式",
      points: [
        "算術運算：+ - * /（必回傳浮點） //（整除） %（取餘） **（乘冪）",
        "比較運算：== != > < >= <=（支援鏈式比較如 0 <= x <= 100）",
        "邏輯運算：not > and > or；優先級：() > ** > * / // % > + - > 比較 > not > and > or"
      ]
    },
    {
      topic: "Turtle海龜繪圖",
      points: [
        "畫布直角座標系：原點 (0,0) 在中心，預設朝右（0°）",
        "運動控制：fd/forward, bk/backward, lt/left, rt/right, goto, setheading/seth, circle(r, extent, steps), dot(d, color)",
        "畫筆狀態：penup/pu, pendown/pd, pensize/width, pencolor, fillcolor, color, begin_fill, end_fill, speed(0最快), hideturtle/ht"
      ]
    }
  ],
  level2: [
    {
      topic: "列表與元組",
      points: [
        "列表 list（可變）：正/負索引、切片 [start:stop:step] 左閉右開",
        "列表增刪改排：append vs extend、insert、pop vs remove vs del、sort() 原地回傳 None vs sorted() 回傳新列表",
        "元組 tuple（不可變）：單元素必須加逗號 (5,)，支援索引切片遍歷但不可原地修改"
      ]
    },
    {
      topic: "字串進階操作",
      points: [
        "字串不可變：所有字串方法皆回傳新字串，不改變原字串",
        "常用方法：split() 拆成列表、join() 拼接、replace() 替換、find()（找不到回傳 -1）vs index()（找不到報錯）、strip/upper/lower/count",
        "經典技巧：s[::-1] 反轉字串、in/not in 子字串判斷"
      ]
    },
    {
      topic: "字典集合與range",
      points: [
        "字典 dict：鍵值對 {k: v}，鍵必須唯一且不可變（不能用 list 當鍵），安全取值 d.get(k, default)",
        "集合 set：無序、元素互異（自動去重），空集合必須寫 set()（{} 是空字典）",
        "range(start, stop, step)：左閉右開整數序列，支援負步長遞減"
      ]
    },
    {
      topic: "分支結構",
      points: [
        "單分支 if、二分支 if-else、多分支 if-elif-else 與分支巢狀",
        "注意多分支的條件順序（高門檻優先）與互斥特性",
        "典型應用：閏年判斷、分段計費、成績等第、三角形構成條件"
      ]
    },
    {
      topic: "循環與流程控制",
      points: [
        "for 遍歷循環（搭配 range/list/str/dict）與 while 條件循環（必防死循環）",
        "break（終止整個內層循環）與 continue（跳過本次剩餘語句進入下一輪）",
        "巢狀循環與循環配 else；典型應用：累加累乘、質數判斷、九九乘法表、打擂台求極值"
      ]
    }
  ],
  turtleCheatSheet: [
    { cmd: "forward(d) / fd(d)", desc: "向目前方向前進 d 像素" },
    { cmd: "backward(d) / bk(d)", desc: "向相反方向後退 d 像素（不改變朝向）" },
    { cmd: "left(deg) / lt(deg)", desc: "逆時針向左轉 deg 度" },
    { cmd: "right(deg) / rt(deg)", desc: "順時針向右轉 deg 度" },
    { cmd: "goto(x, y)", desc: "直接移動到絕對座標 (x, y)（落筆會畫線）" },
    { cmd: "setheading(deg) / seth(deg)", desc: "設定絕對朝向角度（0東、90北、180西、270南）" },
    { cmd: "circle(r, extent, steps)", desc: "畫圓/弧/正多邊形：r>0圓心在左側，r<0圓心在右側" },
    { cmd: "dot(size, color)", desc: "在當前位置畫「直徑」為 size 的實心圓點" },
    { cmd: "penup() / pendown()", desc: "抬筆（移動不畫線）／落筆（移動畫線）" },
    { cmd: "color(pen, fill)", desc: "同時設定邊框色與填充色" },
    { cmd: "begin_fill() ... end_fill()", desc: "標記閉合圖形的填色起點與終點" },
    { cmd: "speed(0~10)", desc: "繪圖速度：1最慢，10很快，0最快（無動畫）" },
    { cmd: "hideturtle() / showturtle()", desc: "隱藏／顯示小海龜游標（不影響繪圖）" }
  ],
  dataTypesCompare: [
    { type: "list 列表", literal: "[1, 2, 3]", mutable: "可變", ordered: "有序（可索引切片）", dup: "允許重複", note: "最常用容器，append/pop/sort" },
    { type: "tuple 元組", literal: "(1, 2) / (5,)", mutable: "不可變", ordered: "有序（可索引切片）", dup: "允許重複", note: "單元素必加逗號，可作字典鍵" },
    { type: "str 字串", literal: "'abc' / \"abc\"", mutable: "不可變", ordered: "有序（可索引切片）", dup: "允許重複", note: "split/join/replace 回傳新字串" },
    { type: "dict 字典", literal: "{'a': 1} / {}", mutable: "可變", ordered: "按鍵存取（3.7+保序）", dup: "鍵唯一、值可重複", note: "鍵必須不可變；{} 為空字典" },
    { type: "set 集合", literal: "{1, 2} / set()", mutable: "可變", ordered: "無序（不可索引）", dup: "自動去重", note: "空集合必須寫 set()" },
    { type: "range 範圍", literal: "range(1, 5)", mutable: "不可變", ordered: "有序（惰性序列）", dup: "無重複", note: "左閉右開，僅接受整數參數" }
  ]
};
