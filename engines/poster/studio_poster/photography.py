"""把商品资料、品类方案与场景合成可编辑的八段摄影参数。"""

from dataclasses import asdict, dataclass

from .catalog import OUTDOOR, PLATFORM_STYLE, PLATFORMS, SCENES, look

# 标签与 src/render-plan.mjs 的替换规则对应，改名时两边一起改。
LABELS = {
    "subject_text": "主体",
    "composition_text": "构图",
    "lens_text": "镜头",
    "lighting_text": "布光",
    "material_text": "材质",
    "background_text": "背景",
    "style_text": "风格",
    "marketing_text": "文案",
}
BASE_NEGATIVE = (
    "商品变形、包装改色、标签文字错乱、多余商品、重复主体、肢体残缺、"
    "水印、二维码、价格贴、促销角标、噪点、模糊、过度锐化、画面脏污"
)
LENS = {
    "main": "85mm 中长焦，f/11 小光圈，机位与商品中线齐平，整件商品清晰",
    "scene": "50mm 标准镜头，f/4 光圈，机位略高于台面，商品合焦而远景柔化",
    "selling_point": "70mm 镜头，f/8 光圈，平视机位，商品清晰且留白区域平整",
}
COMPOSITION = {
    "main": "商品水平居中，约占画面高度八成，四周留出安全边距",
    "scene": "商品水平居中，约占画面高度六成，前景简洁，环境只作衬托",
    "selling_point": "商品位于左侧，约占画面宽度五成半，右侧保持干净供标题排版",
}


@dataclass
class ModuleParams:
    subject_text: str
    lens_text: str
    lighting_text: str
    material_text: str
    composition_text: str
    background_text: str
    style_text: str
    marketing_text: str

    def model_dump(self):
        return asdict(self)


def usage_of(scene, title, subtitle):
    if title or subtitle:
        return "selling_point"
    return "main" if scene == "white" else "scene"


def reference(top, sub):
    """该品类的拍摄参考，随方案一起交给合成模型，也供编辑查看。"""
    v = look(top, sub)
    return {
        "ref": v.ref,
        "atmosphere": v.atmosphere,
        "lighting": v.lighting,
        "tips": v.tips,
        "negative": v.avoid,
    }


def build(top, sub, platform, scene, title="", subtitle=""):
    v = look(top, sub)
    usage = usage_of(scene, title, subtitle)
    style = [v.style, PLATFORM_STYLE[platform]]
    if scene in OUTDOOR:
        lighting = "日光从左侧斜照，右侧白色反光板补光，投影方向与环境一致"
    else:
        lighting = v.lighting
    if scene != "white":
        style.append("氛围：" + v.atmosphere)
    exact = "，".join(
        f"{field}「{value}」" for field, value in [("标题", title), ("副标题", subtitle)] if value
    )
    return ModuleParams(
        subject_text="以参考图中的商品为唯一主角，外形、比例、颜色、标签与商标保持原样",
        lens_text=LENS[usage],
        lighting_text=lighting,
        material_text=v.material,
        composition_text=COMPOSITION[usage],
        background_text=SCENES[scene] + "，不遮挡商品标签",
        style_text="。".join(style),
        marketing_text=(
            f"仅在预留位置逐字排入{exact}，不添加其他宣传文字、背书或价格"
            if exact
            else "包装原字和商标保持清晰，不另加文案、水印或图标"
        ),
    )


def assemble(params, platform, ratio, name, facts=()):
    head = f"{PLATFORMS[platform]}商品摄影，画幅{ratio}，商品「{name}」。"
    if facts:
        head += f"资料「{'、'.join(facts)[:120]}」，仅还原可见细节。"
    values = params.model_dump()
    return "\n".join([head, *(f"【{label}】{values[key]}" for key, label in LABELS.items())])


def negative(top, sub):
    return "，".join(f"{BASE_NEGATIVE}、{look(top, sub).avoid}".split("、"))
