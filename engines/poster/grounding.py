"""Keep model suggestions distinct from confirmed facts.

Models tend to add new sales claims. Restrict final drafts to
the labels and order picked by the model from supplied source phrases.
"""

import re
import unicodedata

DRINK = re.compile(
    r"饮[料品]|果汁|汽水|气泡水|果饮|苏打水|橙汁|果味水|橙味水|碳酸饮|\b(?:juice|soda|drink)\b",
    re.IGNORECASE,
)
CLAIM = re.compile(
    r"\d+%|糖|脂|低卡|低热|热量|卡路里|维生素|蛋白|膳食|营养|有机|原料|成分|配方|健康|补充|有益|强化|功效|缓解|舒缓|治疗|改善|增强|认证|认可|保证|特价|优[惠质]|热卖|最[好佳高]|新鲜|纯天然|天然|无添加|清爽|好喝|限时|抢购|打折|折扣|包邮|价格|销量|[¥￥$]|元|折|\bsugar\b|\bfree\b|\borganic\b",
    re.IGNORECASE,
)
PACK = re.compile(
    r"罐装|瓶装|盒装|袋装|橙色|黄色|绿色|白色|红色|蓝色|黑色|银色|紫色|粉色|透明|金色|圆柱形|长方形|条状|方形|圆形"
)
QUANTITY = re.compile(
    r"(?<![0-9.])\d+(?:\.\d+)?\s*(?:mL|毫升|kg|千克|克|g|升|L)(?![A-Za-z])", re.IGNORECASE
)


def normalized(s):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(s)).casefold())


def conservative(rec, ocr):
    name = str(rec.get("product_name") or "").strip()
    category = str(rec.get("category") or "").strip()
    if not name:
        raise ValueError("missing name")
    labels = rec.get("selling_points") or []
    visible = (
        str(rec.get("visual_description") or "")
        + "，"
        + name
        + "，"
        + "，".join(
            str(s.get("description", "")) for s in labels if isinstance(s, dict)
        )
    )
    # Only independent package text can support a particular subtype.
    if DRINK.search(name + " " + category):
        subtype = next(
            (
                token
                for token in ("气泡水", "果汁", "汽水", "苏打水", "橙汁")
                if token in ocr and token in name + " " + category
            ),
            "饮料",
        )
        category = "食品 > 饮料" + (" > " + subtype if subtype != "饮料" else "")
        safe_brand = next(
            (
                token
                for token in re.findall(r"[A-Za-z][A-Za-z0-9-]{1,20}", visible)
                if token.casefold() in normalized(ocr)
                and token.casefold()
                not in {
                    "orange",
                    "juice",
                    "soda",
                    "drink",
                    "ml",
                    "sugar",
                    "free",
                    "zero",
                    "low",
                    "organic",
                    "premium",
                }
            ),
            "",
        )
        name = (safe_brand + " " + subtype).strip()
    else:
        if CLAIM.search(category):
            category = "通用"
        if CLAIM.search(name):
            name = category.split(">")[0].strip() or "商品"
    tags = []
    seen = set()
    # A label illustration may contain other colors; only retain a primary
    # observation for each visual group. All still require confirmation.
    for tag in PACK.findall(visible):
        group = (
            "container"
            if tag.endswith("装")
            else "shape"
            if tag.endswith(("状", "形"))
            else "color"
        )
        if group not in seen:
            tags.append(tag)
            seen.add(group)
    # Numerical quantities require independent OCR corroboration.
    observed = {normalized(q) for q in QUANTITY.findall(visible)}
    amounts = [q for q in QUANTITY.findall(ocr) if normalized(q) in observed]
    points = []
    if tags:
        points.extend(
            {"dimension": "包装外观", "description": tag, "priority": i + 1}
            for i, tag in enumerate(tags)
        )
    if amounts:
        points.append(
            {"dimension": "包装规格", "description": amounts[0], "priority": 2}
        )
    return {
        **rec,
        "product_name": name,
        "category": category,
        "selling_points": points,
        "visual_description": "、".join(tags),
    }


def grounded(lines, rec, channel):
    # Keep only complete source phrases, in order of appearance. New claims,
    # unverified numbers or changed negations cannot leak in as connecting text.
    name = rec["product_name"].strip()
    phrases = [name] + [
        s["description"].strip()
        for s in rec["selling_points"]
        if s.get("description", "").strip()
    ]
    sep = {"jd": " ｜ ", "douyin": "，", "taobao": " · "}[channel]
    drafts = []
    for line in lines:
        line = normalized(line)
        seen = []
        for phrase in dict.fromkeys(phrases):
            index = line.find(normalized(phrase))
            if index != -1:
                seen.append((index, phrase))
        if not seen:
            continue
        chosen = [s for _, s in sorted(seen, key=lambda pair: pair[0])]
        if name not in chosen:
            chosen.insert(0, name)
        if len(phrases) > 1 and len(chosen) == 1:
            continue
        draft = sep.join(chosen)
        if channel == "douyin":
            draft = draft.rstrip("。") + "。"
        if draft not in drafts:
            drafts.append(draft)
    return drafts
