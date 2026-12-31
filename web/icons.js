// 映物自有图标：24×24 网格，按基本几何图形绘制，描边样式由 core.js 的 icon() 统一设置。
const icons = (() => {
  const p = (d) => '<path d="' + d + '"/>'
  const c = (x, y, r) => '<circle cx="' + x + '" cy="' + y + '" r="' + r + '"/>'
  const r = (x, y, w, h, rx = 1.5) =>
    '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + rx + '"/>'

  const ring = c(12, 12, 9)
  const panel = r(3, 4, 18, 16, 2)
  const sheet = p('M5 3h9l5 5v13H5zM14 3v5h5')
  const folder = p('M3 19V5h6l2.5 3H21v11z')
  const hills = p('M3.5 17l5-5 4 4 2.5-2.5 5 5')
  const openFrame = p('M12 4.5H3V20h17.5v-7')
  const corners = p('M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5')
  const shield = p('M12 3l8 3v6c0 4.4-3 7.5-8 9.5-5-2-8-5.1-8-9.5V6z')
  const pencil = p('M4 16.5L15.5 5l3.5 3.5L7.5 20H4zM12.8 7.7l3.5 3.5')
  const board = p('M8 5H5v16h14V5h-3') + r(8, 3, 8, 4, 1)
  const cloud = p('M7 19a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.4 4.8 4.8 0 0 1 17.3 19z')
  const lens = c(10.5, 10.5, 7) + p('M15.7 15.7L21 21')
  const camera = p('M3 7h4.5l2-3h5l2 3H21v13H3z')
  const speaker = p('M3 9.5v5h4l5 4.5V5L7 9.5z')
  const turnLeft = p('M4 4.5v5h5M4.4 9.5A8.4 8.4 0 1 1 3.8 14')
  const plane = p('M12 3l9.5 5L12 13 2.5 8zM3 12.5l9 4.7 9-4.7')
  const tick = p('M8 12.4l2.8 2.8 5.2-6')
  const lowTick = p('M8.5 14.3l2.5 2.5 4.5-5')
  const alarm = p('M12 7.5v5.5M12 16.4h.01')
  const dots = c(5, 12, 1) + c(12, 12, 1) + c(19, 12, 1)
  const warning = p('M12 3.5l10 17H2zM12 10v4.6M12 17.4h.01')

  return {
    // 方向与基本操作
    Plus: p('M12 4.5v15M4.5 12h15'),
    Minus: p('M4.5 12h15'),
    X: p('M5.5 5.5l13 13M18.5 5.5l-13 13'),
    Check: p('M4.5 12.5l5 5 10-11'),
    CheckCheck: p('M2 12.5L6.5 17 15 7M11.5 16l1 1 9-10'),
    ArrowRight: p('M4 12h16M13.5 5.5L20 12l-6.5 6.5'),
    ArrowLeft: p('M20 12H4M10.5 5.5L4 12l6.5 6.5'),
    ArrowUp: p('M12 20V4M5.5 10.5L12 4l6.5 6.5'),
    ArrowDown: p('M12 4v16M5.5 13.5L12 20l6.5-6.5'),
    ArrowUpRight: p('M6 18L18 6M8.5 6H18v9.5'),
    ArrowDownToLine: p('M12 3v13.5M6 10.5l6 6 6-6M5 21h14'),
    ArrowUpFromLine: p('M12 17V3.5M6 9.5l6-6 6 6M5 21h14'),
    MoveRight: p('M3 7v10M6.5 12H21M17 8l4 4-4 4'),
    Move: p('M12 3v18M3 12h18M9.3 5.7L12 3l2.7 2.7M9.3 18.3L12 21l2.7-2.7M5.7 9.3L3 12l2.7 2.7M18.3 9.3L21 12l-2.7 2.7'),
    ChevronUp: p('M5.5 15.5L12 9l6.5 6.5'),
    ChevronDown: p('M5.5 8.5L12 15l6.5-6.5'),
    ChevronLeft: p('M15.5 5.5L9 12l6.5 6.5'),
    ChevronRight: p('M8.5 5.5L15 12l-6.5 6.5'),
    Undo2: p('M8 4.5L3.5 9 8 13.5M3.5 9H14a5.5 5.5 0 0 1 0 11H8'),
    Redo2: p('M16 4.5L20.5 9 16 13.5M20.5 9H10a5.5 5.5 0 0 0 0 11h6'),
    RotateCcw: turnLeft,
    RotateCw: p('M20 4.5v5h-5M19.6 9.5A8.4 8.4 0 1 0 20.2 14'),
    RefreshCw: p('M4 10.5a8.2 8.2 0 0 1 14.5-3.7L20.5 9M20.5 4v5h-5M20 13.5a8.2 8.2 0 0 1-14.5 3.7L3.5 15M3.5 20v-5h5'),
    Repeat: p('M17 3l3.5 3.5L17 10M20.5 6.5H4V12M7 21l-3.5-3.5L7 14M3.5 17.5H20V12'),
    Replace: r(3, 3, 8, 8) + r(13, 13, 8, 8) + p('M14.5 6H19v4.5M17 8.5l2 2 2-2M9.5 18H5v-4.5M3 15.5l2-2 2 2'),
    Upload: p('M4 15v5h16v-5M12 15.5V4M7 9l5-5 5 5'),
    Download: p('M4 15v5h16v-5M12 4v11.5M7 10.5l5 5 5-5'),
    ExternalLink: p('M10 5H4v15h15v-6M14 3.5h6.5V10M20.5 3.5L11 13'),
    Copy: r(8, 8, 13, 13) + p('M16 8V3H3v13h5'),
    Trash2: p('M4 6.5h16M9 6.5v-3h6v3M6 6.5l1 14h10l1-14M10 10.5v6M14 10.5v6'),
    Scissors: c(6, 6, 2.7) + c(6, 18, 2.7) + p('M8.2 7.7L20 17.5M8.2 16.3L20 6.5'),
    Save: p('M4 4h12l4 4v12H4zM8 4v5h7V4M8 20v-6h8v6'),
    Link2: p('M10 8H7.5a4 4 0 0 0 0 8H10M14 8h2.5a4 4 0 0 1 0 8H14M8.5 12h7'),
    MoreHorizontal: dots,
    Ellipsis: dots,
    Dot: c(12, 12, 1),

    // 状态
    CircleCheck: ring + tick,
    CheckCircle2: ring + tick,
    CircleAlert: ring + alarm,
    CircleHelp: ring + p('M9.3 9.6a2.7 2.7 0 1 1 4.3 2.2c-1 .7-1.6 1.1-1.6 2.1M12 16.8h.01'),
    Info: ring + p('M12 11.2v5.3M12 7.6h.01'),
    AlertTriangle: warning,
    TriangleAlert: warning,
    ShieldCheck: shield + tick,
    ShieldAlert: shield + alarm,
    BadgeCheck: p('M8.3 3h7.4L21 8.3v7.4L15.7 21H8.3L3 15.7V8.3z') + tick,
    LoaderCircle: p('M12 3a9 9 0 1 1-9 9'),
    Loader: p('M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.9 2.9M15.5 15.5l2.9 2.9M5.6 18.4l2.9-2.9M15.5 8.5l2.9-2.9'),
    Clock3: ring + p('M12 7v5h4.5'),
    History: turnLeft + p('M12 8.5v4.3l3 1.9'),
    CloudCheck: cloud + p('M9 13.6l2.2 2.2 4-4.4'),
    CloudUpload: p('M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 8.4a4.8 4.8 0 0 1-.7 9.6M12 21v-9M8.8 15l3.2-3 3.2 3'),
    Lock: r(5, 10.5, 14, 10.5) + p('M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2.5'),
    Eye: p('M2 12c3-4.7 6.2-7 10-7s7 2.3 10 7c-3 4.7-6.2 7-10 7s-7-2.3-10-7z') + c(12, 12, 3),
    EyeOff: p('M3 9.5c2.5 3.7 5.5 5.5 9 5.5s6.5-1.8 9-5.5M12 15v4M6.6 13.5l-2 3.2M17.4 13.5l2 3.2'),

    // 图片与文件
    Image: panel + hills + c(16, 8.7, 1.6),
    Images: r(3, 7.5, 14, 13) + p('M7 3.5h14v13M3.5 18l3.8-4 3 3 2.2-2.2 4 4') + c(12.8, 11, 1),
    ImagePlus: openFrame + hills + p('M18.5 2.5v6.6M15.2 5.8h6.6'),
    ImageDown: openFrame + hills + p('M18.5 2.5v7M15.6 6.8l2.9 2.8 2.9-2.8'),
    ImageUp: openFrame + hills + p('M18.5 9.6v-7M15.6 5.3l2.9-2.8 2.9 2.8'),
    GalleryHorizontalEnd: r(8.5, 4, 12.5, 16) + p('M5.5 6v12M2.5 8v8'),
    FileText: sheet + p('M8.5 12h7M8.5 16h7'),
    FileCheck2: sheet + lowTick,
    FileVideo: sheet + p('M10 11.5v6l5-3z'),
    FileImage: sheet + p('M5.5 18.5l4-4 3 3 2-2 4 4') + c(9.5, 10, 1.2),
    FileDown: sheet + p('M12 11v6.7M9 14.8l3 2.9 3-2.9'),
    Folder: folder,
    FolderOpen: p('M3 19V5h6l2.5 3H19v3M3 19l3.5-8H22l-3.5 8z'),
    FolderOutput: folder + p('M8 13.5h8M13.2 10.7l2.8 2.8-2.8 2.8'),
    FolderCheck: folder + p('M8.5 13.4l2.5 2.5 4.5-4.7'),
    FolderPlus: folder + p('M12 10.5v6M9 13.5h6'),
    Archive: r(3, 4, 18, 5, 1) + p('M5 9v11h14V9M10 13h4'),
    Clipboard: board,
    ClipboardCheck: board + lowTick,
    BookOpen: p('M12 6.5c-2-1.5-5-2-9-2v14c4 0 7 .5 9 2 2-1.5 5-2 9-2v-14c-4 0-7 .5-9 2zM12 6.5v14'),
    Bookmark: p('M6 3.5h12v17L12 16l-6 4.5z'),
    Heart: p('M12 20.5l-8-8.1a5 5 0 0 1 7.1-7l.9.9.9-.9a5 5 0 0 1 7.1 7z'),

    // 商品
    Package: p('M4 9h16v11H4zM4 9l2.5-5h11L20 9M12 4v5M9 13.5h6'),
    PackageOpen: p('M4.5 10h15v10.5h-15zM4.5 10L2 5.5h7.5L12 10l2.5-4.5H22L19.5 10M12 10v4'),
    Box: p('M12 2.5l8.5 4.7v9.6L12 21.5l-8.5-4.7V7.2zM3.5 7.2L12 12l8.5-4.8M12 12v9.5'),
    Boxes: r(8.2, 3.3, 7.6, 7.6, 1) + r(3, 13.3, 7.6, 7.6, 1) + r(13.4, 13.3, 7.6, 7.6, 1),

    // 视频与声音
    Clapperboard: p('M3.5 10.5h17V20h-17zM3.5 10.5l-.8-3.7L19.3 3l.8 3.7zM8 5.7l2.7 3M13.2 4.5l2.7 3'),
    Film: panel + p('M8 4v16M16 4v16M3 9.3h5M3 14.7h5M16 9.3h5M16 14.7h5'),
    Video: r(2.5, 6, 12.5, 12, 2) + p('M15 10.5l6.5-4v11l-6.5-4'),
    Camera: camera + c(12, 13, 3.7),
    SwitchCamera: camera + p('M8.5 12h7l-2.2-2.2M15.5 15h-7l2.2 2.2'),
    Aperture: ring + p('M16.2 12L10.2 3.2M14.1 15.6L18.7 6M9.9 15.6l10.6-.8M7.8 12l6 8.8M9.9 8.4L5.3 18M14.1 8.4l-10.6.8'),
    Play: p('M7 4.5v15L19.5 12z'),
    Pause: r(6, 5, 4, 14, 1) + r(14, 5, 4, 14, 1),
    Square: r(5, 5, 14, 14, 2),
    CirclePlay: ring + p('M10 8.2v7.6l6-3.8z'),
    CirclePause: ring + p('M9.8 9v6M14.2 9v6'),
    Volume2: speaker + p('M15.5 9a4.5 4.5 0 0 1 0 6M18.2 6a8.6 8.6 0 0 1 0 12'),
    VolumeX: speaker + p('M16 9.5l5 5M21 9.5l-5 5'),
    Music: c(6.5, 18, 2.5) + c(17.5, 16, 2.5) + p('M9 18V6l11-2.5V16'),

    // 编辑
    Pencil: pencil,
    PenLine: pencil + p('M12.5 20H20'),
    SquarePen: p('M11 4H4v16h16v-7M9.5 14.5v-3L18 3l3 3-8.5 8.5z'),
    PenTool: p('M12 3l6 9-3.5 6h-5L6 12zM12 3v7.5M9.5 21h5') + c(12, 12, 1.5),
    Type: p('M5 7.5v-3h14v3M12 4.5v15M9 19.5h6'),
    AlignLeft: p('M3.5 6h17M3.5 12h11M3.5 18h14'),
    AlignCenter: p('M3.5 6h17M6.5 12h11M5 18h14'),
    AlignRight: p('M3.5 6h17M9.5 12h11M6.5 18h14'),
    Crop: p('M7 2.5V17h14.5M2.5 7H17v14.5'),
    Palette: p('M12 3a9 9 0 1 0 0 18c2 0 2.3-1.6 1.5-2.9-.9-1.5.1-3.1 1.8-3.1H18a3 3 0 0 0 3-3c0-5-4-9-9-9z') + c(7.5, 12.5, 0.9) + c(9.5, 8, 0.9) + c(14.5, 7.6, 0.9),
    Blend: c(9, 9, 6) + c(15, 15, 6),
    Sparkles: p('M10 4l2 5.7 5.5 2.3-5.5 2.3L10 20l-2-5.7L2.5 12 8 9.7zM19 2.8v4.6M16.7 5.1h4.6M19 17v3.6M17.2 18.8h3.6'),
    WandSparkles: p('M3.5 17.5l11-11 3 3-11 11zM12 9l3 3M20 2.5v3.6M18.2 4.3h3.6M7 3.5v4M5 5.5h4M19.5 14v4M17.5 16h4'),
    Settings: p('M7.7 4.5h8.6L20.6 12l-4.3 7.5H7.7L3.4 12z') + c(12, 12, 3.2),
    Settings2: p('M3 7.5h9M18 7.5h3M3 16.5h3M12 16.5h9') + c(15, 7.5, 3) + c(9, 16.5, 3),
    SlidersHorizontal: p('M3 6h12M15 3.5v5M18.5 6H21M3 12h2.5M9 9.5v5M9 12h12M3 18h10M13 15.5v5M16.5 18H21'),
    MousePointer2: p('M4.5 3.5l15.5 7-6.7 2.8L10.5 20z'),
    SquareDashedMousePointer: p('M3 7V3h4M11 3h3M18 3h3v4M3 11v3M3 18v3h4M11.5 11.5l9.5 4-4.1 1.5-1.4 4.1z'),
    Search: lens,
    ZoomIn: lens + p('M10.5 7.5v6M7.5 10.5h6'),
    ZoomOut: lens + p('M7.5 10.5h6'),
    Scan: corners,
    ScanLine: corners + p('M6.5 12h11'),
    ScanText: corners + p('M7.5 8.5h9M7.5 12h9M7.5 15.5h5'),
    ScanEye: corners + p('M6 12c1.8-2.6 3.8-3.9 6-3.9s4.2 1.3 6 3.9c-1.8 2.6-3.8 3.9-6 3.9S7.8 14.6 6 12z') + c(12, 12, 1),
    Maximize: p('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'),
    Minimize: p('M9 4v5H4M15 4v5h5M20 15h-5v5M4 15h5v5'),
    Expand: p('M14 4h6v6M20 4l-6.5 6.5M10 20H4v-6M4 20l6.5-6.5'),
    Shrink: p('M19.5 10H14V4.5M14 10l6.5-6.5M4.5 14H10v5.5M10 14l-6.5 6.5'),

    // 布局与列表
    Layers: plane,
    Layers3: plane + p('M3 16.5l9 4.7 9-4.7'),
    ListTodo: p('M3 6l2 2 3.5-4M12 6h9M12 12.5h9M12 19h9') + r(3.5, 10.5, 4, 4, 0.8) + r(3.5, 17, 4, 4, 0.8),
    ListRestart: p('M3 5.5h18M3 11.5h6M3 17.5h6M13 10v4h4M13.4 14a4 4 0 1 1 .5 4.4'),
    PanelLeft: panel + p('M9 4v16'),
    PanelRight: panel + p('M15 4v16'),
    PanelRightOpen: panel + p('M15 4v16M10.5 9l-3 3 3 3'),
    PanelsTopLeft: panel + p('M3 9h18M9 9v11'),
    Columns2: panel + p('M12 4v16'),
    Rows3: panel + p('M3 9.3h18M3 14.7h18'),
    Grid2X2: panel + p('M12 4v16M3 12h18'),
    SplitSquareHorizontal: p('M8 5H3v14h5M16 5h5v14h-5M12 3v18'),
    LayoutGrid: r(3.5, 3.5, 7, 7) + r(13.5, 3.5, 7, 7) + r(3.5, 13.5, 7, 7) + r(13.5, 13.5, 7, 7),
    LayoutTemplate: r(3, 3.5, 18, 6) + r(3, 13, 8, 7.5) + r(14.5, 13, 6.5, 7.5),
    Frame: corners + r(7.5, 8.5, 9, 7),
    Flow: r(3, 3.5, 6, 6) + r(15, 14.5, 6, 6) + p('M9 6.5h9v8'),
    Diamond: p('M12 3l9 9-9 9-9-9z'),

    // 环境与设备
    Sun: c(12, 12, 4) + p('M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3L7 7M17 17l1.7 1.7M5.3 18.7L7 17M17 7l1.7-1.7'),
    Snowflake: p('M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6M9.3 4.4L12 7l2.7-2.6M9.3 19.6L12 17l2.7 2.6'),
    User: c(12, 8, 4) + p('M4 21c.5-4.4 3.4-6.5 8-6.5s7.5 2.1 8 6.5'),
    Monitor: r(2.5, 4, 19, 13) + p('M12 17v3.5M7.5 20.5h9'),
    Smartphone: r(6.5, 2.5, 11, 19, 2.5) + p('M10.5 18h3'),
  }
})()
